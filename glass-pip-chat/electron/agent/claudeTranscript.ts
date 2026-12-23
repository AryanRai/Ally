// Claude Code transcripts grow to hundreds of MB, mostly bookkeeping Ally never shows. This keeps
// the rebuilt conversation per file and reads only what was added since the last look.
import fsp from 'node:fs/promises';
import { setImmediate as yieldToIO } from 'node:timers/promises';
import { HistoryBuilder } from './historyBuilder.js';
import type { AgentHistoryMessage } from './types.js';

const CHUNK = 4 * 1024 * 1024;
const MARK = 256;
const MAX_FILES = 12;
const MAX_REVISIONS = 16;
const NEWLINE = 10;

export interface ClaudeState { builder: HistoryBuilder; cwd?: string; createdAt: number; lastTurn?: any; lastActivity?: any }
type Apply = (state: ClaudeState, record: any) => void;

export interface TranscriptView {
  revision: string;
  mtimeMs: number;
  cwd?: string;
  createdAt: number;
  messages: AgentHistoryMessage[];
  lastTurn?: any;
  lastActivity?: any;
  /** Leading messages that have not changed since `since`, when that revision is known */
  keep?: number;
}

interface Entry extends ClaudeState {
  offset: number;
  /** The bytes just before `offset`: a rewritten file no longer has them there */
  mark: Buffer;
  /** Revision → messages that were already final then */
  final: Map<string, number>;
  view?: TranscriptView;
}

const files = new Map<string, Entry>();
const busy = new Map<string, Promise<unknown>>();
const fresh = (): Entry => ({ builder: new HistoryBuilder(), createdAt: 0, offset: 0, mark: Buffer.alloc(0), final: new Map() });

/** Only conversation lines are parsed. Quotes inside strings are escaped, so this never skips one. */
const mayMatter = (line: Buffer) => line.includes('"user"') || line.includes('"assistant"');

function take(entry: Entry, line: Buffer, apply: Apply): boolean {
  if (entry.createdAt && !mayMatter(line)) return true;
  if (!line.length) return true;
  let record: any;
  try { record = JSON.parse(line.toString('utf8')); } catch { return false; }
  if (!entry.createdAt) { const at = Date.parse(record?.timestamp); if (Number.isFinite(at) && at > 0) entry.createdAt = at; }
  apply(entry, record);
  return true;
}

async function readNew(entry: Entry, handle: fsp.FileHandle, size: number, apply: Apply) {
  let rest: Buffer[] = [], at = entry.offset;
  while (at < size) {
    const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(Math.min(CHUNK, size - at)), 0, undefined, at);
    if (!bytesRead) break;
    at += bytesRead;
    const chunk = buffer.subarray(0, bytesRead);
    let from = 0;
    for (let end = chunk.indexOf(NEWLINE); end >= 0; end = chunk.indexOf(NEWLINE, from)) {
      const part = chunk.subarray(from, end);
      take(entry, rest.length ? Buffer.concat([...rest, part]) : part, apply);
      rest = []; from = end + 1;
    }
    if (from < chunk.length) rest.push(chunk.subarray(from));
    await yieldToIO();
  }
  // A last line without its newline counts once it is complete; otherwise it is read again next time.
  const tail = Buffer.concat(rest);
  const whole = tail.length > 0 && complete(tail);
  if (whole) take(entry, tail, apply);
  entry.offset = whole ? at : at - tail.length;
  entry.mark = await bytesBefore(handle, entry.offset);
}

const complete = (line: Buffer) => { try { JSON.parse(line.toString('utf8')); return true; } catch { return false; } };

async function bytesBefore(handle: fsp.FileHandle, offset: number): Promise<Buffer> {
  const length = Math.min(MARK, offset);
  if (!length) return Buffer.alloc(0);
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, offset - length);
  return buffer.subarray(0, bytesRead);
}

async function read(file: string, apply: Apply, since?: string): Promise<TranscriptView> {
  const handle = await fsp.open(file);
  try {
    const { size, mtimeMs } = await handle.stat();
    const revision = `${file}:${size}:${mtimeMs}`;
    let entry = files.get(file);
    if (entry && (size < entry.offset || !(await bytesBefore(handle, entry.offset)).equals(entry.mark))) entry = undefined;
    entry ??= fresh();
    files.delete(file); files.set(file, entry);
    while (files.size > MAX_FILES) files.delete(files.keys().next().value!);
    if (entry.view?.revision !== revision) {
      try { await readNew(entry, handle, size, apply); } catch (error) { files.delete(file); throw error; }
      entry.view = { revision, mtimeMs, cwd: entry.cwd, createdAt: entry.createdAt, messages: entry.builder.snapshot(), lastTurn: entry.lastTurn, lastActivity: entry.lastActivity };
      entry.final.set(revision, entry.builder.messages.length);
      while (entry.final.size > MAX_REVISIONS) entry.final.delete(entry.final.keys().next().value!);
    }
    return { ...entry.view, keep: since ? entry.final.get(since) : undefined };
  } finally { await handle.close(); }
}

/** One reader per file at a time: the window, phone and unread checks ask for the same chats. */
export function readClaudeTranscript(file: string, apply: Apply, since?: string): Promise<TranscriptView> {
  const next = (busy.get(file) ?? Promise.resolve()).catch(() => {}).then(() => read(file, apply, since));
  busy.set(file, next);
  const done = () => { if (busy.get(file) === next) busy.delete(file); };
  next.then(done, done);
  return next;
}
