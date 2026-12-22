import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useRobotWatch } from '@/hooks/useRobotWatch';
import RobotPicker from './RobotPicker';
import RobotStrip from './RobotStrip';
import RobotView from './RobotView';

const original = window.pip;
const feed = {
  id: 'stove', robot: 'G1', title: 'Find the stove', source: 'replay', duration: 10, hasReasoning: false, ok: true, poses: [],
  events: [
    { t: 3, by: 'ai', kind: 'decision', text: 'Find the stove and go to it', thinkS: 2 },
    { t: 5, by: 'robot', kind: 'walk', text: 'Walking 3 m', target: [3, 0] },
    { t: 9, by: 'test', kind: 'result', text: 'Test result: passed.', ok: true },
  ],
};
function Harness() {
  const watch = useRobotWatch();
  return <><RobotPicker watch={watch} /><RobotStrip watch={watch} /><RobotView watch={watch} onClose={() => {}} /></>;
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const strip = () => screen.getByRole('region', { name: 'Robot' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.pip = { robotWatch: { list: async () => ({ folder: 'D:/x', feeds: [feed] }), open: vi.fn(async () => feed), video: async () => null, chooseFolder: vi.fn() } } as any;
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); window.pip = original; });

async function start() {
  render(<Harness />);
  expect(screen.queryByRole('region', { name: 'Robot' })).toBeNull();
  fireEvent.click(screen.getByText('Watch robot'));
  await flush();
  fireEvent.click(screen.getByText('Find the stove'));
  await flush();
}

it('plays the steps in order, pauses, and changes speed', async () => {
  await start();
  await wait(1500);
  expect(strip()).toHaveTextContent('Deciding what to do next…');
  expect(strip()).not.toHaveTextContent('Walking 3 m');
  await wait(4000);
  expect(strip()).toHaveTextContent('Walking 3 m');
  expect(strip()).toHaveTextContent('Find the stove and go to it');
  fireEvent.click(screen.getByLabelText('Pause robot replay'));
  await wait(20_000);
  expect(strip()).not.toHaveTextContent('Test result');
  fireEvent.click(screen.getByLabelText('Play robot replay'));
  fireEvent.click(strip().querySelector('[aria-label^="Replay speed"]')!);
  await wait(2200);
  expect(strip()).toHaveTextContent('Test result: passed.');
});

it('says when the recording has no reasoning, and closes', async () => {
  await start();
  expect(screen.getByText(/not its reasoning/)).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Stop watching the robot'));
  expect(screen.queryByRole('region', { name: 'Robot' })).toBeNull();
});

it('shows a load problem instead of failing silently', async () => {
  window.pip!.robotWatch!.open = vi.fn(async () => { throw Error("Error invoking remote method 'robotWatch:open': Error: That recording is no longer in the folder."); });
  await start();
  expect(screen.getByRole('alert')).toHaveTextContent('That recording is no longer in the folder.');
  expect(screen.queryByRole('region', { name: 'Robot' })).toBeNull();
});

it('jumps with the slider, and the slider has a name', async () => {
  await start();
  const slider = screen.getByRole('slider', { name: 'Replay position' });
  fireEvent.click(screen.getByLabelText('Pause'));
  fireEvent.change(slider, { target: { value: '9.5' } });
  expect(strip()).toHaveTextContent('Test result: passed.');
});

it('spins on the run while it loads and while it plays', async () => {
  let finish = (_: unknown) => {};
  window.pip!.robotWatch!.open = vi.fn(() => new Promise(resolve => { finish = resolve; })) as any;
  await start();
  expect(screen.getByRole('status', { name: 'Loading' }).closest('button')).toHaveTextContent('Find the stove');
  await act(async () => finish(feed));
  expect(screen.getByRole('status', { name: 'Running' }).closest('button')).toHaveTextContent('Watch robot');
  fireEvent.click(screen.getByLabelText('Pause'));
  expect(screen.queryByRole('status', { name: 'Running' })).toBeNull();
});
