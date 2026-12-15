import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeLiveControl, claudePermissionMode } from './claudeLive';
import { approvalSpec, CLAUDE_TOOL_PERMISSION } from '../watch/approvals';
import { claudeArgs } from './runner';
import type { AgentInteractionHandler } from './types';

function harness(interact?: AgentInteractionHandler) {
  const stdin = new PassThrough();
  const written: any[] = [];
  stdin.on('data', chunk => String(chunk).split('\n').filter(Boolean).forEach(line => written.push(JSON.parse(line))));
  let ended = false;
  stdin.on('finish', () => { ended = true; });
  const control = new ClaudeLiveControl(stdin, { interact });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  return { control, written, flush, ended: () => ended };
}

describe('ClaudeLiveControl', () => {
  it('steers with uuid-tagged user messages and keeps the turn open until the input is consumed', async () => {
    const { control, written, flush, ended } = harness();
    control.start('first');
    expect(await control.steer('also this')).toBe(true);
    await flush();
    const steer = written[1];
    expect(steer).toMatchObject({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'also this' }] } });
    // The model finished before reaching a tool boundary: the CLI runs the steer as a follow-on turn.
    expect(control.handle({ type: 'result', subtype: 'success' })).toBe('consumed');
    expect(ended()).toBe(false);
    expect(control.handle({ type: 'user', isReplay: true, uuid: steer.uuid, message: {} })).toBe('consumed');
    expect(control.handle({ type: 'result', subtype: 'success' })).toBe('pass');
    await flush();
    expect(ended()).toBe(true);
    expect(await control.steer('late')).toBe(false);
  });

  it('passes the final result straight through when steered input was already consumed', () => {
    const { control } = harness();
    void control.steer('x');
    const uuid = [...(control as any).steered][0];
    control.handle({ type: 'user', isReplay: true, uuid });
    expect(control.handle({ type: 'result' })).toBe('pass');
  });

  it('sets the permission mode and resolves on the matching control_response', async () => {
    const { control, written, flush } = harness();
    const pending = control.setPermission('readonly');
    await flush();
    const request = written.find(m => m.type === 'control_request');
    expect(request.request).toEqual({ subtype: 'set_permission_mode', mode: 'plan' });
    control.handle({ type: 'control_response', response: { subtype: 'success', request_id: request.request_id, response: {} } });
    await expect(pending).resolves.toBe('current_reply');
  });

  it('rejects an access change Claude refuses', async () => {
    const { control, written, flush } = harness();
    const pending = control.setPermission('full');
    await flush();
    const request = written.find(m => m.type === 'control_request');
    control.handle({ type: 'control_response', response: { subtype: 'error', request_id: request.request_id, error: 'nope' } });
    await expect(pending).rejects.toThrow('nope');
  });

  it('interrupts once and stops accepting steering', async () => {
    const { control, written, flush } = harness();
    expect(control.interrupt()).toBe(true);
    control.interrupt();
    await flush();
    expect(written.filter(m => m.request?.subtype === 'interrupt')).toHaveLength(1);
    expect(await control.steer('x')).toBe(false);
    expect(control.handle({ type: 'result', is_error: true })).toBe('pass');
  });

  it('routes can_use_tool to the device approval handler and replies with its decision', async () => {
    const interact = vi.fn(async (method: string, params: any) => {
      expect(method).toBe(CLAUDE_TOOL_PERMISSION);
      return approvalSpec(method, params).answer({ action: 'accept' });
    });
    const { control, written, flush } = harness(interact);
    const input = { command: 'npm test' };
    expect(control.handle({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input } })).toBe('consumed');
    await flush(); await flush();
    expect(written.at(-1)).toEqual({ type: 'control_response', response: { subtype: 'success', request_id: 'r1', response: { behavior: 'allow', updatedInput: input } } });
  });

  it('denies permission prompts when nobody can answer them', async () => {
    const { control, written, flush } = harness();
    control.handle({ type: 'control_request', request_id: 'r2', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: {} } });
    await flush();
    expect(written.at(-1).response.response.behavior).toBe('deny');
  });

  it('aborts an open approval when the CLI cancels it', async () => {
    let signal: AbortSignal | undefined;
    const { control } = harness(async (_m, _p, s) => { signal = s; return new Promise(() => {}); });
    control.handle({ type: 'control_request', request_id: 'r3', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: {} } });
    control.handle({ type: 'control_cancel_request', request_id: 'r3' });
    expect(signal?.aborted).toBe(true);
  });
});

describe('Claude approval spec', () => {
  it('offers session scope only for session-scoped suggestions and never persists settings rules', () => {
    const persisted = approvalSpec(CLAUDE_TOOL_PERMISSION, { tool_name: 'Bash', input: { command: 'ls' }, permission_suggestions: [{ type: 'addRules', destination: 'localSettings' }] });
    expect(persisted.actions.map(a => a.value)).not.toContain('acceptForSession');
    const session = approvalSpec(CLAUDE_TOOL_PERMISSION, { tool_name: 'Bash', input: { command: 'ls' }, permission_suggestions: [{ type: 'addRules', destination: 'session' }] });
    expect(session.answer({ action: 'acceptForSession' })).toMatchObject({ behavior: 'allow', updatedPermissions: [{ destination: 'session' }] });
    expect(session.answer({ action: 'decline' })).toMatchObject({ behavior: 'deny' });
    expect(session.cancel).toMatchObject({ behavior: 'deny' });
  });

  it('turns AskUserQuestion into a question with answers keyed by question text', () => {
    const spec = approvalSpec(CLAUDE_TOOL_PERMISSION, { tool_name: 'AskUserQuestion', input: { questions: [{ question: 'Which DB?', header: 'DB', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] } });
    expect(spec.fields[0].options.map(o => o.value)).toEqual(['Postgres', 'SQLite']);
    expect(spec.answer({ action: 'submit', values: { '0': 'SQLite' } })).toMatchObject({ behavior: 'allow', updatedInput: { answers: { 'Which DB?': 'SQLite' } } });
  });
});

describe('claudeArgs', () => {
  it('keeps input live and asks for stdio permission prompts only when someone can answer', () => {
    const base = { provider: 'claude' as const, prompt: 'hi', cwd: '.', permission: 'edit' as const };
    const args = claudeArgs(base, {}, true);
    expect(args).toEqual(expect.arrayContaining(['--input-format', 'stream-json', '--replay-user-messages', '--permission-prompt-tool', 'stdio']));
    expect(args).not.toContain('hi');
    expect(claudeArgs(base, {}, false)).not.toContain('--permission-prompt-tool');
    expect(claudeArgs({ ...base, permission: 'full' }, {}, true)).not.toContain('--permission-prompt-tool');
    expect(claudePermissionMode('readonly')).toBe('plan');
  });
});
