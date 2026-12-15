import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CallRecorder, ChiefThread, collapseTasks, type ThreadEntry } from './thread.js';

const memory = () => { const rows: ThreadEntry[] = []; return { rows, append: (e: ThreadEntry) => { rows.push(e); } }; };

describe('Chief thread', () => {
  it('joins streamed transcription into one line per speaker turn', () => {
    let t = 1000; const sink = memory();
    const call = new CallRecorder(sink, 'phone', () => t++);
    call.add('user', 'Move my ', 'voice'); call.add('user', 'standup to 10', 'voice');
    call.add('chief', 'Done. ', 'voice'); call.add('chief', 'It is at 10.', 'voice'); call.turnComplete();
    call.end();
    const lines = sink.rows.filter(r => r.kind === 'message');
    expect(lines.map(r => r.kind === 'message' && [r.role, r.text, r.via])).toEqual([['user', 'Move my standup to 10', 'voice'], ['chief', 'Done. It is at 10.', 'voice']]);
    const card = sink.rows.find(r => r.kind === 'call');
    expect(card).toMatchObject({ kind: 'call', device: 'phone', voice: true, lines: 2, at: 1000 });
  });

  it('records typed sessions as texting, with replies marked as text', () => {
    const sink = memory();
    const call = new CallRecorder(sink, 'phone');
    call.add('user', 'Remind me to pay rent Friday', 'text');
    call.add('chief', 'Done.', 'voice'); call.turnComplete(); call.end();
    expect(sink.rows.filter(r => r.kind === 'message').map(r => r.kind === 'message' && r.via)).toEqual(['text', 'text']);
    expect(sink.rows.find(r => r.kind === 'call')).toMatchObject({ voice: false });
  });

  it('leaves no call row for a call where nothing was said', () => {
    const sink = memory();
    const call = new CallRecorder(sink, 'watch'); call.add('user', '   ', 'voice'); call.end();
    expect(sink.rows).toEqual([]);
  });

  it('reads the newest entries in time order and pages with before', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chief-thread-'));
    const thread = new ChiefThread(dir);
    for (let i = 0; i < 5; i++) thread.append({ id: `m${i}`, at: 100 + i, kind: 'message', role: 'user', text: `line ${i}`, via: 'text', callId: 'c' });
    thread.append({ id: 'call', at: 99, kind: 'call', callId: 'c', device: 'phone', endedAt: 200, voice: false, lines: 5 });
    expect(thread.read(3).map(r => r.id)).toEqual(['m2', 'm3', 'm4']);
    expect(thread.read(10, 102).map(r => r.id)).toEqual(['call', 'm0', 'm1']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('delegated tasks in the thread', () => {
  it('keeps one row per chat at its start time with the latest state', () => {
    const rows: ThreadEntry[] = [
      { id: 'a', at: 1, kind: 'task', chatId: 'claude:x', title: 'Phone: timer', state: 'running' },
      { id: 'm', at: 2, kind: 'message', role: 'chief', text: 'On it', via: 'text', callId: 'c' },
      { id: 'b', at: 9, kind: 'task', chatId: 'claude:x', title: 'Phone: timer', state: 'done', endedAt: 9 },
    ];
    const out = collapseTasks(rows);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ at: 1, state: 'done', endedAt: 9 });
  });
});
