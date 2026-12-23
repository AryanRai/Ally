import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadAgentSession, loadAgentSessionAsync } from './sessions';
import { readJsonlAsync } from './historyBuilder';

const id = '11111111-2222-3333-4444-555555555555';
let root: string, file: string;
const lines = (...rows: unknown[]) => rows.map(row => JSON.stringify(row) + '\n').join('');
const at = (s: number) => new Date(Date.parse('2026-12-22T00:00:00Z') + s * 1000).toISOString();
const user = (text: string, s: number) => ({ type: 'user', timestamp: at(s), message: { content: text } });
const say = (text: string, s: number, stop = 'tool_use') => ({ type: 'assistant', timestamp: at(s), message: { id: `m${s}`, stop_reason: stop, usage: { input_tokens: s, output_tokens: 1 }, content: [{ type: 'text', text }] } });
const tool = (s: number) => ({ type: 'assistant', timestamp: at(s), message: { id: `m${s}`, stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `t${s}`, name: 'Read', input: { file_path: 'a.ts' } }] } });
const result = (s: number, text: string) => ({ type: 'user', timestamp: at(s), message: { content: [{ type: 'tool_result', tool_use_id: `t${s - 1}`, content: text }] } });
const noise = { type: 'attachment', timestamp: at(0), body: 'x"user"\n"assistant" é'.repeat(50) };

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ally-transcript-'));
  vi.spyOn(os, 'homedir').mockReturnValue(root);
  const project = path.join(root, '.claude', 'projects', 'p');
  fs.mkdirSync(project, { recursive: true });
  file = path.join(project, `${id}.jsonl`);
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
/** What the plain whole-file loader shows, which the fast one must match */
const whole = () => loadAgentSession('claude', id);
const same = (fast: any) => { const { messages, cwd, createdAt, revision, running } = whole(); expect(fast).toMatchObject({ messages, cwd, createdAt, revision, running }); };

it('matches a full read after every added line', async () => {
  const rows = [noise, user('One é', 1), say('Hello', 2), tool(3), noise, result(4, 'contents'), { ...say('hidden', 5), isSidechain: true }, say('Done', 6, 'end_turn'),
    { ...user('meta', 7), isMeta: true }, user('Two', 8), tool(9), result(10, 'more'), say('Bye', 11, 'end_turn')];
  fs.writeFileSync(file, '');
  for (const row of rows) { fs.appendFileSync(file, lines(row)); same(await loadAgentSessionAsync('claude', id)); }
});

it('reads only what was added, and sends only what changed', async () => {
  fs.writeFileSync(file, lines(user('One', 1), say('First', 2, 'end_turn'), user('Two', 3), tool(4)));
  const first = await loadAgentSessionAsync('claude', id, undefined, true);
  expect(first.keep).toBeUndefined();
  expect(first.messages).toHaveLength(4);
  expect((await loadAgentSessionAsync('claude', id, first.revision, true))).toMatchObject({ unchanged: true, messages: [] });
  const parse = vi.spyOn(JSON, 'parse');
  fs.appendFileSync(file, lines(noise, result(5, 'contents')));
  const next = await loadAgentSessionAsync('claude', id, first.revision, true);
  expect(parse.mock.calls.length).toBeLessThanOrEqual(2);
  parse.mockRestore();
  expect(next.keep).toBe(3);
  expect(next.lastUserAt).toBe(Date.parse(at(3)));
  expect(next.messages).toHaveLength(1);
  expect(next.messages[0].segments![0].toolExecution).toMatchObject({ status: 'success', result: 'contents' });
  // An earlier copy is not changed behind its holder's back
  expect(first.messages[3].segments![0].toolExecution).toMatchObject({ status: 'executing' });
  // Others still get everything, and an unknown revision does too
  same(await loadAgentSessionAsync('claude', id, first.revision));
  expect((await loadAgentSessionAsync('claude', id, 'older', true)).messages).toHaveLength(4);
});

it('matches a full read when a tool finishes after a new question', async () => {
  fs.writeFileSync(file, lines(user('One', 1), tool(4), user('Steer', 5)));
  const first = await loadAgentSessionAsync('claude', id, undefined, true);
  fs.appendFileSync(file, lines({ ...result(5, 'late'), timestamp: at(6) }, say('More', 7)));
  const next = await loadAgentSessionAsync('claude', id, first.revision, true);
  expect([...first.messages.slice(0, next.keep), ...next.messages]).toEqual(whole().messages);
});

it('waits for a half-written line and starts over when the file is rewritten', async () => {
  const last = lines(say('Whole é', 2, 'end_turn')), bytes = Buffer.from(last), cut = bytes.indexOf(0xc3) + 1;
  fs.writeFileSync(file, lines(user('One', 1)));
  fs.appendFileSync(file, bytes.subarray(0, cut));
  expect((await loadAgentSessionAsync('claude', id)).messages).toHaveLength(1);
  fs.appendFileSync(file, bytes.subarray(cut, -1)); // no newline yet
  same(await loadAgentSessionAsync('claude', id));
  fs.appendFileSync(file, '\n' + lines(user('Two', 3)));
  const before = await loadAgentSessionAsync('claude', id);
  expect(before.messages.map(m => m.content)).toEqual(['One', 'Whole é', 'Two']);
  fs.writeFileSync(file, lines(user('Rewritten', 1), say('A different and longer history than there was before this point', 2), user('Three', 4), say('More', 5)));
  const after = await loadAgentSessionAsync('claude', id, before.revision, true);
  expect(after.keep).toBeUndefined();
  same(after);
});

it('reads JSONL across piece boundaries', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ i, text: 'é'.repeat(50_000) }));
  fs.writeFileSync(file, lines(...rows).trimEnd());
  expect(await readJsonlAsync(file)).toEqual(rows);
});

it('follows a chat that was copied to another project folder', async () => {
  fs.writeFileSync(file, lines(user('One', 1), say('First', 2, 'end_turn')));
  expect((await loadAgentSessionAsync('claude', id)).messages).toHaveLength(2);
  const moved = path.join(root, '.claude', 'projects', 'q', `${id}.jsonl`);
  fs.mkdirSync(path.dirname(moved));
  fs.copyFileSync(file, moved);
  fs.appendFileSync(moved, lines(user('Two', 3)));
  fs.utimesSync(file, new Date(at(0)), new Date(at(0)));
  expect((await loadAgentSessionAsync('claude', id)).messages.at(-1)?.content).toBe('Two');
});
