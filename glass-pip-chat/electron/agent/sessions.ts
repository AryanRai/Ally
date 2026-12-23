// Models and existing sessions on disk (listing + rebuilding history for import).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { setImmediate as yieldToIO } from 'node:timers/promises';
import { internalCodexSource } from './codexDiscovery.js';
import os from 'node:os';
import path from 'node:path';
import { extractImages, stringifyToolOutput } from './parsers.js';
import { HistoryBuilder, fileRevision, readJsonlSync as readJsonl, readJsonlAsync } from './historyBuilder.js';
import { readClaudeTranscript, type ClaudeState } from './claudeTranscript.js';
import { listAntigravityChats, listAntigravitySessions, loadAntigravitySession, loadAntigravitySessionAsync } from './antigravitySessions.js';
import { listGrokSessions, loadGrokSession, loadGrokSessionAsync } from './grokSessions.js';
import { claudeActivityAt, claudeTurnPending, codexRolloutPending, isRunning } from './sessionActivity.js';
import type { AgentHistoryMessage, AgentModel, AgentProvider, AgentSessionSummary, AgentSessionSnapshot } from './types.js';

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export function listAgentModels(provider: AgentProvider): AgentModel[] {
  if (provider === 'claude') {
    return [
      { id: 'default', name: 'Default', description: 'Your Claude Code default model' },
      { id: 'opus', name: 'Opus', description: 'Most capable' },
      { id: 'sonnet', name: 'Sonnet', description: 'Balanced' },
      { id: 'haiku', name: 'Haiku', description: 'Fastest' },
    ];
  }
  if (provider === 'antigravity') {
    return [{ id: 'default', name: 'Default', description: 'Antigravity default model' }];
  }
  if (provider === 'grok') {
    return [{ id: 'default', name: 'Default', description: 'Grok Build (read-only history)' }];
  }
  const models: AgentModel[] = [{ id: 'default', name: 'Default', description: 'Your Codex default model' }];
  try {
    const cache = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.codex', 'models_cache.json'), 'utf8'));
    for (const m of cache.models ?? []) {
      if (m.visibility === 'hide') continue;
      models.push({ id: m.slug, name: m.display_name ?? m.slug, description: m.description });
    }
  } catch { /* no cache yet — default only */ }
  return models;
}

// ---------------------------------------------------------------------------
// Existing sessions (import / continue)
// ---------------------------------------------------------------------------

const SYSTEM_TAG_BLOCK = /<(system-reminder|command-name|command-message|command-args|local-command-stdout|local-command-caveat|environment_context|user_instructions|turn_aborted)>[\s\S]*?<\/\1>/g;

function cleanUserText(text: string): string {
  return text.replace(SYSTEM_TAG_BLOCK, '').trim();
}

function claudeProjectsDir() { return path.join(os.homedir(), '.claude', 'projects'); }
function codexDir() { return path.join(os.homedir(), '.codex'); }

function claudeSessionFiles(): Array<{ file: string; mtime: number }> {
  const root = claudeProjectsDir();
  const files: Array<{ file: string; mtime: number }> = [];
  let dirs: string[] = [];
  try { dirs = fs.readdirSync(root); } catch { return files; }
  for (const d of dirs) {
    const dir = path.join(root, d);
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.jsonl')) continue;
      const file = path.join(dir, n);
      try { files.push({ file, mtime: fs.statSync(file).mtimeMs }); } catch { /* raced */ }
    }
  }
  return files.sort((a, b) => b.mtime - a.mtime);
}

function firstUserText(content: any): string {
  if (typeof content === 'string') return cleanUserText(content);
  if (Array.isArray(content)) {
    return cleanUserText(content.filter((b: any) => b.type === 'text' || b.type === 'input_text').map((b: any) => b.text).join('\n'));
  }
  return '';
}

