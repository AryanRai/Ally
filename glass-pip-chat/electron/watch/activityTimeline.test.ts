import { describe, it, expect } from 'vitest';
import { historyActivityTimeline, presentActivityTimeline, updateActivityTimeline } from './activityTimeline';
import { watchHistory } from './conversations';
import { recordActivity, type ActivityState } from './activity';

describe('public activity timeline', () => {
  it('keeps text, thinking, updates and tools in the order they streamed', () => {
    const state: ActivityState = { steps: [] };
    recordActivity(state, { kind: 'text', phase: 'commentary', itemId: 'a', text: 'Checking ' });
    recordActivity(state, { kind: 'text', phase: 'commentary', itemId: 'a', text: 'files' });
    recordActivity(state, { kind: 'tool_start', id: 'read', name: 'Read' });
    recordActivity(state, { kind: 'text', phase: 'commentary', itemId: 'b', text: 'Testing now' });
    recordActivity(state, { kind: 'tool_start', id: 'test', name: 'shell' });
    recordActivity(state, { kind: 'tool_end', id: 'read' });
    recordActivity(state, { kind: 'thinking', text: 'private' });
    recordActivity(state, { kind: 'text', phase: 'final_answer', text: 'Done' });
    expect(state.timeline?.map(row => row.type === 'tool' ? row.stepId : `${row.type}:${row.text}`)).toEqual(['update:Checking files', 'read', 'update:Testing now', 'test', 'thinking:private', 'text:Done']);
    expect(state.steps).toHaveLength(2);
    expect(state.steps[0].endedAt).toBeGreaterThanOrEqual(state.steps[0].startedAt!);
  });
  it('restores the same public order from native history and retains timing', () => {
    const message = { role: 'assistant' as const, content: 'Done', timestamp: 5000, usage: { durationMs: 4000 }, segments: [
      { type: 'text' as const, phase: 'commentary' as const, content: 'Checking' },
      { type: 'thinking' as const, content: 'private' },
      { type: 'tool' as const, toolExecution: { id: 'r', name: 'Read', parameters: {}, status: 'success' as const, startTime: 1000, endTime: 2000 } },
      { type: 'text' as const, phase: 'commentary' as const, content: 'Verified' },
      { type: 'text' as const, phase: 'final_answer' as const, content: 'Done' },
    ] };
    expect(historyActivityTimeline(message).map(row => row.type)).toEqual(['update', 'thinking', 'tool', 'update', 'text']);
    const [projected] = watchHistory([message]);
    expect(projected.text).toBe('Done');
    expect(projected.durationMs).toBe(4000);
    expect(projected.steps?.[0]).toMatchObject({ startedAt: 1000, endedAt: 2000 });
  });
  it('does not duplicate tool entries during retries or expose unknown events', () => {
    const first = updateActivityTimeline([], { kind: 'tool_start', id: 'a', name: 'Read' });
    expect(updateActivityTimeline(first, { kind: 'tool_start', id: 'a', name: 'Read' })).toEqual(first);
    expect(updateActivityTimeline(first, { kind: 'stderr', text: 'internal' })).toEqual(first);
  });
  it('interleaves a Claude reply (no phases): text, tools, thinking, text — not one wall of text', () => {
    const tool = (id: string) => ({ type: 'tool' as const, toolExecution: { id, name: 'Bash', parameters: { command: id }, status: 'success' as const, startTime: 1 } });
    const message = { role: 'assistant' as const, content: 'Looking.\n\nFound it.\n\nFixed.', timestamp: 1, segments: [
      { type: 'text' as const, content: 'Looking.' }, tool('a'), tool('b'),
      { type: 'thinking' as const, content: 'Which file?' }, { type: 'text' as const, content: 'Found it.' }, tool('c'),
      { type: 'text' as const, content: 'Fixed.' },
    ] };
    const [projected] = watchHistory([message]);
    expect(projected.timeline?.map(row => row.type === 'tool' ? row.stepId : row.text)).toEqual(['Looking.', 'a', 'b', 'Which file?', 'Found it.', 'c', 'Fixed.']);
    expect(projected.timeline?.map(row => row.type)).toEqual(['text', 'tool', 'tool', 'thinking', 'text', 'tool', 'text']);
  });
  it('splits streamed text around tool calls and keeps unkeyed deltas together', () => {
    const state: ActivityState = { steps: [] };
    recordActivity(state, { kind: 'text', text: 'Let me ' });
    recordActivity(state, { kind: 'text', text: 'check.' });
    recordActivity(state, { kind: 'tool_start', id: 't', name: 'Read' });
    recordActivity(state, { kind: 'text', text: 'Done.' });
    expect(presentActivityTimeline(state.timeline).map(row => row.type === 'tool' ? row.stepId : row.text)).toEqual(['Let me check.', 't', 'Done.']);
  });
  it('sends the agent todo list the desktop PlanCard shows, live and from history', () => {
    const state: ActivityState = { steps: [] };
    const todos = [{ content: 'Read code', activeForm: 'Reading code', status: 'completed' }, { content: 'Fix bug', activeForm: 'Fixing bug', status: 'in_progress' }, { content: 'Test', activeForm: 'Testing', status: 'pending' }];
    recordActivity(state, { kind: 'tool_start', id: 'p', name: 'TodoWrite', input: { todos } });
    recordActivity(state, { kind: 'tool_end', id: 'p' });
    expect(state.plan?.steps).toEqual([{ id: '0', text: 'Read code', state: 'done' }, { id: '1', text: 'Fixing bug', state: 'active' }, { id: '2', text: 'Test', state: 'pending' }]);
    expect(Object.keys(state)).not.toContain('planCalls');
    const [projected] = watchHistory([{ role: 'assistant' as const, content: 'ok', timestamp: 1, segments: [{ type: 'tool' as const, toolExecution: { id: 'p', name: 'TodoWrite', parameters: { todos }, status: 'success' as const, startTime: 1 } }] }]);
    expect(projected.plan?.steps.map(s => s.state)).toEqual(['done', 'active', 'pending']);
    expect(watchHistory([{ role: 'assistant' as const, content: 'ok', timestamp: 1 }])[0]).not.toHaveProperty('plan');
  });
});
