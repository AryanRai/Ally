import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChiefStore } from './store';
import { verbalAnswerAllowed } from './risk';
import { chiefDeclarations, runChiefTool, type ChiefDeps } from './tools';
import { ChiefToolCalls, chiefLiveSetup, contextUpdate } from './live';
import { ChiefHeartbeat } from './heartbeat';
import type { ChatInteraction } from '../devices/interactions';

const dirs: string[] = [];
const store = (now = () => 1_000_000) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chief-')); dirs.push(d); return new ChiefStore(d, now); };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const question = (over: Partial<ChatInteraction> = {}): ChatInteraction => ({ id: 'q1', chatId: 'claude:12345678', kind: 'question', title: 'Claude has a question', detail: '',
  fields: [{ id: '0', label: 'Which test runner?', secret: false, required: true, freeText: false, options: [{ value: 'vitest', label: 'vitest' }, { value: 'jest', label: 'jest' }] }] as any,
  actions: [{ value: 'submit', label: 'Send answer' }, { value: 'cancel', label: 'Cancel' }], expiresAt: Date.now() + 60_000, ...over });
const approval = (over: Partial<ChatInteraction> = {}): ChatInteraction => ({ id: 'a1', chatId: 'codex:12345678', kind: 'approval', title: 'Run npm test?', detail: 'npm test', fields: [],
  actions: [{ value: 'accept', label: 'Allow once' }, { value: 'decline', label: 'Deny' }, { value: 'cancel', label: 'Cancel' }], expiresAt: Date.now() + 60_000, ...over });

describe('ChiefStore', () => {
  it('keeps memory in hand-editable MEMORY.md, refuses secrets and dedupes', () => {
    const s = store();
    const m = s.remember('Prefers short spoken updates');
    expect(s.remember('prefers short spoken updates').id).toBe(m.id);
    expect(() => s.remember('my bank password is hunter2')).toThrow(/does not store/);
    fs.appendFileSync(path.join(s.dir, 'MEMORY.md'), '- Works on Ally in the evenings\n');
    expect(s.recall('ally evenings').map(r => r.text)).toEqual(['Works on Ally in the evenings']);
    expect(s.forget(m.id)).toBe(true);
    expect(s.memories()).toHaveLength(1);
  });
  it('writes a default SOUL.md, a JSONL ledger, and due/repeating checks', () => {
    let now = 1_000_000; const s = store(() => now);
    expect(s.soul()).toMatch(/Chief of Staff/);
    expect(fs.existsSync(path.join(s.dir, 'SOUL.md'))).toBe(true);
    s.log({ kind: 'delegate', text: 'codex: fix build', chatId: 'codex:x' });
    expect(s.ledger()).toEqual([{ at: now, kind: 'delegate', text: 'codex: fix build', chatId: 'codex:x' }]);
    const once = s.schedule({ prompt: 'build done?', inMinutes: 5 });
    const repeat = s.schedule({ prompt: 'inbox', inMinutes: 1, everyMinutes: 30 });
    expect(() => s.schedule({ prompt: 'x', inMinutes: 0 })).toThrow();
    now += 10 * 60_000;
    expect(s.takeDue().map(c => c.id).sort()).toEqual([once.id, repeat.id].sort());
    expect(s.checks()).toEqual([{ ...repeat, dueAt: now + 30 * 60_000 }]);
  });
});

describe('verbal answers', () => {
  it('allows plain questions and refusals by voice', () => {
    expect(verbalAnswerAllowed(question(), 'submit', { 0: 'vitest' }).ok).toBe(true);
    expect(verbalAnswerAllowed(approval(), 'decline').ok).toBe(true);
  });
  it('routes every grant, secret and sensitive action to device confirmation', () => {
    expect(verbalAnswerAllowed(approval(), 'accept').ok).toBe(false);
    expect(verbalAnswerAllowed(question({ fields: [{ ...question().fields[0], secret: true }] }), 'submit', { 0: 'vitest' }).ok).toBe(false);
    expect(verbalAnswerAllowed(question({ title: 'Delete the old branch?' }), 'submit', { 0: 'vitest' }).ok).toBe(false);
    expect(verbalAnswerAllowed(question({ fields: [{ ...question().fields[0], options: [{ value: 'pay', label: 'Pay now' }] }] }), 'submit', { 0: 'pay' }).ok).toBe(false);
    expect(verbalAnswerAllowed(question({ targetDeviceId: 'phone' }), 'submit', { 0: 'vitest' }).ok).toBe(false);
    expect(verbalAnswerAllowed(question(), 'accept').ok).toBe(false);
  });
});

