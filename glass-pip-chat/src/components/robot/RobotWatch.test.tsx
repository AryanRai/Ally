import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChats } from '@/hooks/useChats';
import { useRobotChats } from '@/hooks/useRobotChats';
import { useRobotWatch } from '@/hooks/useRobotWatch';
import { ChatManager } from '@/utils/chatManager';
import RobotLive from './RobotLive';
import ChatSidebar from '../ChatSidebar';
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
/** The same wiring as the app: runs are rows in the chat list, and a robot chat shows its run. */
function Harness() {
  const [size, setSize] = useState(0);
  const watch = useRobotWatch();
  const chats = useChats();
  const robot = useRobotChats(chats, watch, chats.select);
  return <>
    <h1>{chats.activeChat?.title}</h1>
    <button onClick={robot.leave}>Leave</button>
    <button onClick={() => setSize(1)}>Resize</button>
    <button onClick={() => robot.remove(chats.activeChat!.id)}>Delete run</button>
    <ChatSidebar chats={chats.chats} activeChat={chats.activeChat?.id ?? null} robotRuns={robot.runs} liveRobots={watch.live} onOpenRobot={robot.watch} openingRobot={watch.loading} onChatSelect={chats.select}
      onChatDelete={robot.remove} onChatCreate={vi.fn()} onChatRename={vi.fn()} isCollapsed={false} onToggleCollapse={vi.fn()} theme="dark" platform="win32" />
    <RobotLive issue={watch.openIssue} onDismissIssue={watch.dismissIssue} runs={robot.waiting} onOpen={robot.watch} onDismiss={robot.hide} />
    {chats.activeChat?.robot && <RobotView key={size} watch={watch} ready={robot.ready} compact onPicked={robot.show} />}
  </>;
}
/** A run or robot chat in the chat list */
const row = (title: string) => within(screen.getByRole('navigation', { name: 'Chats' })).getAllByText(title).map(text => text.closest('button')!);
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const run = () => screen.getByRole('region', { name: 'Robot' });
const view = run;
const title = () => screen.getByRole('heading', { level: 1 }).textContent;

let shown: (id: string) => void;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  (ChatManager as any).instance = undefined;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.pip = { robotWatch: { list: async () => ({ folder: 'D:/x', feeds: [feed] }), open: vi.fn(async () => feed), video: async () => null, chooseFolder: vi.fn(), onShow: (cb: (id: string) => void) => { shown = cb; return () => {}; } } } as any;
});
afterEach(() => { cleanup(); vi.advanceTimersByTime(100); vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllGlobals(); window.pip = original; });

