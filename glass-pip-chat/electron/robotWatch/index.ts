import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parseFeed, parseHeader, type RobotFeedInfo } from './feed.js';

const SUFFIX = '.robot.jsonl';
const MAX_FEED = 20 * 1024 * 1024;
const MAX_VIDEO = 200 * 1024 * 1024;

export async function listFeeds(folder: string): Promise<RobotFeedInfo[]> {
  const names = (await fs.readdir(folder)).filter(name => name.endsWith(SUFFIX)).sort().slice(0, 200);
  const rows = await Promise.all(names.map(async name => {
    try {
      const file = await fs.open(path.join(folder, name));
      try {
        const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0);
        return { ...parseHeader(buffer.toString('utf8', 0, bytesRead).split('\n')[0]), id: name.slice(0, -SUFFIX.length) };
      } finally { await file.close(); }
    } catch { return undefined; }
  }));
  return rows.filter((row): row is NonNullable<typeof row> => !!row);
}

/** Only a listed recording opens: an id is a file name in the chosen folder, never a path. */
export async function readFeed(folder: string, id: unknown) {
  if (typeof id !== 'string' || !(await fs.readdir(folder)).includes(id + SUFFIX)) throw Error('That recording is no longer in the folder.');
  const file = path.join(folder, id + SUFFIX);
  if ((await fs.stat(file)).size > MAX_FEED) throw Error('That recording is too large to open.');
  return { ...parseFeed(await fs.readFile(file, 'utf8')), id };
}

export async function readVideo(folder: string, id: unknown): Promise<Uint8Array | null> {
  const { video } = await readFeed(folder, id);
  if (!video) return null;
  const file = path.join(folder, video);
  const size = await fs.stat(file).then(s => s.size, () => 0);
  return size && size <= MAX_VIDEO ? new Uint8Array(await fs.readFile(file)) : null;
}

/** Recordings stay on this PC: they go to the desktop window only, never to a chat, phone, watch or provider. */
export function registerRobotWatch(getWindow: () => BrowserWindow | null): void {
  const saved = () => path.join(app.getPath('userData'), 'robot-watch.json');
  const folder = async () => {
    if (process.env.ALLY_ROBOT_FEEDS) return process.env.ALLY_ROBOT_FEEDS;
    try { return String(JSON.parse(await fs.readFile(saved(), 'utf8')).folder || ''); } catch { return ''; }
  };
  const handle = (channel: string, run: (value: unknown, win: BrowserWindow) => unknown) => ipcMain.handle(channel, (event, value) => {
    const win = getWindow();
    if (!win || win.webContents !== event.sender || event.senderFrame !== win.webContents.mainFrame) throw Error('Open robot recordings in Ally desktop.');
    return run(value, win);
  });
  const list = async () => {
    const current = await folder();
    if (!current) return { folder: '', feeds: [] };
    try { return { folder: current, feeds: await listFeeds(current) }; } catch { return { folder: current, feeds: [], issue: 'That folder is not available. Is the drive connected?' }; }
  };
  const chosen = async () => { const current = await folder(); if (!current) throw Error('Choose a recordings folder first.'); return current; };
  handle('robotWatch:list', list);
  handle('robotWatch:open', async id => readFeed(await chosen(), id));
  handle('robotWatch:video', async id => readVideo(await chosen(), id));
  handle('robotWatch:chooseFolder', async (_value, win) => {
    const result = await dialog.showOpenDialog(win, { title: 'Robot recordings folder', defaultPath: await folder() || undefined, properties: ['openDirectory'] });
    if (!result.canceled && result.filePaths[0]) await fs.writeFile(saved(), JSON.stringify({ folder: result.filePaths[0] }));
    return list();
  });
}