const deps = (over: Partial<ChiefDeps> = {}): ChiefDeps => ({
  store: store(), allyTools: () => [
    { name: 'ally_list_chats', description: 'list', inputSchema: { type: 'object', properties: {} }, handler: async () => ({ content: [{ type: 'text', text: '- [codex] "Build"' }] }) },
    { name: 'chat_ask_user', description: 'ask', inputSchema: { type: 'object', properties: {} }, handler: async () => ({ content: [{ type: 'text', text: 'no' }] }) },
  ],
  running: async () => [{ provider: 'codex', id: 'abc12345', title: 'Build', updatedAt: 1, activity: 'Running tests' }],
  pending: () => [approval(), question()], answer: vi.fn(), delegate: vi.fn(async t => ({ chatId: `${t.provider}:new12345` })),
  input: vi.fn(async () => 'steered'), stop: vi.fn(() => true), ...over,
});

describe('Chief tools', () => {
  it('declares NON_BLOCKING tools and hides caller-bound ally tools', () => {
    const names = chiefDeclarations(deps()).map(d => d.name);
    expect(names).toContain('delegate_task'); expect(names).toContain('ally_list_chats'); expect(names).not.toContain('chat_ask_user');
    expect(chiefDeclarations(deps()).every(d => d.behavior === 'NON_BLOCKING')).toBe(true);
  });
  it('reports status, delegates, steers, stops and logs to the ledger', async () => {
    const d = deps();
    const status = await runChiefTool(d, 'agents_status');
    expect(status.output.running).toEqual([{ chatId: 'codex:abc12345', title: 'Build', folder: undefined, activity: 'Running tests' }]);
    expect((status.output.waitingOnUser as any[]).map(r => r.id)).toEqual(['a1', 'q1']);
    expect((await runChiefTool(d, 'delegate_task', { provider: 'claude', prompt: 'Fix the flaky test' })).output).toEqual({ started: true, chatId: 'claude:new12345' });
    expect((await runChiefTool(d, 'steer_chat', { chatId: 'codex:abc12345', text: 'use vitest' })).output).toEqual({ result: 'steered' });
    expect(d.input).toHaveBeenCalledWith('codex:abc12345', 'use vitest', 'steer');
    expect((await runChiefTool(d, 'stop_chat', { chatId: 'codex:abc12345' })).output.stopped).toBe(true);
    expect(d.store.ledger().map(e => e.kind)).toEqual(['delegate', 'steer', 'stop']);
    expect((await runChiefTool(d, 'delegate_task', { provider: 'gpt', prompt: 'x' })).output.error).toMatch(/provider/);
  });
  it('knows the open chat, the robots and the meeting', async () => {
    const set = vi.fn(async () => {}), start = vi.fn(async () => 'Notes');
    let meeting: any = null;
    const d = deps({ openChat: () => ({ chatId: 'x', provider: 'codex', sessionId: 'abc12345', title: 'Build', permission: 'edit' }), robots: async () => [{ id: 'r1', title: 'House search', machine: 'vm-1' } as any],
      meeting: { status: () => meeting, heard: minutes => `${minutes} min of talk`, start, set } });
    expect((await runChiefTool(d, 'agents_status')).output).toMatchObject({ openChat: { chatId: 'codex:abc12345', title: 'Build' }, robots: [{ id: 'r1', title: 'House search' }] });
    expect((await runChiefTool(d, 'meeting', { action: 'status' })).output).toEqual({ meeting: null });
    expect((await runChiefTool(d, 'meeting', { action: 'stop' })).output.error).toMatch(/No meeting/);
    meeting = { title: 'Notes', state: 'running', listening: ['screen'] };
    expect((await runChiefTool(d, 'meeting', { action: 'status', minutes: 99 })).output.recent).toBe('10 min of talk');
    await runChiefTool(d, 'meeting', { action: 'pause' });
    expect(set).toHaveBeenCalledWith('pause');
    start.mockRejectedValueOnce(Error('The user declined on the PC.'));
    expect((await runChiefTool(d, 'meeting', { action: 'start' })).output.error).toMatch(/declined/);
  });
  it('answers questions by voice but never approves', async () => {
    const d = deps();
    expect((await runChiefTool(d, 'answer_request', { id: 'a1', action: 'accept' })).output).toMatchObject({ answered: false, needsDeviceConfirmation: true });
    expect(d.answer).not.toHaveBeenCalled();
    expect((await runChiefTool(d, 'answer_request', { id: 'q1', action: 'submit', values: { 0: 'vitest' } })).output).toEqual({ answered: true });
    expect(d.answer).toHaveBeenCalledWith('q1', { action: 'submit', values: { 0: 'vitest' } });
  });
  it('runs ally chat tools and refuses caller-bound ones', async () => {
    const d = deps();
    expect((await runChiefTool(d, 'ally_list_chats')).output.result).toMatch(/Build/);
    expect((await runChiefTool(d, 'chat_ask_user')).output.error).toMatch(/Unknown tool/);
  });
});