async function start() {
  render(<Harness />);
  expect(screen.queryByRole('region', { name: 'Robot' })).toBeNull();
  await flush();
  fireEvent.click(row('Find the stove')[0]);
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
  fireEvent.click(row('Find the stove')[0]);
  expect(run()).toHaveTextContent('Find the stove and go to it');
  expect(run()).not.toHaveTextContent('Test result');
  fireEvent.click(screen.getByText('Leave'));
  expect(row('Find the stove')).toHaveLength(1);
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

it('stays out of the list once deleted, until it is opened again', async () => {
  await start();
  const chat = JSON.parse(localStorage.getItem('ally-removed-robot-runs') ?? '[]');
  expect(chat).toEqual([]);
  fireEvent.click(screen.getByText('Delete run'));
  await flush();
  expect(within(screen.getByRole('navigation', { name: 'Chats' })).queryByText('Find the stove')).toBeNull();
  await act(async () => shown('stove'));
  await flush();
  expect(title()).toBe('Find the stove');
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

  let draw: ReturnType<typeof vi.fn>, video: Uint8Array | null, n: number;
  /** A run with a camera: clip `n` holds second n */
  function film() {
    draw = vi.fn(); video = null; n = 0;
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 640, height: 360, close() {} })));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: draw } as any);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
    const second = (from: number) => Array.from({ length: 8 }, (_, i) => ({ t: from + i / 8, jpeg: new Uint8Array(1) }));
    Object.assign(window.pip!.robotWatch!, { clips: vi.fn(async (_: string, after: number) => (n > after ? { last: n, frames: second(n) } : null)), video: vi.fn(async () => video) });
    more = { ...more, filming: true };
  }
  async function watch() {
    render(<Harness />);
    await flush();
    fireEvent.click(row('House search')[0]);
    await flush();
  }

  it('plays the live camera, and the whole video once it is over', async () => {
    film();
    render(<Harness />);
    await flush();
    fireEvent.click(screen.getByText('Watch'));
    await flush();
    expect(view()).toHaveTextContent('No picture yet');
    for (n = 1; n < 8; n++) await wait(1000);
    expect(screen.getByRole('img', { name: 'Live robot camera' })).toBeVisible();
    expect(view()).not.toHaveTextContent('No picture yet');
    expect(draw.mock.calls.length).toBeGreaterThan(30);
    fireEvent.click(screen.getByLabelText('Pause'));
    const drawn = draw.mock.calls.length;
    await wait(2000);
    expect(draw.mock.calls.length - drawn).toBeLessThan(2);
    expect(view()).toHaveTextContent('You can watch it all when the run ends');
    more = { ...more, last: 12, live: false, end: { ok: true } };
    await wait(1100);
    expect(view()).toHaveTextContent('Making the video');
    video = new Uint8Array(3);
    await wait(3100);
    expect(screen.getByLabelText('Robot head camera')).toHaveAttribute('src', 'blob:x');
    expect(view()).not.toHaveTextContent('Making the video');
  });

  it('shows the video when the run ended and the video was made between two looks', async () => {
    film();
    await watch();
    video = new Uint8Array(3);
    more = { ...more, last: 12, live: false, filming: false, video: 'live-1.mp4', end: { ok: true } };
    await wait(1100);
    expect(screen.getByLabelText('Robot head camera')).toBeInTheDocument();
    expect(view()).toHaveTextContent('Finished');
  });

  it('shows the video of a run whose machine went away without a word', async () => {
    film();
    await watch();
    more = { ...more, live: false };
    await wait(1100);
    expect(view()).toHaveTextContent('No signal');
    video = new Uint8Array(3);
    more = { ...more, filming: false, video: 'live-1.mp4' };
    await wait(1100);
    expect(screen.getByLabelText('Robot head camera')).toBeInTheDocument();
    expect(view()).not.toHaveTextContent('No signal');
  });

  it('keeps the paused picture when the window changes size', async () => {
    film();
    await watch();
    for (n = 1; n < 6; n++) await wait(1000);
    fireEvent.click(screen.getByLabelText('Pause'));
    await flush();
    const drawn = draw.mock.calls.length;
    fireEvent.click(screen.getByText('Resize'));
    await flush();
    expect(draw.mock.calls.length).toBe(drawn + 1);
    expect(screen.getByRole('img', { name: 'Live robot camera' })).toBeVisible();
    expect(view()).toHaveTextContent('You can watch it all when the run ends');
  });

  it('stays on the last picture when the steps go on after the video', async () => {
    film();
    video = new Uint8Array(3);
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(3);
    vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(true);
    window.pip!.robotWatch!.open = vi.fn(async () => ({ ...run, live: false, ended: true, filming: false, video: 'live-1.mp4' })) as any;
    await watch();
    await wait(2000);
    expect(play).toHaveBeenCalled();
    await wait(1500);
    play.mockClear();
    await wait(1000);
    expect(play).not.toHaveBeenCalled();
    expect(screen.getByLabelText<HTMLVideoElement>('Robot head camera').currentTime).toBe(3);
  });

  it('can be hidden, and says when the signal is lost', async () => {
    render(<Harness />);
    await flush();
    fireEvent.click(screen.getByLabelText('Hide live robot'));
    await wait(9000);
    expect(screen.queryByRole('status', { name: 'Live robot' })).toBeNull();
    fireEvent.click(row('House search')[0]);
    await flush();
    more = { events: [], poses: [], last: 0, offset: 100, live: false };
    await wait(1100);
    expect(view()).toHaveTextContent('No signal');
  });
});
