// The Chief's one ongoing conversation: every line said or typed in a call, plus one row per call.
// Typed sessions read like texting; sessions with voice show as call cards in the thread.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export type ThreadRole = 'user' | 'chief';
export type ThreadVia = 'voice' | 'text';
export interface ThreadMessage { id: string; at: number; kind: 'message'; role: ThreadRole; text: string; via: ThreadVia; callId: string }
export interface ThreadCall { id: string; at: number; kind: 'call'; callId: string; device: string; endedAt: number; voice: boolean; lines: number }
/** Work the Chief handed to an agent chat. Written when it starts and again when it ends; read() keeps one row per chat. */
export interface ThreadTask { id: string; at: number; kind: 'task'; chatId: string; title: string; state: 'running' | 'done' | 'failed' | 'stopped'; endedAt?: number }
export type ThreadEntry = ThreadMessage | ThreadCall | ThreadTask;

const MAX_LINE = 4_000;
const MAX_BYTES = 4 * 1024 * 1024;
const clean = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_LINE);

export class ChiefThread {
  constructor(readonly dir: string) { fs.mkdirSync(dir, { recursive: true }); }
  private get file() { return path.join(this.dir, 'thread.jsonl'); }

  append(entry: ThreadEntry) {
    fs.appendFileSync(this.file, JSON.stringify(entry) + '\n', { mode: 0o600 });
    try { if (fs.statSync(this.file).size > MAX_BYTES) this.compact(); } catch { /* best effort */ }
  }
  /** Keeps the newest half when the file grows past its cap. */
  private compact() {
    const lines = fs.readFileSync(this.file, 'utf8').trimEnd().split('\n');
    const keep = lines.slice(Math.floor(lines.length / 2)).join('\n') + '\n';
    fs.writeFileSync(this.file + '.tmp', keep, { mode: 0o600 }); fs.renameSync(this.file + '.tmp', this.file);
  }
  /** Newest `limit` entries older than `before`, oldest first. */
  read(limit = 200, before = Infinity): ThreadEntry[] {
    let text = ''; try { text = fs.readFileSync(this.file, 'utf8'); } catch { return []; }
    const rows = text.trimEnd().split('\n').flatMap(line => { try { const row = JSON.parse(line); return row && typeof row.at === 'number' ? [row as ThreadEntry] : []; } catch { return []; } });
    return collapseTasks(rows).filter(r => r.at < before).sort((a, b) => a.at - b.at).slice(-Math.max(1, Math.min(500, limit)));
  }
}

/** One row per delegated chat: where it started, with its latest state. */
export function collapseTasks(rows: ThreadEntry[]): ThreadEntry[] {
  const tasks = new Map<string, ThreadTask>();
  const out: ThreadEntry[] = [];
  for (const row of rows) {
    if (row.kind !== 'task') { out.push(row); continue; }
    const first = tasks.get(row.chatId);
    if (!first) { const copy = { ...row }; tasks.set(row.chatId, copy); out.push(copy); }
    else Object.assign(first, { state: row.state, endedAt: row.endedAt ?? first.endedAt, title: first.title || row.title });
  }
  return out;
}

/**
 * Turns one call's streamed transcription into whole thread lines. A line closes when the speaker
 * changes, the model's turn completes, or the user types (typed lines arrive whole).
 */
export class CallRecorder {
  readonly callId = randomUUID();
  private readonly startedAt: number;
  private open?: { role: ThreadRole; via: ThreadVia; at: number; text: string };
  private userVia: ThreadVia = 'voice';
  private voice = false;
  private lines = 0;
  constructor(private thread: Pick<ChiefThread, 'append'>, private device: string, private now = Date.now) { this.startedAt = now(); }

  add(role: ThreadRole, text: string, via: ThreadVia) {
    if (!text) return;
    if (role === 'user') { this.userVia = via; if (via === 'voice' && text.trim()) this.voice = true; }
    const lineVia = role === 'chief' ? this.userVia : via;
    if (this.open && (this.open.role !== role || via === 'text')) this.flush();
    this.open ??= { role, via: lineVia, at: this.now(), text: '' };
    this.open.text += text;
    if (via === 'text') this.flush();
  }
  turnComplete() { this.flush(); }
  flush() {
    const line = this.open; this.open = undefined;
    const text = line && clean(line.text);
    if (!line || !text) return;
    this.lines++;
    this.thread.append({ id: randomUUID().slice(0, 12), at: line.at, kind: 'message', role: line.role, text, via: line.via, callId: this.callId });
  }
  end() {
    this.flush();
    if (this.lines) this.thread.append({ id: randomUUID().slice(0, 12), at: this.startedAt, kind: 'call', callId: this.callId, device: this.device, endedAt: this.now(), voice: this.voice, lines: this.lines });
  }
}

let source: ChiefThread | undefined;
export function setChiefThread(thread: ChiefThread | undefined) { source = thread; }
export const chiefThread = () => source;
