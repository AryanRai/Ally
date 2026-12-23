import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parseFeed, parseHeader, parseRows, type RobotClips, type RobotFeedInfo, type RobotMore } from './feed.js';
import { startFeeder } from './feeder.js';
import { registerRobotTools } from './tools.js';

const SUFFIX = '.robot.jsonl';
const MAX_FEED = 20 * 1024 * 1024;
const MAX_VIDEO = 200 * 1024 * 1024;
const MAX_LISTED = 200;
/** A live run writes at least every 15 s; after this long it has stopped or lost its connection */
const SILENT_MS = 60_000;
/** A live camera comes in clips of about 2 s. Someone who starts watching needs only the newest few. */
const MAX_CLIPS = 3;

/** Robots that are running right now, for the Chief of Staff's status. */
let liveRuns: () => Promise<RobotFeedInfo[]> = async () => [];
export const liveRobotRuns = () => liveRuns().catch(() => []);

/** First line, last lines and age: enough to list a run without reading all of it. */
async function glance(file: string) {
  const handle = await fs.open(file);
  try {
    const { size, mtimeMs } = await handle.stat();
    const read = async (at: number) => { const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096), 0, 4096, at); return buffer.toString('utf8', 0, bytesRead).split('\n'); };
    const info = parseHeader((await read(0))[0]);
    if (info.source !== 'live') return { ...info, updatedAt: mtimeMs };
    const { end, last } = parseRows((await read(Math.max(0, size - 4096))).slice(size > 4096 ? 1 : 0));
    return { ...info, updatedAt: mtimeMs, ok: end?.ok, duration: last, ended: !!end, live: !end && Date.now() - mtimeMs < SILENT_MS };
  } finally { await handle.close(); }
}

/** Newest first. `recent` looks only at runs that could be live. */
export async function listFeeds(folder: string, recent = false): Promise<RobotFeedInfo[]> {
  const names = (await fs.readdir(folder)).filter(name => name.endsWith(SUFFIX));
  const dated = (await Promise.all(names.map(async name => ({ name, at: await fs.stat(path.join(folder, name)).then(s => s.mtimeMs, () => 0) }))))
    .filter(row => !recent || Date.now() - row.at < SILENT_MS).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name)).slice(0, MAX_LISTED);
  const rows = await Promise.all(dated.map(({ name }) => glance(path.join(folder, name)).then(info => ({ ...info, id: name.slice(0, -SUFFIX.length) }), () => undefined)));
  return rows.filter((row): row is NonNullable<typeof row> => !!row);
}

/** Only a listed recording opens: an id is a file name in the chosen folder, never a path. */
async function feedFile(folder: string, id: unknown): Promise<string> {
  if (typeof id !== 'string' || !(await fs.readdir(folder)).includes(id + SUFFIX)) throw Error('That recording is no longer in the folder.');
  return path.join(folder, id + SUFFIX);
}

const exists = (file: string) => fs.access(file).then(() => true, () => false);
/** While a run is live its clips are in `<id>.clips/`; afterwards they become `<id>.mp4`. */
async function camera(folder: string, id: unknown): Promise<{ filming: boolean; video?: string }> {
  if (await exists(path.join(folder, `${id}.mp4`))) return { filming: false, video: `${id}.mp4` };
  return { filming: await exists(path.join(folder, `${id}.clips`)) };
}

export async function readFeed(folder: string, id: unknown) {
  const file = await feedFile(folder, id);
  if ((await fs.stat(file)).size > MAX_FEED) throw Error('That recording is too large to open.');
  const [info, content] = [await glance(file), await fs.readFile(file, 'utf8')];
  const feed = parseFeed(content);
  const { filming, video = undefined } = feed.source === 'live' ? await camera(folder, id) : { filming: false, video: feed.video };
  // A machine that went away never says that it is over; its video says so
  return { ...feed, video, filming, id: id as string, live: info.live, ended: info.ended || (feed.source === 'live' && !info.live && !!video), updatedAt: info.updatedAt, offset: Buffer.byteLength(content.slice(0, content.lastIndexOf('\n') + 1)) };
}

/** What a live run wrote after `offset`, whole lines only. */
export async function readMore(folder: string, id: unknown, offset: unknown): Promise<RobotMore> {
  const file = await feedFile(folder, id);
  const from = typeof offset === 'number' && Number.isInteger(offset) && offset >= 0 ? offset : 0;
  const handle = await fs.open(file);
  try {
    const { size, mtimeMs } = await handle.stat();
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(MAX_FEED, Math.max(0, size - from))), 0, undefined, from);
    const whole = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1;
    const rows = parseRows(buffer.toString('utf8', 0, whole).split('\n').filter(Boolean));
    return { ...rows, offset: from + whole, live: !rows.end && Date.now() - mtimeMs < SILENT_MS, ...await camera(folder, id) };
  } finally { await handle.close(); }
}

/** The newest picture of a live run, or nothing when it is the one already shown. */
export async function readPicture(folder: string, id: unknown, shown: unknown): Promise<{ at: number; bytes: Uint8Array } | null> {
  await feedFile(folder, id);
  const file = path.join(folder, `${id}.jpg`);
  const at = await fs.stat(file).then(s => s.ctimeMs + s.size, () => 0);
  return at && at !== shown ? { at, bytes: new Uint8Array(await fs.readFile(file)) } : null;
}

