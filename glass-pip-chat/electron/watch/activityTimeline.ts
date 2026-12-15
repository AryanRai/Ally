import type { AgentEvent, AgentHistoryMessage } from '../agent/types.js';
import { deviceReply } from './presentation.js';

/**
 * A reply in the order it happened, as the desktop chat shows it: reply text, thinking, commentary
 * updates and tool calls. Devices render it interleaved, like the PC. Commentary keeps type 'update'
 * so older device builds still show it; they ignore the newer 'text' and 'thinking' rows.
 */
export type ActivityEntry =
  | { id: string; type: 'update'; text: string }
  | { id: string; type: 'text'; text: string }
  | { id: string; type: 'thinking'; text: string }
  | { id: string; type: 'tool'; stepId: string };

const MAX_ROWS = 320;
const LIMIT = { update: 3200, text: 12000, thinking: 4000 } as const;

/** Streamed deltas extend the row they belong to (same item, or the last row of that kind). */
function appendText(rows: ActivityEntry[], type: 'update' | 'text' | 'thinking', text: string, itemId?: string): ActivityEntry[] {
  const last = rows.at(-1);
  const prefix = type === 'update' ? 'commentary' : type;
  const id = itemId ? `${prefix}:${itemId}` : last?.type === type ? last.id : `${prefix}:unkeyed:${rows.length}`;
  const existing = rows.find(row => row.id === id);
  if (existing && existing.type === type) return rows.map(row => row === existing ? { ...existing, text: (existing.text + text).slice(0, LIMIT[type]) } : row);
  return [...rows, { id, type, text: text.slice(0, LIMIT[type]) } as ActivityEntry].slice(-MAX_ROWS);
}

export function updateActivityTimeline(rows: ActivityEntry[] = [], event: AgentEvent): ActivityEntry[] {
  if (event.kind === 'text' && event.text) return appendText(rows, event.phase === 'commentary' ? 'update' : 'text', event.text, event.itemId);
  if (event.kind === 'thinking' && event.text) return appendText(rows, 'thinking', event.text);
  if (event.kind === 'tool_start' && !rows.some(row => row.type === 'tool' && row.stepId === event.id)) {
    return [...rows, { id: `tool:${event.id}`, type: 'tool', stepId: event.id } as const].slice(-MAX_ROWS);
  }
  return rows;
}
export const presentActivityTimeline = (rows: ActivityEntry[] = []) => rows.flatMap((row): ActivityEntry[] => {
  if (row.type === 'update' || row.type === 'text') { const text = deviceReply(row.text, true).text; return text.trim() ? [{ ...row, text }] : []; }
  if (row.type === 'thinking') return row.text.trim() ? [row] : [];
  return [row];
});
export function historyActivityTimeline(message: AgentHistoryMessage): ActivityEntry[] {
  if (message.role !== 'assistant') return [];
  return (message.segments ?? []).flatMap((segment, index): ActivityEntry[] => {
    if (segment.type === 'text' && segment.content?.trim()) {
      const text = deviceReply(segment.content).text;
      if (!text.trim()) return [];
      return [segment.phase === 'commentary' ? { id: `update:${segment.itemId ?? index}`, type: 'update', text: text.slice(0, LIMIT.update) } : { id: `text:${segment.itemId ?? index}`, type: 'text', text: text.slice(0, LIMIT.text) }];
    }
    if (segment.type === 'thinking' && segment.content?.trim()) return [{ id: `thinking:${index}`, type: 'thinking', text: segment.content.trim().slice(0, LIMIT.thinking) }];
    if (segment.type === 'tool' && segment.toolExecution) return [{ id: `tool:${segment.toolExecution.id}`, type: 'tool', stepId: segment.toolExecution.id }];
    return [];
  }).slice(-MAX_ROWS);
}
