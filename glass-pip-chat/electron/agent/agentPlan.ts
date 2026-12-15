// One checklist from every agent's own plan tool, folded in call order:
// Codex todo_list / turn plan, Claude TodoWrite (snapshot) and TaskCreate/TaskUpdate (incremental),
// Antigravity update_steps (snapshot) and update_focus.
/** The parts of a tool call a plan reads (renderer ToolExecution and AgentToolExecution both fit). */
export interface PlanToolCall { name?: string; parameters?: Record<string, unknown>; status?: string; result?: any }
type ToolExecution = PlanToolCall;

export type PlanState = 'done' | 'active' | 'pending';
export interface PlanStep { id: string; text: string; state: PlanState }
export interface AgentPlan { steps: PlanStep[]; focus?: string; note?: string }

const SNAPSHOT = new Set(['todowrite', 'todo_list', 'update_plan', 'update_steps']);
const INCREMENTAL = new Set(['taskcreate', 'taskupdate']);
const FOCUS = 'update_focus';

/** Plan bookkeeping, not work: kept out of step counts and folded into the plan card. */
export function isPlanTool(name: string | undefined): boolean {
  const lower = (name ?? '').toLowerCase();
  return SNAPSHOT.has(lower) || INCREMENTAL.has(lower) || lower === FOCUS;
}

/** Antigravity hands arguments as JSON-encoded strings, sometimes twice over. */
function decoded(value: unknown): unknown {
  for (let i = 0; i < 3 && typeof value === 'string'; i++) {
    const text = value.trim();
    if (!/^["[{]/.test(text)) break;
    try { value = JSON.parse(text); } catch { break; }
  }
  return value;
}

const stateOf = (status: unknown): PlanState => {
  const s = String(decoded(status) ?? '').toLowerCase();
  if (['completed', 'complete', 'done', 'finished', 'success'].includes(s)) return 'done';
  if (['in_progress', 'inprogress', 'in-progress', 'active', 'running', 'started'].includes(s)) return 'active';
  return 'pending';
};

const textOf = (value: unknown) => { const v = decoded(value); return typeof v === 'string' ? v.trim() : ''; };

/** A whole list from one snapshot tool, or null when the tool carries none. */
export function snapshotSteps(tool: Pick<PlanToolCall, 'name' | 'parameters'>): PlanStep[] | null {
  const p = tool.parameters ?? {};
  const todos = decoded(p.todos);
  if (Array.isArray(todos)) {
    return todos.map((t: any, i) => {
      const state = stateOf(t?.status);
      return { id: String(t?.id ?? i), text: (state === 'active' ? textOf(t?.activeForm) : '') || textOf(t?.content), state };
    });
  }
  const items = decoded(p.items);
  if (Array.isArray(items)) {
    const firstOpen = items.findIndex((t: any) => !t?.completed);
    return items.map((t: any, i) => ({ id: String(i), text: textOf(t?.text), state: t?.completed ? 'done' : i === firstOpen ? 'active' : 'pending' }));
  }
  const plan = decoded(p.plan);
  if (Array.isArray(plan)) return plan.map((t: any, i) => ({ id: String(i), text: textOf(t?.step ?? t?.content ?? t?.title), state: stateOf(t?.status) }));
  const steps = decoded(p.steps);
  if (Array.isArray(steps)) return steps.map((t: any, i) => ({ id: String(t?.id ?? i), text: textOf(t?.title ?? t?.step ?? t?.content ?? t?.text), state: stateOf(t?.status) }));
  return null;
}

/** Claude reports the new id in the result ("Task #16 created successfully: …"). */
function createdId(tool: ToolExecution): string | undefined {
  const r = tool.result;
  const fromObject = r && typeof r === 'object' ? (r.task?.id ?? r.taskId) : undefined;
  if (fromObject != null) return String(fromObject);
  const text = typeof r === 'string' ? r : Array.isArray(r) ? r.map((b: any) => b?.text ?? '').join(' ') : '';
  return text.match(/task\s*#?\s*(\d+)/i)?.[1];
}

/** The latest plan these tool calls describe, or null when none of them plans. */
export function foldPlan(tools: ToolExecution[]): AgentPlan | null {
  let steps: PlanStep[] | null = null;
  let focus: string | undefined, note: string | undefined;
  let seen = false;
  for (const tool of tools) {
    const lower = (tool.name ?? '').toLowerCase();
    if (!isPlanTool(lower)) continue;
    const p = tool.parameters ?? {};
    if (lower === FOCUS) { focus = textOf(p.focus) || focus; seen = true; continue; }
    if (SNAPSHOT.has(lower)) {
      const next = snapshotSteps(tool);
      if (next) { steps = next.filter(s => s.text); seen = true; }
      if (lower === 'update_plan' || lower === 'todo_list') note = textOf(p.explanation) || note;
      continue;
    }
    if (tool.status === 'error') continue;
    steps ??= [];
    if (lower === 'taskcreate') {
      const text = textOf(p.subject) || textOf(p.content) || textOf(p.description);
      if (!text) continue;
      steps.push({ id: createdId(tool) ?? `new-${steps.length + 1}`, text, state: 'pending' });
      seen = true;
      continue;
    }
    // TaskUpdate: only tasks this reply created are known; earlier ones are left out rather than shown as bare ids.
    const id = String(decoded(p.taskId) ?? '');
    const index = steps.findIndex(s => s.id === id);
    if (index < 0) continue;
    const status = String(decoded(p.status) ?? '').toLowerCase();
    if (status === 'deleted') { steps.splice(index, 1); continue; }
    const subject = textOf(p.subject);
    steps[index] = { ...steps[index], ...(subject ? { text: subject } : {}), ...(p.status ? { state: stateOf(p.status) } : {}) };
    seen = true;
  }
  if (!seen || !steps?.length) return seen && focus ? { steps: [], focus, note } : null;
  return { steps, focus, note };
}
