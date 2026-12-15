// Read-only session discovery and transcript parsing for Grok Build
// (desktop ~/.grok/agent-host-daemon + CLI ~/.grok/sessions).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HistoryBuilder, fileRevision, parseTimestamp, readJsonlSync, readJsonlAsync } from './historyBuilder.js';
import { isRunning } from './sessionActivity.js';
import type { AgentHistoryMessage, AgentSessionSnapshot, AgentSessionSummary } from './types.js';

interface GrokSessionEntry {
  kind: 'desktop' | 'cli';
  id: string;
  transcript: string;
  metaFile?: string;
  title?: string;
  cwd?: string;
  createdAt?: number;
  mtime: number;
  birthtime: number;
}

/** Extract the user's prompt from Grok Build desktop's `<user_query>` wrapper. */
export function cleanGrokUserText(raw: string): string {
  const queryMatch = /<user_query>\s*([\s\S]*?)\s*<\/user_query>/i.exec(raw);
  if (queryMatch) return queryMatch[1].trim();
  return raw
    .replace(/<(timestamp|system-reminder|environment_context|user_instructions)>[\s\S]*?<\/\1>/gi, '')
    .trim();
}

function extractInlineTimestamp(raw: string, fallback: number): number {
  const m = /<timestamp>\s*([\s\S]*?)\s*<\/timestamp>/i.exec(raw);
  if (m?.[1]) {
    const parsed = Date.parse(m[1].trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

function readJsonSync(file?: string): any {
  if (!file) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function readActiveGrokCliSessions(home: string): Set<string> {
  const active = new Set<string>();
  const data = readJsonSync(path.join(home, '.grok', 'active_sessions.json'));
  if (!data) return active;
  if (Array.isArray(data)) {
    for (const item of data) {
      if (typeof item === 'string') active.add(item);
      else if (item?.session_id) active.add(String(item.session_id));
      else if (item?.id) active.add(String(item.id));
    }
  } else if (typeof data === 'object') {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && 'session_id' in (v as any)) active.add(String((v as any).session_id));
      else active.add(k);
    }
  }
  return active;
}

function decodeEncodedCwd(encoded: string): string | undefined {
  try {
    const decoded = decodeURIComponent(encoded);
    if (decoded && decoded !== encoded) return decoded;
  } catch { /* not URI-encoded */ }
  return undefined;
}

function discoverGrokSessions(home = os.homedir()): GrokSessionEntry[] {
  const byId = new Map<string, GrokSessionEntry>();

  // 1. Grok Build Desktop: ~/.grok/agent-host-daemon/projects/*/agent-transcripts/<id>/<id>.jsonl
  //    + ~/.grok/agent-host-daemon/sessions/<id>/meta.json
  const daemonRoot = path.join(home, '.grok', 'agent-host-daemon');
  const projectsRoot = path.join(daemonRoot, 'projects');
  let projects: fs.Dirent[] = [];
  try { projects = fs.readdirSync(projectsRoot, { withFileTypes: true }); } catch { /* none */ }
  for (const proj of projects) {
    if (!proj.isDirectory()) continue;
    const transcriptsRoot = path.join(projectsRoot, proj.name, 'agent-transcripts');
    let sessionDirs: fs.Dirent[] = [];
    try { sessionDirs = fs.readdirSync(transcriptsRoot, { withFileTypes: true }); } catch { continue; }
    for (const sDir of sessionDirs) {
      if (!sDir.isDirectory()) continue;
      const id = sDir.name;
      const transcript = path.join(transcriptsRoot, id, `${id}.jsonl`);
      let stat: fs.Stats;
      try { stat = fs.statSync(transcript); } catch { continue; }
      const metaFile = path.join(daemonRoot, 'sessions', id, 'meta.json');
      const meta = readJsonSync(metaFile);
      if (meta?.isArchived) continue;
      const cwd = Array.isArray(meta?.workspacePaths) && meta.workspacePaths[0] ? String(meta.workspacePaths[0]) : undefined;
      const updatedAt = Math.max(stat.mtimeMs, parseTimestamp(meta?.updatedAtMs, 0));
      const existing = byId.get(id);
      if (!existing || updatedAt > existing.mtime) {
        byId.set(id, {
          kind: 'desktop',
          id,
          transcript,
          metaFile: meta ? metaFile : undefined,
          title: typeof meta?.title === 'string' && meta.title.trim() ? meta.title.trim() : undefined,
          cwd,
          createdAt: parseTimestamp(meta?.createdAtMs, stat.birthtimeMs),
          mtime: updatedAt,
          birthtime: stat.birthtimeMs,
        });
      }
    }
  }

  // 2. Grok CLI: ~/.grok/sessions/<encoded-cwd>/<session-id>/updates.jsonl + summary.json
  const cliRoot = path.join(home, '.grok', 'sessions');
  let cwdDirs: fs.Dirent[] = [];
  try { cwdDirs = fs.readdirSync(cliRoot, { withFileTypes: true }); } catch { /* none */ }
  for (const cwdDir of cwdDirs) {
    if (!cwdDir.isDirectory()) continue;
    let sessionDirs: fs.Dirent[] = [];
    try { sessionDirs = fs.readdirSync(path.join(cliRoot, cwdDir.name), { withFileTypes: true }); } catch { continue; }
    for (const sDir of sessionDirs) {
      if (!sDir.isDirectory()) continue;
      const id = sDir.name;
      const dir = path.join(cliRoot, cwdDir.name, id);
      const transcript = path.join(dir, 'updates.jsonl');
      let stat: fs.Stats;
      try { stat = fs.statSync(transcript); } catch { continue; }
      if (stat.size === 0) continue;
      const summaryFile = path.join(dir, 'summary.json');
      const summary = readJsonSync(summaryFile);
      const cwd = (typeof summary?.cwd === 'string' && summary.cwd) || decodeEncodedCwd(cwdDir.name);
      const updatedAt = Math.max(stat.mtimeMs, parseTimestamp(summary?.updated_at ?? summary?.updatedAt, 0));
      const existing = byId.get(id);
      if (!existing || updatedAt > existing.mtime) {
        byId.set(id, {
          kind: 'cli',
          id,
          transcript,
          metaFile: summary ? summaryFile : undefined,
          title: typeof summary?.title === 'string' && summary.title.trim() ? summary.title.trim() : undefined,
          cwd,
          createdAt: parseTimestamp(summary?.created_at ?? summary?.createdAt, stat.birthtimeMs),
          mtime: updatedAt,
          birthtime: stat.birthtimeMs,
        });
      }
    }
  }

  return [...byId.values()].sort((a, b) => b.mtime - a.mtime);
}

function extractTextBlocks(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b: any) => b && (b.type === 'text' || b.type === 'input_text' || b.type === 'output_text'))
    .map((b: any) => String(b.text ?? ''))
    .join('\n')
    .trim();
}