// Listing summaries are folded incrementally: an active transcript can be
// hundreds of MB and is rewritten constantly, so only appended bytes are read.
type ClaudeSummaryState = { bytes: number; mtime: number; title: string; fallback: string; cwd?: string; hasConversation: boolean; createdAt?: number; birthtime?: number };
const claudeSummaryStates = new Map<string, ClaudeSummaryState>();

function foldClaudeLines(state: ClaudeSummaryState, text: string) {
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let l: any;
    try { l = JSON.parse(line); } catch { continue; /* partial line */ }
    if (l.type === 'custom-title' && l.customTitle) state.title = l.customTitle;
    else if (l.type === 'ai-title' && l.aiTitle && !state.title) state.title = l.aiTitle;
    else if (l.type === 'summary' && l.summary && !state.title) state.title = l.summary;
    if ((l.type === 'user' || l.type === 'assistant') && !l.isSidechain) {
      state.hasConversation = true;
      // The latest folder wins: a session can move (e.g. resumed from another project)
      if (l.cwd) state.cwd = l.cwd;
      if (!state.fallback && l.type === 'user' && !l.isMeta) state.fallback = firstUserText(l.message?.content);
    }
    if (state.createdAt === undefined) {
      const t = Date.parse(l.timestamp);
      if (Number.isFinite(t) && t > 0) state.createdAt = t;
    }
  }
}

/** Fold newly appended complete lines into the state; returns any unterminated tail. */
function foldClaudeChunk(state: ClaudeSummaryState, chunk: Buffer): string {
  const end = chunk.lastIndexOf(10);
  if (end >= 0) { foldClaudeLines(state, chunk.subarray(0, end).toString('utf8')); state.bytes += end + 1; }
  return chunk.subarray(end + 1).toString('utf8');
}

function claudeSummaryOf(file: string, state: ClaudeSummaryState, tail: string, mtime: number): AgentSessionSummary | null {
  let view = state;
  if (tail.trim()) { view = { ...state }; foldClaudeLines(view, tail); }
  if (!view.hasConversation) return null;
  return {
    provider: 'claude',
    id: path.basename(file, '.jsonl'),
    title: (view.title && view.title !== 'Chat' ? view.title : view.fallback || view.title || 'Untitled').slice(0, 80),
    cwd: view.cwd,
    createdAt: view.createdAt ?? view.birthtime ?? 0,
    updatedAt: mtime,
  };
}

const claudeSummaryCache = new Map<string, { revision: string; summary: AgentSessionSummary | null }>();
function claudeSummaryState(file: string, size: number): ClaudeSummaryState {
  const existing = claudeSummaryStates.get(file);
  if (existing && existing.bytes <= size) return existing;
  const fresh: ClaudeSummaryState = { bytes: 0, mtime: 0, title: '', fallback: '', hasConversation: false };
  claudeSummaryStates.set(file, fresh);
  return fresh;
}

function claudeFileSummary(file: string, stat: fs.Stats): AgentSessionSummary | null {
  const revision = `${stat.size}:${stat.mtimeMs}`;
  const cached = claudeSummaryCache.get(file);
  if (cached?.revision === revision) return cached.summary;
  const state = claudeSummaryState(file, stat.size);
  state.birthtime ??= stat.birthtimeMs;
  let tail = '';
  if (stat.size > state.bytes) {
    const fd = fs.openSync(file, 'r');
    try {
      const chunk = Buffer.alloc(stat.size - state.bytes);
      const read = fs.readSync(fd, chunk, 0, chunk.length, state.bytes);
      tail = foldClaudeChunk(state, chunk.subarray(0, read));
    } finally { fs.closeSync(fd); }
  }
  const summary = claudeSummaryOf(file, state, tail, stat.mtimeMs);
  claudeSummaryCache.set(file, { revision, summary });
  return summary;
}

