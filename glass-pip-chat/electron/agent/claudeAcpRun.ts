import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import type { AgentEvent, AgentRunOptions } from './types.js';

type RecordValue = Record<string, any>;
const VERIFIED_ACP_VERSION = '0.114.0';
const exactId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const textPrompt = (text: string) => [{ type: 'text', text }];
const modeFor = (permission: AgentRunOptions['permission']) => permission === 'readonly' ? 'plan' : permission === 'edit' ? 'acceptEdits' : undefined;

export interface ClaudeAcpLaunch { node: string; entry: string; claude: string }
export function claudeAcpLaunch(opts: AgentRunOptions, env: NodeJS.ProcessEnv, ownedSession?: string): ClaudeAcpLaunch | undefined {
  // The preview only owns new, plain Claude chats. Do not take over a live
  // native session, silently discard options, or weaken any permission mode.
  if (opts.provider !== 'claude' || (opts.sessionId && opts.sessionId !== ownedSession) || opts.ephemeral || opts.resumeToken ||
      opts.images?.length || opts.robot || opts.reasoningEffort ||
      (opts.model && opts.model !== 'default') || !modeFor(opts.permission)) return;
  const node = env.ALLY_CLAUDE_ACP_NODE;
  const entry = env.ALLY_CLAUDE_ACP_ENTRY;
  const claude = env.ALLY_CLAUDE_ACP_CLAUDE;
  if (!node || !entry || !claude || ![node, entry, claude].every(file => isAbsolute(file) && existsSync(file))) return;
  return { node, entry, claude };
}

interface AcpPort {
  call(method: string, params: unknown, timeout?: number): Promise<RecordValue>;
  cancel(sessionId: string): void;
  close(sessionId?: string): Promise<boolean>;
  onUpdate: (params: RecordValue) => void;
}
function localPort(opts: AgentRunOptions, launch: ClaudeAcpLaunch, env: NodeJS.ProcessEnv): AcpPort {
  const child = spawn(launch.node, [launch.entry], { cwd: opts.cwd, windowsHide: true, shell: false,
    env: { ...env, CLAUDE_CODE_EXECUTABLE: launch.claude }, stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = createInterface({ input: child.stdout });
  // Adapter diagnostics can include credentials or transcript data. Never relay.
  child.stderr.resume();
  let seq = 0, dead = false;
  const pending = new Map<number, { settle: (message: RecordValue) => void; fail: () => void }>();
  const disconnect = () => {
    dead = true;
    for (const wait of pending.values()) wait.fail();
    pending.clear();
  };
  const closed = new Promise<boolean>(resolve => {
    child.once('close', () => { disconnect(); rl.close(); resolve(true); });
  });
  child.once('error', disconnect);
  child.stdin.on('error', disconnect);
  const send = (message: RecordValue) => { if (dead) throw Error('Claude steering adapter disconnected.'); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); };
  const port: AcpPort = {
    call(method, params, timeout = 20000) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        const fail = () => { clearTimeout(timer); pending.delete(id); reject(Error('Claude steering adapter did not confirm ' + method + '.')); };
        const timer = setTimeout(fail, timeout);
        pending.set(id, {
          fail,
          settle: message => {
            clearTimeout(timer); pending.delete(id);
            if (message.error || !message.result || typeof message.result !== 'object') reject(Error('Claude steering adapter rejected ' + method + '.'));
            else resolve(message.result);
          },
        });
        try { send({ method, params, id }); } catch { fail(); }
      });
    },
    cancel(sessionId) { try { send({ method: 'session/cancel', params: { sessionId } }); } catch { /* closing still waits for our adapter */ } },
    async close(sessionId) {
      if (sessionId && !dead) await port.call('session/close', { sessionId }, 3000).catch(() => {});
      if (!child.stdin.destroyed) child.stdin.end();
      return new Promise<boolean>(resolve => {
        const timer = setTimeout(() => resolve(false), 4000);
        void closed.then(() => { clearTimeout(timer); resolve(true); });
      });
    },
    onUpdate: () => {},
  };
  rl.on('line', line => {
    let message: RecordValue;
    try { message = JSON.parse(line); } catch { return; }
    if (!message || message.jsonrpc !== '2.0') return;
    if (typeof message.method === 'string') {
      if (message.id !== undefined) {
        // No unattended approval, file-system bridge, or terminal execution.
        try {
          if (message.method === 'session/request_permission') send({ id: message.id, result: { outcome: { outcome: 'cancelled' } } });
          else send({ id: message.id, error: { code: -32601, message: 'Client method unavailable' } });
        } catch { /* disconnected */ }
      } else if (message.method === 'session/update' && message.params) port.onUpdate(message.params);
      return;
    }
    if (typeof message.id === 'number') pending.get(message.id)?.settle(message);
  });
  return port;
}

