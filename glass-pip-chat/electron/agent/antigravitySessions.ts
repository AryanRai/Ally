// Read-only session discovery and transcript parsing for Google Antigravity
// (desktop ~/.gemini/antigravity, IDE ~/.gemini/antigravity-ide, CLI ~/.gemini/antigravity-cli).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HistoryBuilder, fileRevision, parseTimestamp, readJsonlSync, readJsonlAsync } from './historyBuilder.js';
import { isRunning } from './sessionActivity.js';
import {
  detectAntigravityHub, extractAntigravityStepText, extractAntigravityStepThinking,
  getAntigravityCascadeSteps, listAntigravityTrajectories,
  type AntigravityTrajectorySummary,
} from './antigravityLs.js';
import type { AgentHistoryMessage, AgentSessionSnapshot, AgentSessionSummary } from './types.js';

const ANTIGRAVITY_DIRS = ['antigravity', 'antigravity-ide', 'antigravity-cli'] as const;

export function antigravitySessionSource(id: string, home = os.homedir()): typeof ANTIGRAVITY_DIRS[number] | undefined {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return undefined;
  return ANTIGRAVITY_DIRS.find(source => fs.existsSync(path.join(home, '.gemini', source, 'brain', id)));
}

interface AntigravitySessionFiles {
  id: string;
  root: string;
  transcript: string;
  annotation?: string;
  mtime: number;
  birthtime: number;
}

/** Extract the user's actual request from Antigravity's XML-wrapped USER_INPUT content. */
export function cleanAntigravityUserText(raw: string): string {
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(raw);
  if (reqMatch) return reqMatch[1].trim();
  return raw
    .replace(/<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE|EPHEMERAL_MESSAGE)>[\s\S]*?<\/\1>/gi, '')
    .trim();
}

function readAnnotationTitle(file?: string): string | undefined {
  if (!file) return undefined;
  try {
    const text = fs.readFileSync(file, 'utf8');
    const match = /\btitle\s*:\s*"((?:\\.|[^"\\])*)"/.exec(text);
    if (!match) return undefined;
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return undefined;
  }
}

function isLikelyFsPath(candidate: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|\\\\|\/|~[\\/])/.test(candidate);
}