async function claudeFileSummaryAsync(file: string, stat: fs.Stats): Promise<AgentSessionSummary | null> {
  const revision = `${stat.size}:${stat.mtimeMs}`;
  const cached = claudeSummaryCache.get(file);
  if (cached?.revision === revision) return cached.summary;
  const state = claudeSummaryState(file, stat.size);
  state.birthtime ??= stat.birthtimeMs;
  let tail = '';
  const start = state.bytes;
  if (stat.size > start) {
    const handle = await fsp.open(file, 'r');
    try {
      const chunk = Buffer.alloc(stat.size - start);
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, start);
      // Another listing may have folded this range while we awaited the read.
      if (state.bytes !== start) return claudeFileSummaryAsync(file, await fsp.stat(file));
      tail = foldClaudeChunk(state, chunk.subarray(0, bytesRead));
    } finally { await handle.close(); }
  }
  const summary = claudeSummaryOf(file, state, tail, stat.mtimeMs);
  claudeSummaryCache.set(file, { revision, summary });
  return summary;
}

function sortClaudeSummaries(out: AgentSessionSummary[], limit: number) {
  return out.sort((a,b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.id.localeCompare(b.id)).slice(0, limit);
}

function listClaudeSessions(limit: number): AgentSessionSummary[] {
  const out: AgentSessionSummary[] = [];
  for (const { file } of claudeSessionFiles()) {
    try { const summary = claudeFileSummary(file, fs.statSync(file)); if (summary) out.push(summary); } catch { /* raced */ }
  }
  return sortClaudeSummaries(out, limit);
}

/** Same listing without blocking the main process: async stats and appended-byte reads. */
async function listClaudeSessionsAsync(limit: number): Promise<AgentSessionSummary[]> {
  const root = claudeProjectsDir();
  let dirs: string[] = [];
  try { dirs = await fsp.readdir(root); } catch { return []; }
  const out: AgentSessionSummary[] = [];
  for (const d of dirs) {
    const dir = path.join(root, d);
    let names: string[] = [];
    try { names = await fsp.readdir(dir); } catch { continue; }
    const summaries = await Promise.all(names.filter(n => n.endsWith('.jsonl')).map(async n => {
      const file = path.join(dir, n);
      try { return await claudeFileSummaryAsync(file, await fsp.stat(file)); } catch { return null; }
    }));
    for (const summary of summaries) if (summary) out.push(summary);
  }
  return sortClaudeSummaries(out, limit);
}

function codexRolloutFiles(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const walk = (dir: string, depth: number) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory() && depth < 4) walk(p, depth + 1);
      else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
        const ids = ent.name.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [];
        // Codex desktop continuations are <thread-id>_<continuation-id>.jsonl.
        // They belong to the original thread, not a separate sidebar entry.
        if (ids[0]) map.set(ids[0], [...(map.get(ids[0]) ?? []), p]);
      }
    }
  };
  walk(path.join(codexDir(), 'sessions'), 0);
  walk(path.join(codexDir(), 'archived_sessions'), 0);
  return map;
}

/** Non-blocking variant of codexRolloutFiles for the interactive load path. */
async function codexRolloutFilesAsync(): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries: fs.Dirent[] = [];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory() && depth < 4) await walk(p, depth + 1);
      else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
        const ids = ent.name.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) ?? [];
        if (ids[0]) map.set(ids[0], [...(map.get(ids[0]) ?? []), p]);
      }
    }
  };
  await walk(path.join(codexDir(), 'sessions'), 0);
  await walk(path.join(codexDir(), 'archived_sessions'), 0);
  return map;
}

