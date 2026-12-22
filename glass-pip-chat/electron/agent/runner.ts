import { randomUUID } from 'node:crypto';
import { assertAllowedProvider, isCodexApiChat } from './codexApi.js';
import { interruptedSessions, RESUME_PROMPT } from './interrupted.js';
import { recordProviderUsage, observeClaudeAllowance } from './providerUsage.js';
import { completeUnread } from './unread.js';
// Spawning agent turns and streaming their normalized events.
import { spawn, ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { childEnv, isWin, launcherFor, resolveAgentBinary } from './binaries.js';
import { claudeAcpLaunch, runClaudeAcpTurn } from './claudeAcpRun.js';
import { ClaudeStreamParser, ExternalCliStreamParser, StreamParser } from './parsers.js';
import { codexAccounts } from './codexAccounts.js';
import { runCodexTurnCycling } from './codexCycle.js';
import { markAllyCodexTurn } from './codexAppLimits.js';
import { runCodexTurn } from './codexRun.js';
import { runCodexDesktopTurn } from './codexDesktopRun.js';
import { detectAntigravityHub } from './antigravityLs.js';
import { antigravitySessionSource } from './antigravitySessions.js';
import { runAntigravityLsTurn } from './antigravityRun.js';
import { recoverExactCodexOwner } from './codexOwnerRecovery.js';
import { trackRunningSession, finishRunningSession } from './runningSessions.js';
import { FollowupReceipts, type FollowupIntent, type FollowupMode } from './followups.js';
import { messageQueue, queuedPrompt, queueUnavailable } from './messageQueue.js';
import { thumbnails } from './thumbs.js';
import { claudeResumeLaunch } from './claudeResume.js';
import { runClaudeTurnCycling } from './claudeCycle.js';
import { claudeAccounts, claudeProfileEnvironment, claudeRateLimitRejection, CLAUDE_LIMIT_TEXT } from './claudeAccounts.js';
import { ClaudeLiveControl, claudePermissionMode, claudeUserMessage } from './claudeLive.js';
import { allyChatsMcpServers } from '../chatsMcp/registry.js';
import type { AgentEvent, AgentRobotContext, AgentRunOptions, AgentInteractionHandler } from './types.js';
import { AGENT_DISPLAY_NAME } from './providers.js';
import { validateAccess, type AccessControl, type AccessScope } from './access.js';
import type { AgentPermission } from './types.js';

class SteerUnavailable extends Error {}

interface ActiveRun {
  child: ChildProcess;
  cleanup: () => void;
}

const runs = new Map<string, ActiveRun>();
/** Runs that accept input mid-turn: Codex app-server turns and live Claude stream-json turns. */
const liveRuns = new Map<string, { stop: () => void; steer?: (text: string, images?: string[]) => Promise<boolean> } & AccessControl>();
const antigravityRuns = new Map<string, { sessionId?: string; stop: () => void }>();
const managedRuns = new Map<string, { key: () => string; stop: () => void; setPermission: (permission: AgentPermission) => Promise<AccessScope>; steer: (text: string, requestId: string, intent?: FollowupIntent, images?: string[]) => Promise<FollowupMode> }>();
let runCounter = 0;

/** MCP servers Robot mode hands the agent, by server name: perception (HowYouSeeMe) and motion (DroidCore). */
export function robotMcpServers(robot?: AgentRobotContext): Record<string, string> {
  const servers: Record<string, string> = {};
  if (robot?.mcpUrl) servers.howyouseeme = robot.mcpUrl;
  if (robot?.motionMcpUrl) servers.droidcore = robot.motionMcpUrl;
  return servers;
}

/**
 * Robot context and MCP servers go through temp files so long text never hits the
 * command line. Every non-ephemeral run also gets Ally's ally_chats server.
 */
function writeRobotFiles(runId: string, opts: AgentRunOptions, context?: string): { files: string[]; promptFile?: string; mcpFile?: string } {
  const servers = Object.entries({ ...robotMcpServers(opts.robot), ...allyChatsMcpServers(opts) });
  if (!opts.robot && !servers.length && !context) return { files: [] };
  const dir = path.join(os.tmpdir(), 'ally-agent');
  fs.mkdirSync(dir, { recursive: true });
  const files: string[] = [];
  let promptFile: string | undefined;
  if (opts.robot || context) {
    promptFile = path.join(dir, `${runId}-prompt.md`);
    fs.writeFileSync(promptFile, [opts.robot?.instructions, context].filter(Boolean).join('\n\n'));
    files.push(promptFile);
  }
  let mcpFile: string | undefined;
  if (servers.length) {
    mcpFile = path.join(dir, `${runId}-mcp.json`);
    const mcpServers = Object.fromEntries(servers.map(([name, url]) => [name, { type: 'http', url }]));
    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers }));
    files.push(mcpFile);
  }
  return { files, promptFile, mcpFile };
}

