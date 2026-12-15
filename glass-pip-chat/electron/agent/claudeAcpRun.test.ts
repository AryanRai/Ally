import { describe, expect, it } from 'vitest';
import { claudeAcpLaunch, ownClaudeAcpTurn } from './claudeAcpRun.js';
import type { AgentEvent, AgentRunOptions } from './types.js';

const opts: AgentRunOptions = { provider: 'claude', cwd: process.cwd(), prompt: 'original', permission: 'readonly' };
const tick = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
function mock(mode = 'plan', sessionId = 'the-session') {
  const calls: Array<{ method: string; params: any }> = [];
  const events: AgentEvent[] = [];
  let finish!: (result: Record<string, any>) => void;
  let outcome = 'injected';
  const port = {
    onUpdate: (_event: Record<string, any>) => {},
    cancel: (sessionId: string) => { calls.push({ method: 'cancel', params: { sessionId } }); },
    close: async () => { calls.push({ method: 'close', params: {} }); return true; },
    async call(method: string, params: any) {
      calls.push({ method, params });
      if (method === 'initialize') return { agentInfo: { name: '@agentclientprotocol/claude-agent-acp', version: '0.114.0' }, _meta: { steering: { supported: true } } };
      if (method === 'session/new') return { sessionId, modes: { currentModeId: mode } };
      if (method === 'session/prompt') return new Promise<Record<string, any>>(r => { finish = r; });
      if (method === '_session/steering') {
        if (outcome === 'disconnect') throw Error('connection lost');
        return { outcome };
      }
      throw Error(method);
    },
  };
  return { port, calls, events, complete: () => finish({ stopReason: 'end_turn' }), setOutcome: (next: string) => { outcome = next; } };
}

describe('opt-in Claude ACP runner', () => {
  it('retains CLI routing for unset configuration and non-preview sessions', () => {
    expect(claudeAcpLaunch(opts, {})).toBeUndefined();
    for (const extra of [{ sessionId: 'existing' }, { robot: { instructions: 'Test robot' } }, { ephemeral: true }, { permission: 'full' as const },
      { images: ['screen.png'] }, { model: 'custom' }]) {
      expect(claudeAcpLaunch({ ...opts, ...extra }, {
        ALLY_CLAUDE_ACP_NODE: process.execPath, ALLY_CLAUDE_ACP_ENTRY: process.execPath, ALLY_CLAUDE_ACP_CLAUDE: process.execPath,
      })).toBeUndefined();
    }
  });
  it('steers the same session exactly once, ignores other session updates, and closes before reporting completion', async () => {
    const m = mock();
    const run = ownClaudeAcpTurn(opts, m.port, e => m.events.push(e));
    await tick();
    m.port.onUpdate({ sessionId: 'another-session', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'wrong' } } });
    m.port.onUpdate({ sessionId: 'the-session', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'right' } } });
    expect(await run.steer('guidance')).toBe(true);
    expect(m.calls.at(-1)).toEqual({ method: '_session/steering', params: {
      sessionId: 'the-session', prompt: [{ type: 'text', text: 'guidance' }], _meta: { steering: { idleBehavior: 'promptRequired' } },
    } });
    m.complete(); await tick();
    expect(m.events).toMatchObject([{ kind: 'session' }, { kind: 'accepted' }, { kind: 'text', text: 'right' }, { kind: 'done' }]);
    expect(m.calls.map(c => c.method)).toEqual(['initialize', 'session/new', 'session/prompt', '_session/steering', 'close']);
  });
  it('keeps idle and uncertain steering from creating a second prompt', async () => {
    const m = mock(); const run = ownClaudeAcpTurn(opts, m.port, e => m.events.push(e)); await tick();
    m.setOutcome('promptRequired'); expect(await run.steer('late')).toBe(false);
    m.setOutcome('disconnect'); await expect(run.steer('uncertain')).rejects.toThrow('connection lost');
    expect(m.calls.filter(c => c.method === 'session/prompt')).toHaveLength(1);
    expect(m.calls.some(c => c.method === 'cancel')).toBe(false);
    m.complete(); await tick();
  });
  it('binds a managed continuation to the exact existing Claude session ID', async () => {
    const m = mock('plan', 'foreign-session');
    ownClaudeAcpTurn({ ...opts, sessionId: 'the-session' }, m.port, e => m.events.push(e)); await tick();
    expect(m.calls.find(c => c.method === 'session/new')?.params._meta.claudeCode.options.resume).toBe('the-session');
    expect(m.calls.some(c => c.method === 'session/prompt')).toBe(false);
    expect(m.events).toMatchObject([{ kind: 'done', isError: true, delivery: 'not_sent' }]);
  });
  it('sends nothing when the adapter fails to confirm the access mode', async () => {
    const m = mock('bypassPermissions');
    ownClaudeAcpTurn(opts, m.port, e => m.events.push(e)); await tick();
    expect(m.calls.map(c => c.method)).toEqual(['initialize', 'session/new', 'close']);
    expect(m.events).toMatchObject([{ kind: 'done', isError: true, delivery: 'not_sent' }]);
  });
});
