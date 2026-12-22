import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChats } from '@/hooks/useChats';
import { useRobotChats } from '@/hooks/useRobotChats';
import { useRobotWatch } from '@/hooks/useRobotWatch';
import { ChatManager } from '@/utils/chatManager';
import RobotLive from './RobotLive';
import RobotPicker from './RobotPicker';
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
/** The same wiring as the app: a robot chat shows the run, any other chat offers the picker. */
function Harness() {
  const watch = useRobotWatch();
  const chats = useChats();
  const robot = useRobotChats(chats, watch, chats.select);
  return <>
    <h1>{chats.activeChat?.title}</h1>
    <button onClick={robot.leave}>Leave</button>
    {chats.chats.map(c => <button key={c.id} onClick={() => chats.select(c.id)}>Chat: {c.title}</button>)}
    <RobotLive runs={robot.waiting} onOpen={robot.watch} onDismiss={robot.hide} />
    {chats.activeChat?.robot ? <RobotView watch={watch} ready={robot.ready} onPicked={robot.show} /> : <RobotPicker watch={watch} onStarted={robot.show} />}
  </>;
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const run = () => screen.getByRole('region', { name: 'Robot' });
const view = run;
const title = () => screen.getByRole('heading', { level: 1 }).textContent;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  (ChatManager as any).instance = undefined;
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

it('opens the run as its own chat and plays the steps in order', async () => {
  await start();
  expect(title()).toBe('Find the stove');
  await wait(1500);
  expect(run()).toHaveTextContent('Deciding what to do next…');
  expect(run()).not.toHaveTextContent('Walking 3 m');
  await wait(4000);
  expect(run()).toHaveTextContent('Walking 3 m');
  expect(run()).toHaveTextContent('Find the stove and go to it');
  fireEvent.click(screen.getByLabelText('Pause'));
  await wait(20_000);
  expect(run()).not.toHaveTextContent('Test result');
  fireEvent.click(screen.getByLabelText('Play'));
  fireEvent.click(screen.getByLabelText(/^Replay speed/));
  await wait(2200);
  expect(run()).toHaveTextContent('Test result: passed.');
});

it('goes back to the last chat, pauses there, and keeps one chat per run', async () => {
  await start();
  await wait(4000);
  fireEvent.click(screen.getByText('Leave'));
  expect(title()).toBe('Welcome Chat');
  await wait(20_000);
  fireEvent.click(screen.getByText('Chat: Find the stove'));
  expect(run()).toHaveTextContent('Find the stove and go to it');
  expect(run()).not.toHaveTextContent('Test result');
  fireEvent.click(screen.getByText('Leave'));
  fireEvent.click(screen.getByText('Watch robot'));
  await flush();
  fireEvent.click(screen.getByText('Find the stove'));
  await flush();
  expect(screen.getAllByText('Chat: Find the stove')).toHaveLength(1);
});

it('shows the finished run when Ally starts in a robot chat', async () => {
  await start();
  cleanup();
  (ChatManager as any).instance = undefined;
  render(<Harness />);
  expect(title()).toBe('Find the stove');
  await flush();
  expect(run()).toHaveTextContent('Test result: passed.');
  expect(screen.getByLabelText('Play')).toBeInTheDocument();
});

it('says when the recording has no reasoning', async () => {
  await start();
  expect(screen.getByText(/not its reasoning/)).toBeInTheDocument();
});

it('shows a load problem instead of failing silently, and makes no chat', async () => {
  window.pip!.robotWatch!.open = vi.fn(async () => { throw Error("Error invoking remote method 'robotWatch:open': Error: That recording is no longer in the folder."); });
  await start();
  expect(screen.getByRole('alert')).toHaveTextContent('That recording is no longer in the folder.');
  expect(title()).toBe('Welcome Chat');
});

it('jumps with the slider, and the slider has a name', async () => {
  await start();
  const slider = screen.getByRole('slider', { name: 'Replay position' });
  fireEvent.click(screen.getByLabelText('Pause'));
  fireEvent.change(slider, { target: { value: '9.5' } });
  expect(run()).toHaveTextContent('Test result: passed.');
});

it('spins on the run while it loads and while it plays', async () => {
  let finish = (_: unknown) => {};
  window.pip!.robotWatch!.open = vi.fn(() => new Promise(resolve => { finish = resolve; })) as any;
  await start();
  expect(screen.getByRole('status', { name: 'Loading' }).closest('button')).toHaveTextContent('Find the stove');
  await act(async () => finish(feed));
  expect(screen.getByRole('status', { name: 'Running' }).closest('button')).toHaveTextContent('Other runs');
  fireEvent.click(screen.getByLabelText('Pause'));
  expect(screen.queryByRole('status', { name: 'Running' })).toBeNull();
});

describe('a live run', () => {
  const run = { ...feed, id: 'live-1', title: 'House search', source: 'live', machine: 'vm-1', prompts: false, live: true, ok: undefined, duration: 5, offset: 100, events: feed.events.slice(0, 2) };
  let more: any;
  beforeEach(() => {
    more = { events: [], poses: [], last: 0, offset: 100, live: true };
    Object.assign(window.pip!.robotWatch!, {
      live: async () => ({ runs: [run], issue: '' }), open: vi.fn(async () => run),
      more: vi.fn(async () => { const now = more; more = { ...more, events: [] }; return now; }), picture: async () => null,
    });
  });

  it('announces itself without taking over, then follows the newest step until it ends', async () => {
    render(<Harness />);
    await flush();
    expect(title()).toBe('Welcome Chat');
    expect(screen.getByRole('status', { name: 'Live robot' })).toHaveTextContent('House search');
    fireEvent.click(screen.getByText('Watch'));
    await flush();
    expect(title()).toBe('House search');
    expect(screen.queryByRole('status', { name: 'Live robot' })).toBeNull();
    expect(view()).toHaveTextContent('Walking 3 m');
    expect(view()).toHaveTextContent('Watch only');
    more = { events: [{ t: 7, by: 'ai', kind: 'thinking', text: '…' }], poses: [], last: 7, offset: 150, live: true };
    await wait(1100);
    expect(view()).toHaveTextContent('Deciding what to do next…');
    fireEvent.click(screen.getByLabelText('Pause'));
    more = { events: [{ t: 9, by: 'robot', kind: 'status', text: 'Reached it' }], poses: [], last: 9, offset: 200, live: true };
    await wait(1100);
    expect(view()).not.toHaveTextContent('Reached it');
    fireEvent.click(screen.getByText('Go to newest'));
    expect(view()).toHaveTextContent('Reached it');
    more = { events: [], poses: [], last: 10, offset: 220, live: false, end: { ok: true } };
    await wait(1100);
    expect(view()).toHaveTextContent('Finished');
    expect(view()).toHaveTextContent('0:10 / 0:10');
    expect(screen.getByLabelText('Play')).toBeInTheDocument();
    const asked = vi.mocked(window.pip!.robotWatch!.more).mock.calls.length;
    await wait(5000);
    expect(window.pip!.robotWatch!.more).toHaveBeenCalledTimes(asked);
  });

  it('can be hidden, and says when the signal is lost', async () => {
    render(<Harness />);
    await flush();
    fireEvent.click(screen.getByLabelText('Hide live robot'));
    await wait(9000);
    expect(screen.queryByRole('status', { name: 'Live robot' })).toBeNull();
    fireEvent.click(screen.getByText('Watch robot'));
    await flush();
    fireEvent.click(screen.getByText('Find the stove'));
    await flush();
    more = { events: [], poses: [], last: 0, offset: 100, live: false };
    await wait(1100);
    expect(view()).toHaveTextContent('No signal');
  });
});