export function antigravityArgs(opts: AgentRunOptions): string[] {
  const args = ['-p', opts.prompt, '--output-format', 'stream-json'];
  if (opts.permission === 'full') args.push('--dangerously-skip-permissions');
  else if (opts.permission === 'readonly') args.push('--mode', 'plan');
  else args.push('--mode', 'accept-edits');
  if (opts.sessionId) args.push('--conversation', opts.sessionId);
  if (opts.model && opts.model !== 'default') args.push('--model', opts.model);
  return args;
}

export function grokArgs(opts: AgentRunOptions): string[] {
  const args = ['-p', opts.prompt, '--output-format', 'streaming-json', '--no-wait-for-background'];
  if (opts.sessionId) args.push('-r', opts.sessionId);
  if (opts.permission === 'full') args.push('--always-approve');
  if (opts.reasoningEffort) args.push('--reasoning-effort', opts.reasoningEffort);
  if (opts.model && opts.model !== 'default') args.push('--model', opts.model);
  return args;
}

export function claudeArgs(opts: AgentRunOptions, robot: { promptFile?: string; mcpFile?: string }, interactive = false): string[] {
  // Input stays open as stream-json so the turn can be steered, stopped gracefully and re-permissioned.
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages'];
  if (opts.ephemeral) args.push('--no-session-persistence', '--tools', '');
  args.push('--permission-mode', claudePermissionMode(opts.permission));
  // Real permission prompts reach the user's devices instead of being silently denied.
  if (interactive && opts.permission !== 'full' && !opts.ephemeral) args.push('--permission-prompt-tool', 'stdio');
  if (opts.model && opts.model !== 'default') args.push('--model', opts.model);
  if (opts.reasoningEffort) args.push('--effort', opts.reasoningEffort);
  if (opts.sessionId) args.push('--resume', opts.sessionId);
  else if (opts.newSessionId && !opts.ephemeral) args.push('--session-id', opts.newSessionId);
  if (robot.promptFile) args.push('--append-system-prompt-file', robot.promptFile);
  if (robot.mcpFile) args.push('--mcp-config', robot.mcpFile);
  // Non-interactive runs can't answer permission prompts: pre-allow Ally's own chat tools (read-only ones for read-only runs)
  if (Object.keys(allyChatsMcpServers(opts)).length) {
    args.push('--allowedTools', opts.permission === 'readonly'
      ? ['ally_list_chats', 'ally_search_chats', 'ally_read_chat', 'study_open', 'visual_tutor_read', 'visual_tutor_draw', 'study_diagram', 'native_study_reference', 'chat_request_access'].map(t => `mcp__ally_chats__${t}`).join(',')
      : 'mcp__ally_chats');
  }
  return args;
}

/** stdin payload: Claude always takes a stream-json user message (images ride as base64 blocks). */
export function stdinPayload(opts: AgentRunOptions): string {
  if (opts.provider !== 'claude') return opts.prompt;
  return JSON.stringify(claudeUserMessage(opts.prompt, opts.images)) + '\n';
}

