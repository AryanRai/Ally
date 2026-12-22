import { beforeEach, expect, it, vi } from 'vitest';
const tools = vi.hoisted(() => new Map<string, any>());
vi.mock('../chatsMcp/index.js', () => ({ registerDeviceTool: (tool: any) => tools.set(tool.name, tool) }));
import type { RobotFeed } from './feed';
import { registerRobotTools } from './tools';

const run = (id: string, extra: Partial<RobotFeed> = {}): RobotFeed => ({ id, robot: 'G1', source: 'live', title: `Run ${id}`, duration: 70, hasReasoning: false, prompts: false, poses: [], ended: true,
  events: [{ t: 1, by: 'ai', kind: 'decision', text: 'Find the bed' }, { t: 65, by: 'robot', kind: 'walk', text: 'Walking 3 m' }], ...extra });
const show = vi.fn();
let all: RobotFeed[];
beforeEach(() => {
  all = [run('old', { ok: false }), run('now', { live: true, ended: false, machine: 'vm-1' })];
  show.mockClear();
  registerRobotTools({ list: async () => all, read: async id => all.find(r => r.id === id)!, show });
});
const call = async (name: string, args = {}, ctx = {}) => (await tools.get(name).handler(args, ctx)).structuredContent;

it('says which runs are live and how the others ended', async () => {
  expect((await call('robot_runs')).runs).toMatchObject([{ id: 'old', state: 'failed' }, { id: 'now', state: 'live now', machine: 'vm-1' }]);
});
it('describes the live run when none is named, without calling a choice its reasoning', async () => {
  expect(await call('robot_details')).toMatchObject({ id: 'now', aiNow: 'Find the bed', steps: ['0:01 AI choice: Find the bed', '1:05 Robot: Walking 3 m'] });
  await expect(call('robot_details', { id: 'gone' })).rejects.toThrow('No such robot run');
});
it('opens a run on screen, and keeps runs away from connectors outside this PC', async () => {
  await call('robot_show', { id: 'old' });
  expect(show).toHaveBeenCalledWith('old');
  for (const name of ['robot_runs', 'robot_details', 'robot_show']) await expect(call(name, {}, { external: true })).rejects.toThrow('only be read on this PC');
});
