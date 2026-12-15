import { describe, expect, it } from 'vitest';
import { foldPlan, isPlanTool } from './agentPlan';
import type { ToolExecution } from '@/types/chat';

let n = 0;
const tool = (name: string, parameters: Record<string, unknown>, result?: unknown, status: ToolExecution['status'] = 'success'): ToolExecution =>
  ({ id: `t${++n}`, name, parameters, result, status, startTime: n });

describe('foldPlan', () => {
  it('returns null without plan tools', () => {
    expect(foldPlan([tool('Bash', { command: 'ls' })])).toBeNull();
  });

  it('reads Claude TodoWrite snapshots, showing the active form', () => {
    const plan = foldPlan([tool('TodoWrite', { todos: [
      { content: 'Read code', activeForm: 'Reading code', status: 'completed' },
      { content: 'Fix bug', activeForm: 'Fixing bug', status: 'in_progress' },
      { content: 'Test', status: 'pending' },
    ] })]);
    expect(plan?.steps.map(s => [s.text, s.state])).toEqual([['Read code', 'done'], ['Fixing bug', 'active'], ['Test', 'pending']]);
  });

  it('folds Claude TaskCreate/TaskUpdate by the ids Claude reports', () => {
    const plan = foldPlan([
      tool('TaskCreate', { subject: 'Probe CLI', description: 'x' }, 'Task #16 created successfully: Probe CLI'),
      tool('TaskCreate', { subject: 'Build runner' }, 'Task #17 created successfully: Build runner'),
      tool('TaskUpdate', { taskId: '16', status: 'completed' }),
      tool('TaskUpdate', { taskId: '17', status: 'in_progress' }),
      tool('TaskUpdate', { taskId: '3', status: 'completed' }),
    ]);
    expect(plan?.steps.map(s => [s.id, s.text, s.state])).toEqual([['16', 'Probe CLI', 'done'], ['17', 'Build runner', 'active']]);
  });

  it('drops deleted tasks and ignores failed creates', () => {
    const plan = foldPlan([
      tool('TaskCreate', { subject: 'Keep' }, 'Task #1 created'),
      tool('TaskCreate', { subject: 'Drop' }, 'Task #2 created'),
      tool('TaskCreate', { subject: 'Broken' }, undefined, 'error'),
      tool('TaskUpdate', { taskId: '2', status: 'deleted' }),
    ]);
    expect(plan?.steps.map(s => s.text)).toEqual(['Keep']);
  });

  it('reads Codex turn plans and todo lists', () => {
    expect(foldPlan([tool('todo_list', { plan: [{ step: 'A', status: 'completed' }, { step: 'B', status: 'in_progress' }], explanation: 'Why' })]))
      .toEqual({ steps: [{ id: '0', text: 'A', state: 'done' }, { id: '1', text: 'B', state: 'active' }], focus: undefined, note: 'Why' });
    expect(foldPlan([tool('todo_list', { items: [{ text: 'A', completed: true }, { text: 'B' }, { text: 'C' }] })])?.steps.map(s => s.state))
      .toEqual(['done', 'active', 'pending']);
  });

  it('decodes Antigravity update_steps and update_focus string arguments', () => {
    const plan = foldPlan([
      tool('update_steps', { steps: JSON.stringify([{ status: 'done', title: 'Build client' }, { status: 'in_progress', title: 'Build runner' }, { status: 'pending', title: 'Tests' }]) }),
      tool('update_focus', { focus: '"Implementing the runner"' }),
    ]);
    expect(plan?.focus).toBe('Implementing the runner');
    expect(plan?.steps.map(s => [s.text, s.state])).toEqual([['Build client', 'done'], ['Build runner', 'active'], ['Tests', 'pending']]);
  });

  it('a later snapshot replaces the earlier one', () => {
    const plan = foldPlan([
      tool('update_steps', { steps: [{ status: 'in_progress', title: 'One' }] }),
      tool('update_steps', { steps: [{ status: 'done', title: 'One' }, { status: 'pending', title: 'Two' }] }),
    ]);
    expect(plan?.steps.map(s => s.state)).toEqual(['done', 'pending']);
  });

  it('classifies plan tools', () => {
    expect(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'todo_list', 'update_plan', 'update_steps', 'update_focus'].every(isPlanTool)).toBe(true);
    expect(isPlanTool('TaskList')).toBe(false);
  });
});