export function rebuildGrokHistory(records: any[], fallbackTs = 0): { cwd?: string; messages: AgentHistoryMessage[] } {
  const b = new HistoryBuilder();
  let cwd: string | undefined;
  let openTools: string[] = [];

  const closeOpenTools = (ts: number) => {
    for (const toolId of openTools) b.toolEnd(toolId, '', false, ts);
    openTools = [];
  };

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (!r || typeof r !== 'object') continue;
    if (!cwd && typeof r.cwd === 'string' && r.cwd) cwd = r.cwd;

    const rawTs = parseTimestamp(r.timestamp ?? r.created_at ?? r.createdAt ?? r.ts, fallbackTs);
    const role: string | undefined = r.role ?? r.message?.role ?? (r.type === 'user' || r.type === 'assistant' ? r.type : undefined);
    const content = r.message?.content ?? r.content ?? r.payload?.content;

    if (role === 'user') {
      closeOpenTools(rawTs);
      const rawText = extractTextBlocks(content);
      const ts = extractInlineTimestamp(rawText, rawTs);
      const text = cleanGrokUserText(rawText);
      if (text) b.user(text, ts);
      continue;
    }

    if (role === 'assistant') {
      if (typeof content === 'string') {
        if (content.trim()) {
          closeOpenTools(rawTs);
          b.text(content.trim(), rawTs);
        }
      } else if (Array.isArray(content)) {
        for (let j = 0; j < content.length; j++) {
          const part = content[j];
          if (!part || typeof part !== 'object') continue;
          if (part.type === 'thinking' || part.type === 'reasoning') {
            const thought = String(part.thinking ?? part.text ?? '').trim();
            if (thought) b.thinking(thought, rawTs);
          } else if (part.type === 'text' || part.type === 'output_text') {
            const text = String(part.text ?? '').trim();
            if (text) {
              closeOpenTools(rawTs);
              b.text(text, rawTs);
            }
          } else if (part.type === 'tool_use' || part.type === 'tool_call') {
            const toolId = String(part.id ?? part.call_id ?? `grok-${i}-${j}`);
            b.toolStart(toolId, String(part.name ?? 'tool'), part.input ?? part.arguments ?? {}, rawTs);
            openTools.push(toolId);
          } else if (part.type === 'tool_result') {
            const toolId = String(part.tool_use_id ?? part.call_id ?? openTools.shift() ?? '');
            if (toolId) {
              openTools = openTools.filter(id => id !== toolId);
              const out = typeof part.content === 'string' ? part.content : JSON.stringify(part.content ?? '');
              b.toolEnd(toolId, out, part.is_error === true, rawTs);
            }
          }
        }
      }
      continue;
    }

    // Grok CLI updates.jsonl event records (tool_result / assistant_message / user_message)
    if (r.type === 'user_message' && typeof r.text === 'string' && r.text.trim()) {
      closeOpenTools(rawTs);
      b.user(cleanGrokUserText(r.text), rawTs);
    } else if (r.type === 'assistant_message' && typeof r.text === 'string' && r.text.trim()) {
      closeOpenTools(rawTs);
      b.text(r.text.trim(), rawTs);
    } else if (r.type === 'tool_result' && (r.tool_use_id || r.call_id)) {
      const toolId = String(r.tool_use_id ?? r.call_id);
      openTools = openTools.filter(id => id !== toolId);
      const out = typeof r.output === 'string' ? r.output : typeof r.content === 'string' ? r.content : JSON.stringify(r.output ?? r.content ?? '');
      b.toolEnd(toolId, out, r.is_error === true || r.error != null, rawTs);
    }
  }

  closeOpenTools(fallbackTs);
  b.flush();
  return { cwd, messages: b.messages };
}

