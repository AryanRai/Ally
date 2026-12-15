import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { setImmediate as yieldToIO } from 'node:timers/promises';
import { thumbnails } from './thumbs.js';
import type { AgentHistoryMessage, AgentToolExecution, AgentUsage } from './types.js';

/** Shared reconstruction of a visible user/assistant transcript from native logs. */
export class HistoryBuilder {
  messages: AgentHistoryMessage[] = [];
  private current: AgentHistoryMessage | null = null;
  private tools = new Map<string, AgentToolExecution>();
  private usageByMessage = new Map<string, AgentUsage>();
  private turnStartedAt?: number;

  user(text: string, ts: number, images?: string[]) {
    this.flush();
    this.turnStartedAt = ts;
    const thumbs = thumbnails(images);
    this.messages.push({ role: 'user', content: text, timestamp: ts, ...(thumbs ? { images: thumbs } : {}) });
  }

  thinking(text: string, ts: number) {
    const segs = this.assistant(ts).segments!;
    const last = segs[segs.length - 1];
    if (last?.type === 'thinking') last.content += '\n\n' + text;
    else segs.push({ type: 'thinking', content: text });
  }

  private assistant(ts: number) {
    if (!this.current) this.current = { role: 'assistant', content: '', timestamp: ts, segments: [] };
    return this.current;
  }

  usage(key: string, usage: AgentUsage, ts: number) {
    this.usageByMessage.set(key, usage);
    const combined: AgentUsage = {};
    for (const item of this.usageByMessage.values()) {
      for (const field of ['inputTokens', 'outputTokens', 'cachedTokens', 'costUsd'] as const) {
        if (item[field] != null) combined[field] = (combined[field] ?? 0) + item[field]!;
      }
    }
    if (this.turnStartedAt != null) combined.durationMs = Math.max(0, ts - this.turnStartedAt);
    this.assistant(ts).usage = combined;
  }

  text(text: string, ts: number, metadata: { itemId?: string; phase?: 'commentary' | 'final_answer' } = {}) {
    const a = this.assistant(ts);
    const segs = a.segments!;
    const last = segs[segs.length - 1];
    if (last?.type === 'text' && last.itemId === metadata.itemId && last.phase === metadata.phase) last.content += '\n\n' + text;
    else segs.push({ type: 'text', content: text, ...metadata });
    a.content += (a.content ? '\n\n' : '') + text;
  }

  toolStart(id: string, name: string, input: any, ts: number) {
    const exec: AgentToolExecution = { id, name, parameters: input, status: 'executing', startTime: ts };
    this.tools.set(id, exec);
    this.assistant(ts).segments!.push({ type: 'tool', toolExecution: exec });
  }

  toolEnd(id: string, output: string, isError: boolean, ts: number, images?: string[]) {
    const exec = this.tools.get(id);
    if (!exec) return;
    const thumbs = thumbnails(images);
    if (thumbs) exec.images = thumbs;
    exec.status = isError ? 'error' : 'success';
    exec.endTime = ts;
    if (isError) exec.error = output.slice(0, 2000);
    else exec.result = output.slice(0, 4000);
  }

  flush() {
    if (this.current) {
      if (!this.current.segments!.some(s => s.type !== 'text' || s.itemId || s.phase)) delete this.current.segments;
      if (this.current.content || this.current.segments) this.messages.push(this.current);
    }
    this.current = null;
    this.usageByMessage.clear();
    this.tools.clear();
    this.turnStartedAt = undefined;
  }
}

export function fileRevision(files: string[]): string {
  return files.map(file => {
    try { const stat = fs.statSync(file); return `${file}:${stat.size}:${stat.mtimeMs}`; }
    catch { return `${file}:missing`; }
  }).join('|');
}

export function parseTimestamp(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

export function readJsonlSync(file: string): any[] {
  const out: any[] = [];
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* partial line */ }
  }
  return out;
}

/** Async JSONL reader that yields every 1024 lines so large transcripts don't block the event loop. */
export async function readJsonlAsync(file: string): Promise<any[]> {
  const out: any[] = [];
  let text: string;
  try { text = await fsp.readFile(file, 'utf8'); } catch { return out; }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* partial line */ }
    if ((i & 1023) === 1023) await yieldToIO();
  }
  return out;
}