/** One clip: a line of JSON with each picture's time and size, then the JPEGs one after another. */
function readClip(bytes: Buffer): RobotClips['frames'] {
  const start = bytes.indexOf(10) + 1;
  const { t, size } = JSON.parse(bytes.toString('utf8', 0, start));
  let at = start;
  return (t as unknown[]).map((time, i) => {
    const end = at + size[i];
    if (typeof time !== 'number' || !Number.isInteger(size[i]) || size[i] <= 0 || end > bytes.length) throw Error('damaged clip');
    const jpeg = new Uint8Array(bytes.subarray(at, end));
    at = end;
    return { t: time, jpeg };
  });
}

/** What the camera of a live run took after clip `after`, or nothing when there is nothing newer. */
export async function readClips(folder: string, id: unknown, after: unknown): Promise<RobotClips | null> {
  await feedFile(folder, id);
  const from = typeof after === 'number' ? after : 0;
  const numbers = (await fs.readdir(path.join(folder, `${id}.clips`)).catch(() => [] as string[]))
    .map(name => Number(/^clip-(\d{6})$/.exec(name)?.[1])).filter(n => n > from).sort((a, b) => a - b).slice(-MAX_CLIPS);
  if (!numbers.length) return null;
  const frames = await Promise.all(numbers.map(n => fs.readFile(path.join(folder, `${id}.clips`, `clip-${String(n).padStart(6, '0')}`)).then(readClip).catch(() => [])));
  return { last: numbers.at(-1)!, frames: frames.flat() };
}

export async function readVideo(folder: string, id: unknown): Promise<Uint8Array | null> {
  const { video } = await readFeed(folder, id);
  if (!video) return null;
  const file = path.join(folder, video);
  const size = await fs.stat(file).then(s => s.size, () => 0);
  return size && size <= MAX_VIDEO ? new Uint8Array(await fs.readFile(file)) : null;
}

/** Pictures and videos stay on this PC and go to the desktop window only. The Chief of Staff can read the text of a run. */
export function registerRobotWatch(getWindow: () => BrowserWindow | null): void {
  const saved = () => path.join(app.getPath('userData'), 'robot-watch.json');
  const settings = async (): Promise<{ folder?: unknown; feeder?: unknown }> => { try { return JSON.parse(await fs.readFile(saved(), 'utf8')) ?? {}; } catch { return {}; } };
  const folder = async () => process.env.ALLY_ROBOT_FEEDS || String((await settings()).folder || '');
  let feederIssue = '', stopFeeder: (() => void) | undefined, quitting = false;
  const feed = async () => {
    stopFeeder?.(); stopFeeder = undefined; feederIssue = '';
    const [{ feeder }, current] = [await settings(), await folder()];
    if (quitting || !current || !Array.isArray(feeder) || !feeder.length || !feeder.every(part => typeof part === 'string')) return;
    stopFeeder = startFeeder([...feeder, current], issue => { feederIssue = issue; });
  };
  void feed();
  app.on('will-quit', () => { quitting = true; stopFeeder?.(); });
  const handle = (channel: string, run: (value: unknown, win: BrowserWindow, extra?: unknown) => unknown) => ipcMain.handle(channel, (event, value, extra) => {
    const win = getWindow();
    if (!win || win.webContents !== event.sender || event.senderFrame !== win.webContents.mainFrame) throw Error('Open robot recordings in Ally desktop.');
    return run(value, win, extra);
  });
  const list = async () => {
    const current = await folder();
    if (!current) return { folder: '', feeds: [] };
    try { return { folder: current, feeds: await listFeeds(current) }; } catch { return { folder: current, feeds: [], issue: 'That folder is not available. Is the drive connected?' }; }
  };
  const chosen = async () => { const current = await folder(); if (!current) throw Error('Choose a recordings folder first.'); return current; };
  handle('robotWatch:list', list);
  liveRuns = async () => (await listFeeds(await chosen(), true)).filter(run => run.live);
  registerRobotTools({
    list: async () => (await list()).feeds,
    read: async id => readFeed(await chosen(), id),
    show: id => { const win = getWindow(); if (!win || win.isDestroyed()) throw Error('Open Ally first.'); win.show(); win.webContents.send('robotWatch:show', id); },
  });
  handle('robotWatch:live', async () => {
    const current = await folder();
    return { runs: current ? (await listFeeds(current, true).catch(() => [])).filter(run => run.live) : [], issue: feederIssue };
  });
  handle('robotWatch:more', async (id, _win, offset) => readMore(await chosen(), id, offset));
  handle('robotWatch:picture', async (id, _win, shown) => readPicture(await chosen(), id, shown));
  handle('robotWatch:clips', async (id, _win, after) => readClips(await chosen(), id, after));
  handle('robotWatch:open', async id => readFeed(await chosen(), id));
  handle('robotWatch:video', async id => readVideo(await chosen(), id));
  handle('robotWatch:chooseFolder', async (_value, win) => {
    const result = await dialog.showOpenDialog(win, { title: 'Robot recordings folder', defaultPath: await folder() || undefined, properties: ['openDirectory'] });
    if (!result.canceled && result.filePaths[0]) { await fs.writeFile(saved(), JSON.stringify({ ...await settings(), folder: result.filePaths[0] })); await feed(); }
    return list();
  });
}