/** Merge continuation files chronologically, deduplicating repeated response items. */
export function mergeSessionRecords(parts: any[][]): any[] {
  // A continuation can replay the opening messages with new IDs. Remove only
  // a shared prefix across files; repeated user messages within a file stay intact.
  const visibleKey = (r: any): string | undefined => {
    const p = r.payload;
    if (r.type !== 'response_item' || p?.type !== 'message' || !['user', 'assistant'].includes(p.role)) return;
    const text = p.role === 'user' ? firstUserText(p.content) : (p.content ?? []).map((c: any) => c.text ?? '').join('\n').trim();
    const images = extractImages(p.content);
    if (!text && !images.length) return;
    return JSON.stringify([p.role, text, images]);
  };
  const merged: any[] = [];
  for (const part of parts) {
    // Desktop may save a draft in the root file, then start a continuation
    // with the expanded prompt. Prefer that complete prompt only while the
    // root has a single user message and no assistant activity yet.
    const visible = merged.filter(r => visibleKey(r));
    const opening = part.find(r => visibleKey(r));
    if (visible.length === 1 && visible[0].payload.role === 'user' && opening?.payload.role === 'user'
      && !merged.some(r => r.type === 'response_item' && r.payload?.role !== 'user' && r.payload?.role !== 'developer' && r.payload?.role !== 'system')) {
      const before = firstUserText(visible[0].payload.content);
      const after = firstUserText(opening.payload.content);
      if (before && after.length > before.length && after.startsWith(before)
        && JSON.stringify(extractImages(visible[0].payload.content)) === JSON.stringify(extractImages(opening.payload.content))) {
        merged[merged.indexOf(visible[0])] = opening;
      }
    }
    const prefix = merged.map(visibleKey).filter(Boolean);
    let index = 0;
    let replay = true;
    for (const record of part) {
      const key = visibleKey(record);
      if (key && replay) {
        if (key === prefix[index]) { index++; continue; }
        replay = false;
      }
      merged.push(record);
    }
  }
  const records = merged.sort((a, b) => String(a.timestamp ?? '').localeCompare(String(b.timestamp ?? '')));
  const seen = new Set<string>();
  return records.filter(record => {
    const p = record.payload;
    if (record.type !== 'response_item' || !(p?.id || p?.call_id)) return true;
    const key = `${p.type}:${p.id || p.call_id}:${JSON.stringify(p)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readFirstLine(file: string): any {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(64 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const line = buf.subarray(0, n).toString('utf8').split('\n')[0];
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function listCodexSessions(limit: number): AgentSessionSummary[] {
  const index = new Map<string, { title: string; updatedAt: number }>();
  for (const l of readJsonl(path.join(codexDir(), 'session_index.jsonl'))) {
    if (!l.id) continue;
    index.set(l.id, { title: l.thread_name || 'Untitled', updatedAt: Date.parse(l.updated_at) || 0 });
  }
  const files = codexRolloutFiles();
  const out: AgentSessionSummary[] = [];
  for (const [id, paths] of files) {
    const info = index.get(id);
    const file = paths[0];
    const meta = file ? readFirstLine(file) : null;
    if (internalCodexSource(meta?.payload)) continue;
    const updatedAt = Math.max(info?.updatedAt ?? 0, ...paths.map(p => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } }));
    out.push({ provider: 'codex', id, title: (info?.title ?? 'Codex chat').slice(0, 80), cwd: meta?.payload?.cwd, createdAt: Date.parse(meta?.timestamp ?? meta?.payload?.timestamp) || 0, updatedAt });
  }
  return out.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.id.localeCompare(b.id)).slice(0, limit);
}

export function listAgentSessions(provider: AgentProvider, limit = 40): AgentSessionSummary[] {
  if (provider === 'claude') return listClaudeSessions(limit);
  if (provider === 'antigravity') return listAntigravitySessions(limit);
  if (provider === 'grok') return listGrokSessions(limit);
  return listCodexSessions(limit);
}

export async function listAgentSessionsAsync(provider: AgentProvider, limit = 40): Promise<AgentSessionSummary[]> {
  if (provider === 'claude') return listClaudeSessionsAsync(limit);
  return provider === 'antigravity' ? listAntigravityChats(limit) : listAgentSessions(provider, limit);
}

/** Whether the last parsed revision ended mid-turn, so unchanged polls can still answer. */
const pendingByRevision = new Map<string, { pending: boolean; lastActivity: number }>();

/** Rebuild a session's visible conversation (user turns + assistant text and tool pills). */
export function loadAgentSession(provider: AgentProvider, id: string, previousRevision?: string): AgentSessionSnapshot {
  if (provider === 'antigravity') return loadAntigravitySession(id, previousRevision);
  if (provider === 'grok') return loadGrokSession(id, previousRevision);
  const files = provider === 'claude'
    ? claudeSessionFiles().filter(f => path.basename(f.file, '.jsonl') === id).map(f => f.file)
    : codexRolloutFiles().get(id) ?? [];
  if (!files.length) throw new Error(`${provider} session ${id} not found`);
  const revision = fileRevision(files);
  const lastWrite = Math.max(...files.map(f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }));
  const cached = pendingByRevision.get(revision);
  if (revision === previousRevision && cached) return { revision, unchanged: true, messages: [], running: isRunning(cached.pending, cached.lastActivity) };
  const records = provider === 'codex' ? mergeSessionRecords(files.map(readJsonl)) : readJsonl(files[0]);
  if (!records.length) return { revision: previousRevision ?? '', unchanged: true, messages: [] };
  const pending = provider === 'claude' ? claudeTurnPending(records) : codexRolloutPending(records);
  const lastActivity = provider === 'claude' ? claudeActivityAt(records, lastWrite) : lastWrite;
  if (pendingByRevision.size > 50) pendingByRevision.clear();
  pendingByRevision.set(revision, { pending, lastActivity });
  return { ...(provider === 'claude' ? rebuildClaudeHistory(records) : rebuildCodexHistory(records)), createdAt: records.map(r => Date.parse(r.timestamp)).find(t => Number.isFinite(t) && t > 0) ?? 0, revision, running: isRunning(pending, lastActivity) };
}

/** The newest file of one Claude chat. A chat moved to another folder can leave its old copy behind. */
async function findClaudeFile(id: string): Promise<string> {
  const root = claudeProjectsDir();
  const found = await Promise.all((await fsp.readdir(root).catch(() => [] as string[])).map(async dir => {
    const file = path.join(root, dir, `${id}.jsonl`);
    return fsp.stat(file).then(stat => ({ file, mtime: stat.mtimeMs }), () => null);
  }));
  const newest = found.reduce((best, f) => (f && (!best || f.mtime > best.mtime) ? f : best), null);
  if (!newest) throw new Error(`claude session ${id} not found`);
  return newest.file;
}

async function loadClaudeSession(id: string, previousRevision?: string, changesOnly = false): Promise<AgentSessionSnapshot> {
  const view = await readClaudeTranscript(await findClaudeFile(id), applyClaudeRecord, changesOnly ? previousRevision : undefined);
  const { revision, messages, cwd, createdAt, keep } = view;
  const running = isRunning(claudeTurnPending([view.lastTurn]), claudeActivityAt([view.lastActivity], view.mtimeMs));
  if (revision === previousRevision) return { revision, unchanged: true, messages: [], running };
  if (!view.lastTurn && !createdAt) return { revision: previousRevision ?? '', unchanged: true, messages: [] };
  const lastUserAt = messages.reduce((at, m) => m.role === 'user' ? Math.max(at, m.timestamp) : at, 0);
  return { cwd, createdAt, revision, running, lastUserAt, messages: keep ? messages.slice(keep) : [...messages], ...(keep ? { keep } : {}) };
}

/** Non-blocking loadAgentSession: async file walks and reads, chunked parsing
 *  that yields to the event loop. Interactive callers (chat open, unread,
 *  bridge, perception) should prefer this so loading a large transcript never
 *  freezes the window. Keep the logic mirrored with the sync version above. */
export async function loadAgentSessionAsync(provider: AgentProvider, id: string, previousRevision?: string, changesOnly = false): Promise<AgentSessionSnapshot> {
  if (provider === 'antigravity') return loadAntigravitySessionAsync(id, previousRevision);
  if (provider === 'grok') return loadGrokSessionAsync(id, previousRevision);
  if (provider === 'claude') return loadClaudeSession(id, previousRevision, changesOnly);
  const files = (await codexRolloutFilesAsync()).get(id) ?? [];
  if (!files.length) throw new Error(`${provider} session ${id} not found`);
  const revision = fileRevision(files);
  const lastWrite = Math.max(...files.map(f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }));
  const cached = pendingByRevision.get(revision);
  if (revision === previousRevision && cached) return { revision, unchanged: true, messages: [], running: isRunning(cached.pending, cached.lastActivity) };
  // Unread, device and title pollers reload the same transcripts without a
  // revision; reuse the rebuilt history while the files are unchanged.
  const key = `${provider}:${id}`;
  const reused = asyncSnapshots.get(key);
  if (reused?.revision === revision) {
    asyncSnapshots.delete(key); asyncSnapshots.set(key, reused);
    return { ...reused.snapshot, messages: [...reused.snapshot.messages], revision, running: isRunning(reused.pending, reused.lastActivity) };
  }
  const records = mergeSessionRecords(await Promise.all(files.map(readJsonlAsync)));
  if (!records.length) return { revision: previousRevision ?? '', unchanged: true, messages: [] };
  const pending = codexRolloutPending(records);
  const lastActivity = lastWrite;
  if (pendingByRevision.size > 50) pendingByRevision.clear();
  pendingByRevision.set(revision, { pending, lastActivity });
  const snapshot = { ...await rebuildCodexHistoryAsync(records), createdAt: records.map(r => Date.parse(r.timestamp)).find(t => Number.isFinite(t) && t > 0) ?? 0 };
  asyncSnapshots.delete(key); asyncSnapshots.set(key, { revision, pending, lastActivity, snapshot });
  while (asyncSnapshots.size > 12) asyncSnapshots.delete(asyncSnapshots.keys().next().value!);
  return { ...snapshot, messages: [...snapshot.messages], revision, running: isRunning(pending, lastActivity) };
}
const asyncSnapshots = new Map<string, { revision: string; pending: boolean; lastActivity: number; snapshot: { cwd?: string; createdAt: number; messages: AgentHistoryMessage[] } }>();

export function rebuildClaudeHistory(records: any[]): { cwd?: string; messages: AgentHistoryMessage[] } {
  const state: ClaudeState = { builder: new HistoryBuilder(), createdAt: 0 };
  for (const record of records) applyClaudeRecord(state, record);
  return { cwd: state.cwd, messages: state.builder.snapshot() };
}

/** Adds one transcript line to the conversation. */
function applyClaudeRecord(state: ClaudeState, l: any) {
  if (!l || l.isSidechain || (l.type !== 'user' && l.type !== 'assistant')) return;
  const b = state.builder;
  if (l.type === 'assistant' || !l.isMeta) state.lastTurn = l;
  if (!l.isMeta) state.lastActivity = l;
  if (l.cwd) state.cwd = l.cwd; // latest folder, so turns run where the session now lives
  const ts = Date.parse(l.timestamp) || Date.now();
  const content = l.message?.content;
  if (l.type === 'user') {
    if (Array.isArray(content) && content.some((c: any) => c.type === 'tool_result')) {
      for (const c of content) {
        if (c.type === 'tool_result') b.toolEnd(c.tool_use_id, stringifyToolOutput(c.content), !!c.is_error, ts, extractImages(c.content));
      }
    } else if (!l.isMeta) {
      const text = firstUserText(content);
      const images = extractImages(content);
      if (text || images.length) b.user(text, ts, images);
    }
  } else if (Array.isArray(content)) {
    for (const c of content) {
      if (c.type === 'text' && c.text) b.text(c.text, ts, { itemId: l.message.id ?? l.uuid });
      else if (c.type === 'thinking' && c.thinking) b.thinking(c.thinking, ts);
      else if (c.type === 'tool_use') b.toolStart(c.id, c.name, c.input, ts);
    }
    const u = l.message.usage;
    if (u) b.usage(l.message.id ?? l.uuid ?? String(ts), {
      inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      outputTokens: u.output_tokens,
      cachedTokens: u.cache_read_input_tokens,
    }, ts);
  }
}

export function rebuildCodexHistory(records: any[]) {
  const iterator = codexHistoryBuilder(records);
  let next = iterator.next();
  while (!next.done) next = iterator.next();
  return next.value;
}
export async function rebuildCodexHistoryAsync(records: any[]) {
  const iterator = codexHistoryBuilder(records);
  let next = iterator.next(), count = 0;
  while (!next.done) {
    if (++count % 64 === 0) await yieldToIO();
    next = iterator.next();
  }
  return next.value;
}
function* codexHistoryBuilder(records: any[]): Generator<void, { cwd?: string; messages: AgentHistoryMessage[] }> {
  const b = new HistoryBuilder();
  let cwd: string | undefined;
  let total = { input_tokens: 0, output_tokens: 0, cached_input_tokens: 0 };
  let baseline = { ...total };
  for (const l of records) {
    yield;
    const p = l.payload;
    const ts = Date.parse(l.timestamp) || Date.now();
    if (l.type === 'session_meta') { cwd ??= p?.cwd; continue; }
    if (l.type === 'turn_context' && typeof p?.cwd === 'string') { cwd = p.cwd; continue; }
    if (l.type === 'event_msg' && p?.type === 'turn_aborted') { b.text('⏹️ Stopped', ts); continue; }
    if (l.type === 'event_msg' && p?.type === 'token_count' && p.info?.total_token_usage) {
      total = p.info.total_token_usage;
      b.usage('turn', {
        inputTokens: Math.max(0, (total.input_tokens ?? 0) - baseline.input_tokens),
        outputTokens: Math.max(0, (total.output_tokens ?? 0) - baseline.output_tokens),
        cachedTokens: Math.max(0, (total.cached_input_tokens ?? 0) - baseline.cached_input_tokens),
      }, ts);
      continue;
    }
    if (l.type !== 'response_item' || !p) continue;
    if (p.type === 'message') {
      const text = (p.content ?? []).map((c: any) => c.text ?? '').join('\n');
      if (p.role === 'user') {
        const cleaned = cleanUserText(text);
        const images = extractImages(p.content);
        if ((cleaned || images.length) && !cleaned.startsWith('# AGENTS.md')) {
          b.user(cleaned, ts, images);
          baseline = { input_tokens: total.input_tokens ?? 0, output_tokens: total.output_tokens ?? 0, cached_input_tokens: total.cached_input_tokens ?? 0 };
        }
      } else if (p.role === 'assistant' && p.channel !== 'analysis' && text.trim()) {
        b.text(text.trim(), ts, { itemId: p.id, phase: p.phase ?? (['commentary', 'final'].includes(p.channel) ? (p.channel === 'final' ? 'final_answer' : 'commentary') : undefined) });
      }
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
      let input: any = p.arguments ?? p.input;
      if (typeof input === 'string') { try { input = JSON.parse(input); } catch { input = { input } } }
      b.toolStart(p.call_id, p.name, input, ts);
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
      const raw = typeof p.output === 'string' ? p.output : p.output?.content ?? p.output;
      const output = typeof raw === 'string' ? raw : stringifyToolOutput(raw);
      b.toolEnd(p.call_id, output, false, ts, extractImages(raw));
    } else if (p.type === 'reasoning') {
      const summary = (p.summary ?? []).map((x: any) => x.text ?? '').filter(Boolean).join('\n\n');
      if (summary) b.thinking(summary, ts);
    } else if (p.type === 'web_search_call') {
      const id = p.id ?? `ws-${ts}`;
      b.toolStart(id, 'web_search', { query: p.action?.query ?? p.action?.queries?.[0] }, ts);
    }
  }
  b.flush();
  if (b.messages.length === 0) {
    // Newer Codex-app threads keep their history in its SQLite store, which
    // Electron's Node can't read; the session itself still resumes fine.
    b.messages.push({
      role: 'assistant',
      content: "This thread's earlier messages live in the Codex app and can't be shown here, but Codex still remembers them. Send a message to continue.",
      timestamp: Date.now(),
    });
  }
  return { cwd, messages: b.messages };
}