function extractWorkspaceCwd(records: any[]): string | undefined {
  for (const r of records) {
    if (typeof r?.cwd === 'string' && isLikelyFsPath(r.cwd.trim())) return r.cwd.trim();
    if (typeof r?.workspace_path === 'string' && isLikelyFsPath(r.workspace_path.trim())) return r.workspace_path.trim();
    if (typeof r?.content === 'string') {
      const m = /(?:Active workspace|Workspace Path|workspace root)\s*:\s*([^\r\n]+)/i.exec(r.content);
      if (m?.[1]) {
        const candidate = m[1].trim().replace(/^`|`$/g, '');
        if (candidate && candidate !== 'None' && isLikelyFsPath(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

function findTranscriptInBrain(brainDir: string): string | undefined {
  const logsDir = path.join(brainDir, '.system_generated', 'logs');
  const full = path.join(logsDir, 'transcript_full.jsonl');
  if (fs.existsSync(full)) return full;
  const rolling = path.join(logsDir, 'transcript.jsonl');
  if (fs.existsSync(rolling)) return rolling;
  return undefined;
}

function discoverAntigravitySessions(home = os.homedir()): AntigravitySessionFiles[] {
  const byId = new Map<string, AntigravitySessionFiles>();
  for (const dirName of ANTIGRAVITY_DIRS) {
    const root = path.join(home, '.gemini', dirName);
    const brainRoot = path.join(root, 'brain');
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(brainRoot, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const id = ent.name;
      const transcript = findTranscriptInBrain(path.join(brainRoot, id));
      if (!transcript) continue;
      let stat: fs.Stats;
      try { stat = fs.statSync(transcript); } catch { continue; }
      const ann = path.join(root, 'annotations', `${id}.pbtxt`);
      const annotation = fs.existsSync(ann) ? ann : undefined;
      const existing = byId.get(id);
      if (!existing || stat.mtimeMs > existing.mtime) {
        byId.set(id, { id, root, transcript, annotation, mtime: stat.mtimeMs, birthtime: stat.birthtimeMs });
      }
    }
  }
  return [...byId.values()].sort((a, b) => b.mtime - a.mtime);
}

async function discoverAntigravitySessionsAsync(home = os.homedir()): Promise<AntigravitySessionFiles[]> {
  const byId = new Map<string, AntigravitySessionFiles>();
  for (const dirName of ANTIGRAVITY_DIRS) {
    const root = path.join(home, '.gemini', dirName);
    const brainRoot = path.join(root, 'brain');
    let entries: fs.Dirent[] = [];
    try { entries = await fsp.readdir(brainRoot, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const id = ent.name;
      const logsDir = path.join(brainRoot, id, '.system_generated', 'logs');
      let transcript: string | undefined;
      for (const name of ['transcript_full.jsonl', 'transcript.jsonl']) {
        const candidate = path.join(logsDir, name);
        try { await fsp.access(candidate); transcript = candidate; break; } catch { /* try next */ }
      }
      if (!transcript) continue;
      let stat: fs.Stats;
      try { stat = await fsp.stat(transcript); } catch { continue; }
      const ann = path.join(root, 'annotations', `${id}.pbtxt`);
      let annotation: string | undefined;
      try { await fsp.access(ann); annotation = ann; } catch { /* no annotation */ }
      const existing = byId.get(id);
      if (!existing || stat.mtimeMs > existing.mtime) {
        byId.set(id, { id, root, transcript, annotation, mtime: stat.mtimeMs, birthtime: stat.birthtimeMs });
      }
    }
  }
  return [...byId.values()].sort((a, b) => b.mtime - a.mtime);
}

export function rebuildAntigravityHistory(records: any[]): { cwd?: string; messages: AgentHistoryMessage[] } {
  const b = new HistoryBuilder();
  const cwd = extractWorkspaceCwd(records);
  const openTools: string[] = [];
  let lastUserText = '';
  let lastUserStep = -1;

  for (let idx = 0; idx < records.length; idx++) {
    const r = records[idx];
    if (!r || typeof r !== 'object') continue;
    if (r.source === 'SYSTEM' || r.type === 'SYSTEM_MESSAGE') continue;
    const ts = parseTimestamp(r.created_at ?? r.timestamp, 0);

    if (r.type === 'USER_INPUT') {
      const text = cleanAntigravityUserText(typeof r.content === 'string' ? r.content : '');
      if (!text) continue;
      // Antigravity may log a retried initial prompt with the same step_index and text.
      if (r.step_index === lastUserStep && text === lastUserText) continue;
      lastUserStep = r.step_index ?? -1;
      lastUserText = text;
      openTools.length = 0;
      b.user(text, ts);
      continue;
    }

    if (r.type === 'PLANNER_RESPONSE') {
      if (typeof r.thinking === 'string' && r.thinking.trim()) {
        b.thinking(r.thinking.trim(), ts);
      }
      if (Array.isArray(r.tool_calls)) {
        for (let i = 0; i < r.tool_calls.length; i++) {
          const call = r.tool_calls[i];
          if (!call?.name) continue;
          const toolId = String(call.id ?? `ag-${r.step_index ?? idx}-${i}`);
          b.toolStart(toolId, String(call.name), call.args ?? call.input ?? {}, ts);
          openTools.push(toolId);
        }
      }
      if (typeof r.content === 'string' && r.content.trim()) {
        b.text(r.content.trim(), ts);
      }
      if (r.input_tokens != null || r.output_tokens != null) {
        b.usage(`ag-${r.step_index ?? idx}`, {
          inputTokens: typeof r.input_tokens === 'number' ? r.input_tokens : undefined,
          outputTokens: typeof r.output_tokens === 'number' ? r.output_tokens : undefined,
          cachedTokens: typeof r.cache_read_tokens === 'number' ? r.cache_read_tokens : undefined,
        }, ts);
      }
      continue;
    }

    if (r.source === 'MODEL' && (r.type === 'GENERIC' || r.type === 'TOOL_RESPONSE')) {
      const toolId = openTools.shift();
      if (toolId && r.status !== 'RUNNING') {
        const output = typeof r.content === 'string' ? r.content : JSON.stringify(r.content ?? '');
        b.toolEnd(toolId, output, r.status === 'ERROR' || r.is_error === true, ts);
      }
    }
  }
  b.flush();
  return { cwd, messages: b.messages };
}

export function antigravityTurnPending(records: any[]): boolean {
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (!r || r.source === 'SYSTEM' || r.type === 'SYSTEM_MESSAGE') continue;
    if (['CANCELLED', 'STOPPED', 'ERROR'].includes(r.status)) return false;
    if (r.status === 'RUNNING') return true;
    if (r.type === 'USER_INPUT') return true;
    if (r.type === 'PLANNER_RESPONSE') {
      if (Array.isArray(r.tool_calls) && r.tool_calls.length > 0 && !String(r.content ?? '').trim()) return true;
      return r.status !== 'DONE';
    }
    if (r.source === 'MODEL' && (r.type === 'GENERIC' || r.type === 'TOOL_RESPONSE')) {
      return true;
    }
  }
  return false;
}

export function antigravityTerminalStatus(records: any[]): 'completed' | 'stopped' | 'error' | undefined {
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (!r || r.source === 'SYSTEM' || r.type === 'SYSTEM_MESSAGE') continue;
    if (r.status === 'ERROR') return 'error';
    if (r.status === 'CANCELLED' || r.status === 'STOPPED') return 'stopped';
    if (r.type === 'PLANNER_RESPONSE' && r.status === 'DONE' && String(r.content ?? '').trim()) return 'completed';
    return undefined;
  }
  return undefined;
}

export function antigravityActivityAt(records: any[], fallback: number): number {
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (!r || r.source === 'SYSTEM' || r.type === 'SYSTEM_MESSAGE') continue;
    const ts = parseTimestamp(r.created_at ?? r.timestamp, NaN);
    return Number.isFinite(ts) ? ts : fallback;
  }
  return fallback;
}

const summaryCache = new Map<string, { revision: string; summary: AgentSessionSummary | null }>();

export function listAntigravitySessions(limit = 40, home = os.homedir()): AgentSessionSummary[] {
  const out: AgentSessionSummary[] = [];
  for (const session of discoverAntigravitySessions(home)) {
    const files = session.annotation ? [session.transcript, session.annotation] : [session.transcript];
    const revision = fileRevision(files);
    const cached = summaryCache.get(session.transcript);
    if (cached?.revision === revision) {
      if (cached.summary) out.push(cached.summary);
      continue;
    }
    const records = readJsonlSync(session.transcript);
    let fallback = '';
    let hasConversation = false;
    let createdAt = 0;
    for (const r of records) {
      if (!r || r.source === 'SYSTEM' || r.type === 'SYSTEM_MESSAGE') continue;
      if (!createdAt) createdAt = parseTimestamp(r.created_at ?? r.timestamp, 0);
      if (r.type === 'USER_INPUT') {
        const text = cleanAntigravityUserText(typeof r.content === 'string' ? r.content : '');
        if (text) {
          hasConversation = true;
          if (!fallback) fallback = text.replace(/\s+/g, ' ');
        }
      } else if (r.type === 'PLANNER_RESPONSE') {
        hasConversation = true;
      }
    }
    if (!hasConversation) {
      summaryCache.set(session.transcript, { revision, summary: null });
      continue;
    }
    const annotationTitle = readAnnotationTitle(session.annotation);
    const title = (annotationTitle || fallback || 'Antigravity chat').slice(0, 80);
    const summary: AgentSessionSummary = {
      provider: 'antigravity',
      id: session.id,
      title,
      cwd: extractWorkspaceCwd(records),
      createdAt: createdAt || session.birthtime,
      updatedAt: session.mtime,
    };
    summaryCache.set(session.transcript, { revision, summary });
    out.push(summary);
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)).slice(0, limit);
}

export function antigravityDesktopRunning(status?: string): boolean {
  return status === 'CASCADE_RUN_STATUS_RUNNING' || status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER';
}

export async function readAntigravityDesktopActivity(id: string): Promise<{ running: boolean; status: string } | null> {
  try {
    const hub = await detectAntigravityHub();
    const info = hub && (await listAntigravityTrajectories(hub))[id];
    return info ? { running: antigravityDesktopRunning(info.status), status: info.status ?? '' } : null;
  } catch { return null; }
}

export async function listAntigravityChats(limit = 40): Promise<AgentSessionSummary[]> {
  const local = listAntigravitySessions(Infinity);
  const hub = await detectAntigravityHub();
  if (!hub) return local.slice(0, limit);
  const trajectories = await listAntigravityTrajectories(hub).catch(() => ({} as Record<string, AntigravityTrajectorySummary>));
  const byId = new Map(local.map(chat => [chat.id, chat]));
  for (const [id, info] of Object.entries(trajectories)) {
    if (info.trajectoryMetadata?.parentConversationId
      || (info.trajectoryType && info.trajectoryType !== 'CORTEX_TRAJECTORY_TYPE_CASCADE')) continue;
    const chat = byId.get(id);
    byId.set(id, {
      id, provider: 'antigravity',
      title: (info.summary?.trim() || chat?.title || 'Antigravity chat').slice(0, 80),
      cwd: chat?.cwd,
      createdAt: parseTimestamp(info.createdTime, chat?.createdAt),
      updatedAt: parseTimestamp(info.lastModifiedTime, chat?.updatedAt),
    });
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)).slice(0, limit);
}

async function loadDesktopAntigravityChat(id: string, previousRevision?: string): Promise<AgentSessionSnapshot> {
  const hub = await detectAntigravityHub();
  const info = hub && (await listAntigravityTrajectories(hub))[id];
  if (!hub || !info) throw new Error('Open this chat in the Antigravity desktop app to load its history.');
  const revision = JSON.stringify(['antigravity-desktop', id, info.lastModifiedTime, info.stepCount, info.status]);
  const running = info.status === 'CASCADE_RUN_STATUS_RUNNING' || info.status === 'CASCADE_RUN_STATUS_WAITING_FOR_USER';
  if (revision === previousRevision) return { revision, unchanged: true, messages: [], running };
  const history = new HistoryBuilder();
  if (info.stepCount) {
    const { steps } = await getAntigravityCascadeSteps(hub, id, 0, info.stepCount);
    for (const step of steps) {
      const ts = parseTimestamp(step?.metadata?.createdAt, parseTimestamp(info.createdTime));
      if (step?.type === 'CORTEX_STEP_TYPE_USER_INPUT') {
        const text = cleanAntigravityUserText(step.userInput?.items?.map((item: { text?: string }) => item.text ?? '').join('') ?? '');
        if (text) history.user(text, ts);
      } else {
        const thought = extractAntigravityStepThinking(step);
        const text = extractAntigravityStepText(step);
        if (thought) history.thinking(thought, ts);
        if (text) history.text(text, ts);
      }
    }
  }
  history.flush();
  return { revision, sessionId: id, title: info.summary, createdAt: parseTimestamp(info.createdTime), messages: history.messages, running };
}

const pendingByRevision = new Map<string, { pending: boolean; lastActivity: number }>();

function buildSnapshot(session: AntigravitySessionFiles, records: any[], revision: string, previousRevision?: string): AgentSessionSnapshot {
  if (!records.length) return { revision: previousRevision ?? '', unchanged: true, messages: [] };
  const pending = antigravityTurnPending(records);
  const lastActivity = antigravityActivityAt(records, session.mtime);
  if (pendingByRevision.size > 50) pendingByRevision.clear();
  pendingByRevision.set(revision, { pending, lastActivity });
  const title = readAnnotationTitle(session.annotation);
  const createdAt = records.map(r => parseTimestamp(r?.created_at ?? r?.timestamp, 0)).find(t => t > 0) ?? session.birthtime;
  return {
    ...rebuildAntigravityHistory(records),
    ...(title ? { title } : {}),
    sessionId: session.id,
    createdAt,
    revision,
    running: isRunning(pending, lastActivity),
  };
}

export function loadAntigravitySession(id: string, previousRevision?: string, home = os.homedir()): AgentSessionSnapshot {
  const session = discoverAntigravitySessions(home).find(s => s.id === id);
  if (!session) throw new Error(`antigravity session ${id} not found`);
  const files = session.annotation ? [session.transcript, session.annotation] : [session.transcript];
  const revision = fileRevision(files);
  const cached = pendingByRevision.get(revision);
  if (revision === previousRevision && cached) {
    return { revision, unchanged: true, messages: [], running: isRunning(cached.pending, cached.lastActivity) };
  }
  return buildSnapshot(session, readJsonlSync(session.transcript), revision, previousRevision);
}

export async function loadAntigravitySessionAsync(id: string, previousRevision?: string, home = os.homedir()): Promise<AgentSessionSnapshot> {
  const session = (await discoverAntigravitySessionsAsync(home)).find(s => s.id === id);
  if (!session) {
    if (home === os.homedir()) return loadDesktopAntigravityChat(id, previousRevision);
    throw new Error(`antigravity session ${id} not found`);
  }
  const activity = home === os.homedir() && path.basename(session.root) === 'antigravity'
    ? await readAntigravityDesktopActivity(id) : null;
  const files = session.annotation ? [session.transcript, session.annotation] : [session.transcript];
  const revision = fileRevision(files) + (activity ? `|desktop:${activity.status}` : '');
  const cached = pendingByRevision.get(revision);
  if (revision === previousRevision && cached) {
    return { revision, unchanged: true, messages: [], running: activity ? activity.running : isRunning(cached.pending, cached.lastActivity) };
  }
  const snapshot = buildSnapshot(session, await readJsonlAsync(session.transcript), revision, previousRevision);
  return activity ? { ...snapshot, running: activity.running } : snapshot;
}

export async function scanRunningAntigravitySessions(
  home = os.homedir(),
  now = Date.now(),
): Promise<Array<{ summary: AgentSessionSummary; running: boolean; status?: 'running' | 'completed' | 'stopped' | 'error'; preview: string }>> {
  const sessions = await discoverAntigravitySessionsAsync(home);
  const hub = home === os.homedir() ? await detectAntigravityHub() : null;
  const trajectories = hub ? await listAntigravityTrajectories(hub).catch(() => ({})) : {};
  const results: Array<{ summary: AgentSessionSummary; running: boolean; status?: 'running' | 'completed' | 'stopped' | 'error'; preview: string }> = [];
  for (const session of sessions) {
    if (!isRunning(true, session.mtime, now)) continue;
    const records = await readJsonlAsync(session.transcript);
    if (!records.length) continue;
    const pending = antigravityTurnPending(records);
    const lastActivity = antigravityActivityAt(records, session.mtime);
    const desktop = path.basename(session.root) === 'antigravity' ? (trajectories as Record<string, AntigravityTrajectorySummary>)[session.id] : undefined;
    const live = desktop ? antigravityDesktopRunning(desktop.status) : isRunning(pending, lastActivity, now);
    const status = live ? 'running' : antigravityTerminalStatus(records);
    const title = readAnnotationTitle(session.annotation)
      || records.filter(r => r?.type === 'USER_INPUT').map(r => cleanAntigravityUserText(String(r.content ?? ''))).find(Boolean)?.slice(0, 80)
      || 'Antigravity chat';
    const preview = [...records]
      .reverse()
      .find(r => r?.type === 'PLANNER_RESPONSE' && typeof r.content === 'string' && r.content.trim())
      ?.content?.replace(/```[\s\S]*?(?:```|$)/g, '').trim().slice(-1200) ?? '';
    results.push({
      summary: {
        provider: 'antigravity',
        id: session.id,
        title: title.slice(0, 80),
        cwd: extractWorkspaceCwd(records),
        updatedAt: session.mtime,
      },
      running: live,
      status,
      preview,
    });
  }
  return results;
}
