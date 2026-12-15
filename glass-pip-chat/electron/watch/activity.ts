import { updateActivityTimeline, type ActivityEntry } from './activityTimeline.js';
import type { AgentEvent, AgentUsage } from '../agent/types.js';
import { browserActivity } from '../agent/browserActivity.js';
import { foldPlan, isPlanTool, type AgentPlan, type PlanToolCall } from '../agent/agentPlan.js';
import type { DeviceAttachment, DeviceMedia } from './media.js';

export interface WatchActivity { id: string; name: string; status: 'running' | 'done' | 'error' | 'interrupted'; detail: string; kind?: 'browser' | 'other'; context?: string; attachments?: DeviceAttachment[]; startedAt?: number; endedAt?: number }
export interface ActivityState { steps: WatchActivity[]; timeline?: ActivityEntry[]; plan?: AgentPlan; durationMs?: number; usage?: AgentUsage }

/** Plan tool calls seen so far, kept off the turn object so they never ride along in payloads. */
const planCalls = new WeakMap<ActivityState, Array<PlanToolCall & { id: string }>>();

/** The agent's own todo list (TodoWrite, TaskCreate/Update, Codex plan), folded the way the desktop PlanCard does. */
function recordPlan(state: ActivityState, event: AgentEvent): void {
  const calls = planCalls.get(state) ?? [];
  if (event.kind === 'tool_start' && isPlanTool(event.name)) { const known = calls.findIndex(c => c.id === event.id); if (known >= 0) calls.splice(known, 1); calls.push({ id: event.id, name: event.name, parameters: event.input ?? {}, status: 'executing' }); planCalls.set(state, calls); }
  else if (event.kind === 'tool_update') { const call = calls.find(c => c.id === event.id); if (!call) return; call.parameters = event.input; }
  else if (event.kind === 'tool_end') { const call = calls.find(c => c.id === event.id); if (!call) return; call.status = event.isError ? 'error' : 'success'; call.result = event.output; }
  else return;
  if (calls.length) state.plan = foldPlan(calls) ?? undefined;
}

/** Live phone/watch status uses the same classification as the activity details. */
export function liveActivity(steps: WatchActivity[]): string {
  const step = [...steps].reverse().find(item => item.status === 'running') ?? steps.at(-1);
  if (!step || step.status === 'done' || step.status === 'interrupted') return 'Thinking…';
  if (step.kind === 'browser') {
    const label = step.status === 'error' ? 'Browser action failed' : 'Using browser';
    return step.context ? `${label} · ${step.context}` : label;
  }
  if (/cua_repl/i.test(step.name)) return step.status === 'error' ? 'Computer action failed' : 'Using computer';
  return step.status === 'error' ? 'Tool failed' : `Using ${step.name.slice(0, 70)}`;
}

export function describeActivityInput(input: Record<string, unknown>): string {
  // Bound network payloads on the watch; don't copy image/base64 tool results.
  const target = input.command ?? input.cmd ?? input.file_path ?? input.path ?? input.query;
  return (typeof target === 'string' ? target : JSON.stringify(input)).slice(0, 1600);
}

export function recordActivity(state: ActivityState, event: AgentEvent, media?: DeviceMedia): void {
  state.timeline = updateActivityTimeline(state.timeline, event);
  recordPlan(state, event);
  if (event.kind === 'tool_start') {
    const step: WatchActivity = { id: event.id, name: event.name.slice(0, 100), status: 'running', startedAt: Date.now(), detail: describeActivityInput(event.input ?? {}), ...(browserActivity(event.name, event.input) ?? (/cua_repl/i.test(event.name) ? { kind: 'other' as const } : {})) };
    const index = state.steps.findIndex(s => s.id === event.id);
    if (index >= 0) state.steps[index] = step; else state.steps.push(step);
    state.steps = state.steps.slice(-128);
  } else if (event.kind === 'tool_update') {
    const step = state.steps.find(s => s.id === event.id);
    if (step) { step.detail = describeActivityInput(event.input); const browser = browserActivity(step.name, event.input); if (browser) { step.kind = browser.kind; if (browser.context !== 'Browser interaction' || !step.context) step.context = browser.context; } }
  } else if (event.kind === 'tool_end') {
    const step = state.steps.find(s => s.id === event.id);
    if (step) {
      step.status = event.isError ? 'error' : 'done';
      step.endedAt = Date.now();
      if (event.images?.length && media) step.attachments = media.dataUrls(event.images, step.kind === 'browser' ? 'Browser screenshot' : 'Tool image');
      if (event.output) step.detail = `${step.detail}\n\n${event.output.slice(0, 1600)}`.trim();
    }
  } else if (event.kind === 'done') {
    state.usage = { ...event.usage, ...(event.costUsd !== undefined ? { costUsd: event.costUsd } : {}) };
    settleActivity(state);
  }
}

export function settleActivity(state: ActivityState): void {
  // A missing tool_end is not evidence that a tool succeeded.
  for (const step of state.steps) if (step.status === 'running') { step.status = 'interrupted'; step.endedAt = Date.now(); }
}