export function grokTurnPending(records: any[]): boolean {
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (!r || typeof r !== 'object') continue;
    const role = r.role ?? r.message?.role ?? (r.type === 'user' || r.type === 'assistant' ? r.type : undefined);
    if (role === 'user' || r.type === 'user_message') return true;
    if (role === 'assistant') {
      const content = r.message?.content ?? r.content;
      if (Array.isArray(content)) {
        const hasToolUse = content.some((p: any) => p?.type === 'tool_use' || p?.type === 'tool_call');
        const hasText = content.some((p: any) => (p?.type === 'text' || p?.type === 'output_text') && String(p.text ?? '').trim());
        if (hasToolUse) return true;
        if (hasText) return false;
      } else if (typeof content === 'string' && content.trim()) {
        return false;
      }
      return false;
    }
    if (r.type === 'assistant_message') return false;
    if (r.type === 'tool_result') return true;
  }
  return false;
}

export function grokTerminalStatus(records: any[]): 'completed' | 'stopped' | 'error' | undefined {
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (!r || typeof r !== 'object') continue;
    if (r.type === 'error' || r.is_error === true) return 'error';
    const role = r.role ?? r.message?.role ?? (r.type === 'assistant' ? 'assistant' : undefined);
    if (role === 'assistant' || r.type === 'assistant_message') {
      return grokTurnPending([r]) ? undefined : 'completed';
    }
    return undefined;
  }
  return undefined;
}

const summaryCache = new Map<string, { revision: string; summary: AgentSessionSummary | null }>();

export function listGrokSessions(limit = 40, home = os.homedir()): AgentSessionSummary[] {
  const out: AgentSessionSummary[] = [];
  for (const session of discoverGrokSessions(home)) {
    const files = session.metaFile ? [session.transcript, session.metaFile] : [session.transcript];
    const revision = fileRevision(files);
    const cached = summaryCache.get(session.transcript);
    if (cached?.revision === revision) {
      if (cached.summary) out.push(cached.summary);
      continue;
    }
    const records = readJsonlSync(session.transcript);
    const history = rebuildGrokHistory(records, session.mtime);
    if (!history.messages.length) {
      summaryCache.set(session.transcript, { revision, summary: null });
      continue;
    }
    const firstUser = history.messages.find(m => m.role === 'user')?.content?.replace(/\s+/g, ' ').trim();
    const title = (session.title || firstUser || 'Grok Build chat').slice(0, 80);
    const summary: AgentSessionSummary = {
      provider: 'grok',
      id: session.id,
      title,
      cwd: session.cwd ?? history.cwd,
      createdAt: session.createdAt || history.messages.find(m => m.timestamp > 0)?.timestamp || session.birthtime,
      updatedAt: session.mtime,
    };
    summaryCache.set(session.transcript, { revision, summary });
    out.push(summary);
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)).slice(0, limit);
}