export function ownClaudeAcpTurn(opts: AgentRunOptions, port: AcpPort, emit: (event: AgentEvent) => void) {
  let sessionId: string | undefined, active = false, stopped = false, confirmed = false, attempted = false;
  const tools = new Set<string>();
  const started = Date.now();
  let result: Promise<void> | undefined;
  const finish = (event: Extract<AgentEvent, { kind: 'done' }>) => {
    if (result) return result;
    active = false;
    result = port.close(sessionId).then(closed => emit(closed ? event : { kind: 'done', sessionId, isError: true,
      delivery: attempted ? 'uncertain' : 'not_sent', error: 'Claude adapter did not release its session. No follow-up was dispatched.' }));
    return result;
  };
  const accepted = () => {
    if (!confirmed && sessionId) { confirmed = true; emit({ kind: 'accepted', sessionId }); }
  };
  port.onUpdate = params => {
    if (!active || params.sessionId !== sessionId) return;
    const update = params.update;
    if (!update || typeof update !== 'object') return;
    if (update.sessionUpdate === 'current_mode_update' && update.currentModeId !== modeFor(opts.permission)) {
      // Permission drift is an error, not a reason to reissue the prompt.
      if (sessionId) port.cancel(sessionId);
      void finish({ kind: 'done', sessionId, delivery: 'uncertain', isError: true,
        error: 'Claude reported an unexpected permission mode. No follow-up was dispatched.' });
      return;
    }
    if ((update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'agent_thought_chunk') &&
        update.content?.type === 'text' && typeof update.content.text === 'string') {
      accepted();
      emit({ kind: update.sessionUpdate === 'agent_message_chunk' ? 'text' : 'thinking', text: update.content.text });
    }
    if (!exactId(update.toolCallId)) return;
    if (update.sessionUpdate === 'tool_call' && !tools.has(update.toolCallId)) {
      accepted();
      tools.add(update.toolCallId);
      emit({ kind: 'tool_start', id: update.toolCallId, name: typeof update.title === 'string' ? update.title : 'Claude tool' });
    }
    if ((update.sessionUpdate === 'tool_call_update' || update.sessionUpdate === 'tool_call') &&
        (update.status === 'completed' || update.status === 'failed') && tools.delete(update.toolCallId)) {
      emit({ kind: 'tool_end', id: update.toolCallId, isError: update.status === 'failed' });
    }
  };
  void (async () => {
    try {
      const requiredMode = modeFor(opts.permission);
      const init = await port.call('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'Ally', version: '1' } });
      if (stopped) return;
      if (!requiredMode || init.agentInfo?.name !== '@agentclientprotocol/claude-agent-acp' ||
          init.agentInfo.version !== VERIFIED_ACP_VERSION || init._meta?.steering?.supported !== true) {
        throw Error('Claude ACP build did not advertise the verified steering protocol.');
      }
      const opened = await port.call('session/new', {
        cwd: opts.cwd, mcpServers: [], configOptions: [{ configId: 'mode', value: requiredMode }],
        ...(opts.sessionId ? { _meta: { claudeCode: { options: { resume: opts.sessionId } } } } : {}),
      });
      if (stopped) return;
      if (!exactId(opened.sessionId) || (opts.sessionId && opts.sessionId !== opened.sessionId) || opened.modes?.currentModeId !== requiredMode) {
        throw Error('Claude ACP could not confirm the requested permission mode. No prompt was sent.');
      }
      sessionId = opened.sessionId;
      emit({ kind: 'session', sessionId });
      active = true;
      attempted = true;
      const reply = await port.call('session/prompt', { sessionId, prompt: textPrompt(opts.prompt) }, 1800000);
      if (stopped || result) return;
      if (reply.stopReason !== 'end_turn') {
        await finish({ kind: 'done', sessionId, delivery: confirmed ? 'accepted' : 'uncertain', isError: true,
          error: 'Claude did not complete its turn. Queued messages were not replayed.' });
        return;
      }
      accepted();
      await finish({ kind: 'done', sessionId, delivery: 'accepted', usage: { durationMs: Date.now() - started } });
    } catch {
      if (stopped || result) return;
      await finish({ kind: 'done', sessionId, isError: true, delivery: attempted ? 'uncertain' : 'not_sent',
        error: attempted ? 'Claude ACP prompt delivery is unconfirmed. Check the chat before resending.' :
          'Claude ACP did not verify steering and permissions before launch. No prompt was sent. Disable the preview to use the standard Claude runner.' });
    }
  })();
  return {
    stop() {
      if (stopped || result) return;
      stopped = true;
      if (active && sessionId) port.cancel(sessionId);
      void finish({ kind: 'done', sessionId, stopped: true, delivery: attempted ? 'uncertain' : 'not_sent' });
    },
    async steer(text: string, images?: string[]) {
      if (!active || !sessionId || stopped || result || images?.length) return false;
      const intendedSession = sessionId;
      const reply = await port.call('_session/steering', { sessionId: intendedSession, prompt: textPrompt(text),
        _meta: { steering: { idleBehavior: 'promptRequired' } } });
      if (reply.outcome === 'injected') return true;
      if (reply.outcome === 'promptRequired') return false; // Explicitly not injected; Ally owns FIFO.
      throw Error('Claude ACP did not confirm steering; check the target session before resending.');
    },
  };
}

export function runClaudeAcpTurn(opts: AgentRunOptions, launch: ClaudeAcpLaunch, env: NodeJS.ProcessEnv, emit: (event: AgentEvent) => void) {
  return ownClaudeAcpTurn(opts, localPort(opts, launch, env), emit);
}