// Only reached for .cmd shims we couldn't unwrap: flags, model names, UUIDs, temp paths
const SHELL_SAFE_ARG = /^[\w.:=\-"/\\@]+$/;

/**
 * Start an agent turn. Events stream to `emit`; resolves with the run id as soon
 * as the process is spawned so the caller can stop it.
 */
export async function startAgentRun(
  opts: AgentRunOptions,
  emit: (runId: string, ev: AgentEvent) => void,
  binOverride?: string,
  interact?: AgentInteractionHandler,
  interactionSurface: 'watch' | 'desktop' = 'watch',
): Promise<string> {
  if (opts.provider === 'codex' && !opts.ephemeral) {
    assertAllowedProvider(opts.sessionId);
    // API chats stay on Vercel through the default home; account routing and switching never apply.
    if (isCodexApiChat(opts.sessionId)) opts = { ...opts, codexAccountId: 'default', codexApi: true };
  }
  if (opts.provider === 'codex') {
    const codexAccountId = opts.codexApi ? 'default' : codexAccounts.route(opts.sessionId, opts.codexAccountId);
    if (opts.sessionId && !opts.ephemeral) codexAccounts.bind(opts.sessionId, codexAccountId);
    opts = { ...opts, codexAccountId, codexDesktop: codexAccountId === 'default' && opts.codexDesktop };
  }
  if (opts.resumeToken !== undefined) {
    if (!opts.sessionId || opts.ephemeral) throw Error('Resume needs the original saved chat.');
    opts = { ...opts, prompt: RESUME_PROMPT, images: undefined };
  }
  // A new Claude chat gets its id up front, so its ally_chats tools know the calling chat from the first turn.
  if (opts.provider === 'claude' && !opts.sessionId && !opts.ephemeral && !opts.newSessionId) opts = { ...opts, newSessionId: randomUUID() };
  const publicId = `conversation-${Date.now()}-${++runCounter}`;
  let sessionId = opts.sessionId, currentId: string | undefined;
  // Ownership lasts only across this managed run's FIFO, after a clean adapter
  // close. A session opened from elsewhere still uses the existing Claude CLI.
  let acpOwnedSession: string | undefined;
  let stopped = false, finished = false, ending = false;
  let queueKey = opts.ephemeral ? publicId : opts.queueKey || (sessionId ? `${opts.provider}:${sessionId}` : publicId);
  const sendQueuedNow = async (item: import('./messageQueue.js').QueuedMessage) => {
    const live = currentId ? liveRuns.get(currentId) : undefined;
    if (finished || stopped || ending || !live?.steer) throw queueUnavailable('Send now is unavailable here. This message stays in the queue; it can run after the response.');
    if (!await live.steer(queuedPrompt(item), item.images)) throw queueUnavailable('Send now is unavailable here. This message stays in the queue.');
    emit(publicId, { kind: 'input', text: item.text, mode: 'steered', queuedId: item.id });
  };
  let unregisterQueue = messageQueue.register(queueKey, sendQueuedNow);
  try { if (!opts.ephemeral) interruptedSessions.starting(queueKey, opts.resumeToken); }
  catch (error) { unregisterQueue(); throw error; }
  const queued = () => messageQueue.snapshot(queueKey).items;
  const pending = new Set<Promise<unknown>>();
  const receipts = new FollowupReceipts();
  const summary = () => sessionId && !opts.ephemeral ? { provider: opts.provider, id: sessionId, title: opts.title?.trim() || opts.prompt.slice(-80), cwd: opts.cwd, updatedAt: Date.now() } : undefined;
  const complete = (event: AgentEvent) => {
    if (finished) return;
    finished = true;
    if (stopped && sessionId && !opts.ephemeral) interruptedSessions.stopped(`${opts.provider}:${sessionId}`);
    if (event.kind === 'done' && stopped) event = { ...event, stopped: true };
    unregisterQueue();
    if (stopped || (event.kind === 'done' && event.isError)) messageQueue.pause(queueKey, 'Current work stopped. Queued messages are kept; send or cancel them when ready.');
    if (sessionId && !opts.ephemeral && event.kind === 'done' && !stopped && !event.isError) completeUnread(opts.provider, sessionId, publicId);
    managedRuns.delete(publicId);
    finishRunningSession(publicId);
    emit(publicId, event);
  };
  const launch = async (prompt: string, initial = false, images?: string[]) => {
    ending = false;
    currentId = undefined;
    if (opts.provider === 'codex') markAllyCodexTurn(sessionId);
    const ownedSession = acpOwnedSession;
    acpOwnedSession = undefined;
    const id = await startTrackedRun({ ...opts, prompt, sessionId, images: initial ? opts.images : images }, (_id, event) => {
      if (finished) return;
      // The Codex-app limit watcher must leave Ally's own turns to codexCycle.
      if (opts.provider === 'codex') markAllyCodexTurn(sessionId ?? (event.kind === 'session' ? event.sessionId : undefined));
      if (event.kind === 'session') {
        sessionId = event.sessionId;
        // New conversations acquire their canonical identity before accepting input.
        if (!opts.ephemeral && queueKey !== `${opts.provider}:${sessionId}`) {
          unregisterQueue(); const previousKey = queueKey; queueKey = `${opts.provider}:${sessionId}`;
          messageQueue.move(previousKey, queueKey); unregisterQueue = messageQueue.register(queueKey, sendQueuedNow);
        }
      }
      if (event.kind === 'done') {
        if (ending) return;
        ending = true;
        recordProviderUsage(opts.provider, { ...event.usage, costUsd: event.usage?.costUsd ?? event.costUsd });
        if (event.sessionId) sessionId = event.sessionId;
        void (async () => {
          await Promise.allSettled([...pending]);
          await messageQueue.settled(queueKey);
          const item = !stopped && !event.isError && sessionId ? messageQueue.claim(queueKey) : undefined;
          if (item && sessionId) {
            const next = queuedPrompt(item);
            const images = item.images;
            emit(publicId, { kind: 'continuation' });
            emit(publicId, { kind: 'input', text: item.text, mode: 'steered', queuedId: item.id });
            try {
              const previous = currentId ? runs.get(currentId) : undefined;
              if (previous) await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => { previous.child.off('close', released); reject(new Error('Previous agent process is still closing. Queued input was not sent: ' + next)); }, 5000);
                const released = () => { clearTimeout(timer); resolve(); };
                previous.child.once('close', released);
              });
              if (stopped) { messageQueue.fail(queueKey, item.id, 'Stopped before sending'); complete({ kind: 'done', sessionId, isError: true, error: 'Stopped by you. Queued input was not sent: ' + next }); return; }
              await launch(next, false, images?.length ? images : undefined);
              messageQueue.sent(queueKey, item.id);
            } catch (error) { messageQueue.fail(queueKey, item.id, String(error), true); complete({ kind: 'done', sessionId, isError: true, error: String(error) }); }
          } else {
            complete(queued().length ? { ...event, isError: true, error: `${event.error || (stopped ? 'Stopped by you.' : 'Could not continue this session.')} Queued input was not sent: ${queued().map(input => input.text).join(' / ')}` } : event);
          }
        })();
      } else {
        trackRunningSession(publicId, summary());
        emit(publicId, event);
      }
    }, binOverride, interact, interactionSurface, ownedSession, id => { acpOwnedSession = id; });
    currentId = id;
    if (stopped) stopAgentRun(id);
  };
  managedRuns.set(publicId, {
    key: () => queueKey,
    stop: () => { stopped = true; if (currentId) stopAgentRun(currentId); },
    setPermission: async permission => {
      validateAccess(permission);
      if (finished || stopped || ending) throw Error('The reply is finishing. Try changing access again.');
      if (opts.provider === 'codex' && !currentId) throw Error('Still connecting. Try changing access once the reply starts.');
      const operation = (async () => {
        const live = currentId ? liveRuns.get(currentId) : undefined;
        const scope = live?.setPermission ? await live.setPermission(permission) : 'next_message';
        // Queued follow-ups inherit the explicitly selected access, without replaying input.
        opts = { ...opts, permission };
        return scope;
      })();
      pending.add(operation);
      try { return await operation; } finally { pending.delete(operation); }
    },
    steer: (text, requestId, intent = 'auto', images) => receipts.submit(requestId, text, async () => {
      if (finished || stopped || ending) throw new Error('This response has finished. Send your input as a new message.');
      const operation = (async (): Promise<FollowupMode> => {
        const live = currentId ? liveRuns.get(currentId) : undefined;
        if (intent !== 'queue' && live?.steer && await live.steer(text, images)) { emit(publicId, { kind: 'input', text, mode: 'steered' }); return 'steered'; }
        if (intent === 'steer') throw new SteerUnavailable('Steer now is unavailable on this connection. Your draft is kept; choose Queue to send after this response.');
        // Unsupported connections continue in the same session after this response.
        messageQueue.enqueue(queueKey, { id: requestId, text, images });
        emit(publicId, { kind: 'input', text, mode: 'queued' });
        return 'queued';
      })();
      pending.add(operation);
      try { return await operation; } finally { pending.delete(operation); }
    }, intent, JSON.stringify(images ?? [])),
  });
  try { await launch(opts.prompt, true); }
  catch (error) { unregisterQueue(); managedRuns.delete(publicId); finishRunningSession(publicId); throw error; }
  if (!finished) trackRunningSession(publicId, summary());
  return publicId;
}