describe('Chief live session', () => {
  it('builds a gemini-4-live setup with minimal thinking, proactive audio, memory and tools', () => {
    const d = deps(); d.store.remember('Calls the project Ally');
    const { setup } = chiefLiveSetup(d, { model: 'models/gemini-4-live' }) as any;
    expect(setup.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    const vertex = (chiefLiveSetup(d, { model: 'projects/p/locations/us-central1/publishers/google/models/gemini-live-2.5-flash-native-audio' }) as any).setup;
    expect(chiefLiveSetup(d, { model: 'projects/p/locations/us-central1/publishers/google/models/gemini-3.8-live' }).setup.generationConfig.thinkingConfig).toBeUndefined();
    expect(vertex.generationConfig.thinkingConfig).toBeUndefined();
    expect(setup.proactivity).toEqual({ proactiveAudio: true });
    expect(setup.systemInstruction.parts[0].text).toMatch(/Calls the project Ally/);
    expect(setup.tools[0].functionDeclarations.length).toBeGreaterThan(10);
  });
  it('answers tool calls with scheduling and drops cancelled ones', async () => {
    const sent: any[] = [];
    let release!: () => void;
    const d = deps({ delegate: () => new Promise(r => { release = () => r({ chatId: 'codex:new12345' }); }) });
    const calls = new ChiefToolCalls(d, m => sent.push(m));
    expect(calls.handle({ toolCall: { functionCalls: [{ id: '1', name: 'agents_status', args: {} }, { id: '2', name: 'delegate_task', args: { provider: 'codex', prompt: 'x' } }] } })).toBe(true);
    calls.handle({ toolCallCancellation: { ids: ['2'] } });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    release(); await new Promise(r => setTimeout(r, 10));
    expect(sent).toHaveLength(1);
    expect(sent[0].toolResponse.functionResponses[0]).toMatchObject({ id: '1', name: 'agents_status', response: { scheduling: 'WHEN_IDLE' } });
    expect(contextUpdate('Build passed', true).clientContent.turnComplete).toBe(true);
  });
});

describe('ChiefHeartbeat', () => {
  it('speaks during a call, otherwise notifies, and never repeats an update', async () => {
    let now = 1_000_000; const s = store(() => now);
    s.schedule({ prompt: 'build done?', inMinutes: 1 });
    const spoken: string[] = [], notified: string[] = [];
    let live = false;
    const hb = new ChiefHeartbeat({ store: s, speak: u => (live && spoken.push(u.text), live), notify: u => { notified.push(u.text); }, describe: async () => 'Codex finished; tests pass.' });
    now += 2 * 60_000; await hb.tick(now);
    expect(notified).toEqual(['Scheduled check “build done?”: Codex finished; tests pass.']);
    live = true; hb.push({ id: 'done:1', text: 'Claude finished', urgent: false }); hb.push({ id: 'done:1', text: 'Claude finished', urgent: false });
    expect(spoken).toEqual(['Claude finished']);
    expect(s.ledger().map(e => e.kind)).toEqual(['update', 'update']);
  });
});