const pendingByRevision = new Map<string, { pending: boolean; lastActivity: number }>();

function buildSnapshot(session: GrokSessionEntry, records: any[], revision: string, home: string, previousRevision?: string): AgentSessionSnapshot {
  if (!records.length) return { revision: previousRevision ?? '', unchanged: true, messages: [] };
  const activeCli = session.kind === 'cli' && readActiveGrokCliSessions(home).has(session.id);
  const pending = activeCli || grokTurnPending(records);
  if (pendingByRevision.size > 50) pendingByRevision.clear();
  pendingByRevision.set(revision, { pending, lastActivity: session.mtime });
  const history = rebuildGrokHistory(records, session.mtime);
  return {
    ...history,
    cwd: session.cwd ?? history.cwd,
    ...(session.title ? { title: session.title } : {}),
    sessionId: session.id,
    createdAt: session.createdAt || history.messages.find(m => m.timestamp > 0)?.timestamp || session.birthtime,
    revision,
    running: isRunning(pending, session.mtime),
  };
}

export function loadGrokSession(id: string, previousRevision?: string, home = os.homedir()): AgentSessionSnapshot {
  const session = discoverGrokSessions(home).find(s => s.id === id);
  if (!session) throw new Error(`grok session ${id} not found`);
  const files = session.metaFile ? [session.transcript, session.metaFile] : [session.transcript];
  const revision = fileRevision(files);
  const cached = pendingByRevision.get(revision);
  if (revision === previousRevision && cached) {
    return { revision, unchanged: true, messages: [], running: isRunning(cached.pending, cached.lastActivity) };
  }
  return buildSnapshot(session, readJsonlSync(session.transcript), revision, home, previousRevision);
}

export async function loadGrokSessionAsync(id: string, previousRevision?: string, home = os.homedir()): Promise<AgentSessionSnapshot> {
  const session = discoverGrokSessions(home).find(s => s.id === id);
  if (!session) throw new Error(`grok session ${id} not found`);
  const files = session.metaFile ? [session.transcript, session.metaFile] : [session.transcript];
  const revision = fileRevision(files);
  const cached = pendingByRevision.get(revision);
  if (revision === previousRevision && cached) {
    return { revision, unchanged: true, messages: [], running: isRunning(cached.pending, cached.lastActivity) };
  }
  return buildSnapshot(session, await readJsonlAsync(session.transcript), revision, home, previousRevision);
}

export async function scanRunningGrokSessions(
  home = os.homedir(),
  now = Date.now(),
): Promise<Array<{ summary: AgentSessionSummary; running: boolean; status?: 'running' | 'completed' | 'stopped' | 'error'; preview: string }>> {
  const activeCli = readActiveGrokCliSessions(home);
  const sessions = discoverGrokSessions(home);
  const results: Array<{ summary: AgentSessionSummary; running: boolean; status?: 'running' | 'completed' | 'stopped' | 'error'; preview: string }> = [];
  for (const session of sessions) {
    const isCliActive = session.kind === 'cli' && activeCli.has(session.id);
    if (!isCliActive && !isRunning(true, session.mtime, now)) continue;
    const records = await readJsonlAsync(session.transcript);
    if (!records.length) continue;
    const pending = isCliActive || grokTurnPending(records);
    const live = isRunning(pending, session.mtime, now);
    const status = live ? 'running' : grokTerminalStatus(records);
    const history = rebuildGrokHistory(records, session.mtime);
    if (!history.messages.length) continue;
    const title = (session.title || history.messages.find(m => m.role === 'user')?.content || 'Grok Build chat').replace(/\s+/g, ' ').trim().slice(0, 80);
    const preview = [...history.messages].reverse().find(m => m.role === 'assistant' && m.content.trim())?.content
      .replace(/```[\s\S]*?(?:```|$)/g, '').trim().slice(-1200) ?? '';
    results.push({
      summary: {
        provider: 'grok',
        id: session.id,
        title,
        cwd: session.cwd ?? history.cwd,
        updatedAt: session.mtime,
      },
      running: live,
      status,
      preview,
    });
  }
  return results;
}