export async function steerAgentRun(runId: string, text: string, requestId: string, intent: FollowupIntent = 'auto', images?: string[]): Promise<FollowupMode> {
  const run = managedRuns.get(runId);
  if (!run) throw new Error('This response is no longer active. Send your input as a new message.');
  if (!['auto', 'steer', 'queue'].includes(intent)) throw new Error('Invalid input mode');
  return run.steer(text, requestId, intent, images);
}

/** Bridge calls only a uniquely identified, already managed turn. Never connects,
 * resumes, or stops a different provider session to deliver steering. */
export async function trySteerManagedSession(key: string, text: string, requestId: string): Promise<boolean> {
  const matches = [...managedRuns.values()].filter(run => run.key() === key);
  if (matches.length !== 1) return false;
  try {
    return await matches[0].steer(text, requestId, 'steer') === 'steered';
  } catch (error) {
    if (error instanceof SteerUnavailable) return false;
    throw error; // A transport failure may have delivered the input. Never replay it.
  }
}

export async function changeAgentSessionAccess(key: string, permission: AgentPermission): Promise<AccessScope | undefined> {
  validateAccess(permission);
  const run = [...managedRuns.values()].find(run => run.key() === key);
  return run?.setPermission(permission);
}

async function startTrackedRun(
  opts: AgentRunOptions,
  emit: (runId: string, ev: AgentEvent) => void,
  binOverride?: string,
  interact?: AgentInteractionHandler,
  interactionSurface: 'watch' | 'desktop' = 'watch',
  acpOwnedSession?: string,
  onAcpComplete?: (sessionId: string) => void,
): Promise<string> {
  // One attempt on one account; codexCycle moves the same chat to the next account on a usage limit.
  const startCodex = (o: AgentRunOptions, e: (ev: AgentEvent) => void, bin?: string) => o.codexDesktop && o.sessionId && !o.ephemeral
    ? runCodexDesktopTurn(o, e, interact, (emitFallback, desktopUnavailable) => runCodexTurn(o, emitFallback, binOverride, interact, interactionSurface,
      emitRecovered => runCodexDesktopTurn(o, emitRecovered, interact, undefined, cancelled => recoverExactCodexOwner(o.sessionId!, cancelled)), desktopUnavailable))
    : runCodexTurn(o, e, bin ?? binOverride, interact, interactionSurface);
  if (opts.provider === 'codex' && opts.codexDesktop && opts.sessionId && !opts.ephemeral) {
    const runId = `run-${Date.now()}-${++runCounter}`;
    const run = runCodexTurnCycling(opts, ev => {
      if (ev.kind === 'done') liveRuns.delete(runId);
      if (ev.kind === 'tool_end' && ev.images) ev = { ...ev, images: thumbnails(ev.images) };
      emit(runId, ev);
    }, (o, e) => startCodex(o, e));
    liveRuns.set(runId, run);
    return runId;
  }
  if (opts.provider === 'antigravity') {
    const source = opts.sessionId ? antigravitySessionSource(opts.sessionId) : undefined;
    if (source === 'antigravity-ide') throw new Error('Open this conversation in Antigravity IDE to reply.');
    const hub = source !== 'antigravity-cli' ? await detectAntigravityHub() : undefined;
    if (source !== 'antigravity-cli' && (opts.sessionId || hub)) {
      if (!hub) throw new Error('Open the Antigravity desktop app to send a message to this chat.');
      if (opts.sessionId && [...antigravityRuns.values()].some(run => run.sessionId === opts.sessionId)) {
        throw new Error('Ally is already sending a message to this Antigravity chat.');
      }
      const runId = `run-${Date.now()}-${++runCounter}`;
      const run = runAntigravityLsTurn(opts, ev => {
        if (ev.kind === 'done') antigravityRuns.delete(runId);
        if (ev.kind === 'session') {
          const active = antigravityRuns.get(runId);
          if (active) active.sessionId = ev.sessionId;
        }
        if (ev.kind === 'tool_end' && ev.images) ev = { ...ev, images: thumbnails(ev.images) };
        emit(runId, ev);
      }, hub);
      antigravityRuns.set(runId, { ...run, sessionId: opts.sessionId });
      return runId;
    }
  }
  const bin = await resolveAgentBinary(opts.provider, binOverride);
  if (!bin) {
    if (opts.provider === 'antigravity') throw new Error('Antigravity CLI (agy) was not found for this CLI chat.');
    if (opts.provider === 'grok') {
      throw new Error('Grok Build CLI (`grok`) not found. Install Grok Build or add `~/.grok/bin` to PATH.');
    }
    throw new Error(opts.provider === 'claude'
      ? 'Claude Code CLI not found. Install it with `npm i -g @anthropic-ai/claude-code`, or set its path in Settings.'
      : 'Codex CLI not found. Install the Codex app or `npm i -g @openai/codex`, or set its path in Settings.');
  }
  if (!opts.cwd || !fs.existsSync(opts.cwd)) {
    throw new Error(`Working folder does not exist: ${opts.cwd || '(none)'}`);
  }

  const runId = `run-${Date.now()}-${++runCounter}`;
  if (opts.provider === 'codex') {
    const run = runCodexTurnCycling(opts, ev => {
      if (ev.kind === 'done') liveRuns.delete(runId);
      if (ev.kind === 'tool_end' && ev.images) ev = { ...ev, images: thumbnails(ev.images) };
      emit(runId, ev);
    }, (o, e) => startCodex(o, e, bin));
    liveRuns.set(runId, run);
    return runId;
  }
  const acpLaunch = claudeAcpLaunch(opts, process.env, acpOwnedSession);
  if (acpLaunch) {
    const run = runClaudeAcpTurn(opts, acpLaunch, childEnv(), ev => {
      if (ev.kind === 'done') {
        liveRuns.delete(runId);
        if (ev.sessionId && !ev.isError && !ev.stopped && ev.delivery === 'accepted') onAcpComplete?.(ev.sessionId);
      }
      emit(runId, ev);
    });
    liveRuns.set(runId, run);
    return runId;
  }

  if (opts.provider === 'antigravity' || opts.provider === 'grok') {
    const args = opts.provider === 'antigravity' ? antigravityArgs(opts) : grokArgs(opts);
    const launcher = launcherFor(bin);
    const child = spawn(launcher.command, [...launcher.prefixArgs, ...args], {
      cwd: opts.cwd,
      env: childEnv(),
      shell: launcher.shell,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const cleanup = () => {};
    runs.set(runId, { child, cleanup });
    const parser: StreamParser = new ExternalCliStreamParser(opts.sessionId);
    let finished = false;
    const startedAt = Date.now();
    const send = (ev: AgentEvent) => {
      if (ev.kind === 'done') {
        if (finished) return;
        finished = true;
        ev = { ...ev, usage: { ...ev.usage, durationMs: ev.usage?.durationMs ?? Date.now() - startedAt } };
      }
      if (ev.kind === 'tool_end' && ev.images) ev = { ...ev, images: thumbnails(ev.images) };
      emit(runId, ev);
    };
    const rl = readline.createInterface({ input: child.stdout! });
    rl.on('line', line => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (trimmed.startsWith('{')) {
        try {
          const obj = JSON.parse(trimmed);
          for (const ev of parser.handle(obj)) send(ev);
          return;
        } catch { /* fall through to plain text */ }
      }
      send({ kind: 'text', text: trimmed + '\n' });
    });
    let stderrTail = '';
    child.stderr?.on('data', (buf: Buffer) => {
      const text = buf.toString();
      stderrTail = (stderrTail + text).slice(-2000);
      send({ kind: 'stderr', text });
    });
    const finish = () => { runs.delete(runId); cleanup(); };
    child.on('error', err => { finish(); send({ kind: 'done', isError: true, error: err.message }); });
    child.on('close', code => {
      finish();
      rl.close();
      if (code === 0 || code === null) {
        send({ kind: 'done', sessionId: parser.sessionId ?? opts.sessionId });
        return;
      }
      const notFound = opts.sessionId && /trajectory not found|session.*not found|not_found/i.test(stderrTail);
      const error = notFound
        ? `This chat belongs to the ${AGENT_DISPLAY_NAME[opts.provider]} desktop app (which has no external send API). Reply in ${AGENT_DISPLAY_NAME[opts.provider]} — Ally will stay live-synced.`
        : stderrTail.trim().split(/\r?\n/).slice(-4).join('\n') || `${AGENT_DISPLAY_NAME[opts.provider]} exited with code ${code}`;
      send({ kind: 'done', sessionId: parser.sessionId ?? opts.sessionId, isError: true, error });
    });
    return runId;
  }
  const account = claudeAccounts.route(opts.sessionId, opts.claudeAccountId);
  const run = runClaudeTurnCycling({ ...opts, claudeAccountId: account }, ev => {
    if (ev.kind === 'done') liveRuns.delete(runId);
    emit(runId, ev);
  }, (o, emitAttempt) => startClaudeAttempt(runId, o, bin, emitAttempt, interact));
  liveRuns.set(runId, run);
  return runId;
}

/** One Claude process on one account. The live control stays open for steering, access and approvals. */
function startClaudeAttempt(runId: string, opts: AgentRunOptions, bin: string, emitAttempt: (ev: AgentEvent) => void, interact?: AgentInteractionHandler) {
  const account = opts.claudeAccountId ?? 'default';
  const release = claudeAccounts.use(account);
  const emit = (_id: string, ev: AgentEvent) => emitAttempt(ev);
  let launch: ReturnType<typeof claudeResumeLaunch>, env: NodeJS.ProcessEnv;
  try { launch = claudeResumeLaunch(opts.cwd, opts.sessionId); env = claudeProfileEnvironment(childEnv(), claudeAccounts.home(account)); }
  catch (error) { release(); throw error; }
  const robot = writeRobotFiles(runId, opts, launch.context);
  const cleanup = () => { release(); robot.files.forEach(f => fs.rmSync(f, { force: true })); };

  const args = claudeArgs(opts, robot, !!interact);
  const launcher = launcherFor(bin);
  if (launcher.shell && !args.every(a => SHELL_SAFE_ARG.test(a))) {
    cleanup();
    throw new Error(`Can't launch ${bin} safely; set the agent's .exe path in Settings`);
  }

  const child = spawn(launcher.command, [...launcher.prefixArgs, ...args], {
    cwd: launch.cwd,
    env,
    shell: launcher.shell,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  runs.set(runId, { child, cleanup });
  const control = new ClaudeLiveControl(child.stdin!, { interact });
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const attemptRun = {
    steer: (text: string, images?: string[]) => control.steer(text, images),
    setPermission: (permission: AgentPermission) => control.setPermission(permission),
    stop: () => {
      // Graceful interrupt first (the CLI ends the tool and records the turn), then the process tree.
      if (!control.interrupt()) { killTree(child); return; }
      killTimer ??= setTimeout(() => killTree(child), 4000);
    },
  };
  try { child.stdin?.write(stdinPayload(opts)); }
  catch (error) { killTree(child); throw error; }
  let rejected = false;

  const parser: StreamParser = new ClaudeStreamParser();
  let finished = false;
  const startedAt = Date.now();
  const send = (ev: AgentEvent) => {
    if (ev.kind === 'done') {
      if (finished) return;
      finished = true;
      ev = { ...ev, usage: { ...ev.usage, durationMs: ev.usage?.durationMs ?? Date.now() - startedAt } };
      // Structured rejection, or the CLI's limit wording on a failed turn: the cycle moves accounts.
      if (ev.isError && (rejected || CLAUDE_LIMIT_TEXT.test(ev.error ?? ''))) ev = { ...ev, usageLimit: true };
    }
    if (ev.kind === 'tool_end' && ev.images) ev = { ...ev, images: thumbnails(ev.images) };
    emit(runId, ev);
  };

  const rl = readline.createInterface({ input: child.stdout! });
  rl.on('line', line => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) return;
    let obj: unknown;
    try { obj = JSON.parse(trimmed); } catch { return; }
    if (account === 'default') observeClaudeAllowance(obj);
    const rejection = claudeRateLimitRejection(obj);
    if (rejection) { rejected = true; try { claudeAccounts.limited(account, rejection.resetsAt); } catch { /* observation only */ } }
    if (control.handle(obj) === 'consumed') return;
    for (const ev of parser.handle(obj)) send(ev);
  });

  let stderrTail = '';
  child.stderr?.on('data', (buf: Buffer) => {
    const text = buf.toString();
    stderrTail = (stderrTail + text).slice(-2000);
    send({ kind: 'stderr', text });
  });

  const finish = () => {
    if (runs.get(runId)?.child === child) runs.delete(runId);
    control.close();
    if (killTimer) clearTimeout(killTimer);
    cleanup();
  };

  child.on('error', err => {
    finish();
    send({ kind: 'done', isError: true, error: err.message });
  });

  child.on('close', code => {
    finish();
    rl.close();
    if (code === 0 || code === null) {
      send({ kind: 'done', sessionId: parser.sessionId });
      return;
    }
    const error = /already has an active writer/.test(stderrTail)
      ? 'This thread is open in the Codex app. Close it there to continue it here.'
      : stderrTail.trim().split(/\r?\n/).slice(-4).join('\n') || `Agent exited with code ${code}`;
    send({ kind: 'done', sessionId: parser.sessionId, isError: true, error });
  });

  return attemptRun;
}

export function canStopAgentSession(key: string): boolean {
  return [...managedRuns.values()].some(run => run.key() === key);
}
export function stopAgentSession(key: string): boolean {
  const run = [...managedRuns.values()].find(run => run.key() === key);
  if (!run) return false;
  run.stop(); return true;
}

function killTree(child: ChildProcess) {
  const pid = child.pid;
  if (isWin && pid) spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
  else child.kill('SIGTERM');
}

export function stopAgentRun(runId: string): boolean {
  const managed = managedRuns.get(runId);
  if (managed) { managed.stop(); return true; }
  finishRunningSession(runId);
  const codex = liveRuns.get(runId);
  if (codex) { codex.stop(); return true; }
  const ag = antigravityRuns.get(runId);
  if (ag) { ag.stop(); antigravityRuns.delete(runId); return true; }
  const run = runs.get(runId);
  if (!run) return false;
  const pid = run.child.pid;
  if (isWin && pid) {
    // Kill the whole tree — the CLI spawns its own tool subprocesses
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
  } else {
    run.child.kill('SIGTERM');
  }
  runs.delete(runId);
  run.cleanup();
  return true;
}

export function stopAllAgentRuns(): void {
  for (const run of managedRuns.values()) run.stop();
  for (const [id, run] of liveRuns) { finishRunningSession(id); run.stop(); }
  for (const [id, run] of antigravityRuns) { finishRunningSession(id); run.stop(); antigravityRuns.delete(id); }
  // Quitting: no graceful window, end every process tree now.
  for (const [id, run] of [...runs]) { killTree(run.child); runs.delete(id); run.cleanup(); }
}
