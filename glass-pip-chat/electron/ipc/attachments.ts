import { BrowserWindow, dialog, ipcMain, nativeImage, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Chat attachments: files the user picks, pastes or drops into the composer.
 * Agents read attachments from disk (Claude/Codex get image paths as image
 * input and other files as paths in the prompt), so pasted bytes are written
 * to a private temp folder first. Nothing here reads a file's contents except
 * to make an image thumbnail.
 */
export interface ChatAttachment {
  path: string;
  name: string;
  size: number;
  kind: 'image' | 'file';
  /** Small JPEG data URL for images */
  thumbnail?: string;
}

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 10;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const DIR = () => path.join(os.tmpdir(), 'ally-attachments');

export function safeName(name: unknown): string {
  const base = path.basename(typeof name === 'string' ? name : '').replace(/[^\w .()+-]/g, '_').replace(/^\.+/, '').slice(0, 120);
  return base || 'attachment';
}

export async function describe(file: string): Promise<ChatAttachment> {
  if (typeof file !== 'string' || file.length > 4096 || !path.isAbsolute(file) || /^[\\/]{2}/.test(file)) throw Error('Unsupported attachment path');
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw Error('Only files can be attached');
  if (stat.size > MAX_BYTES) throw Error(`${path.basename(file)} is larger than 25 MB`);
  const kind = IMAGE.test(file) ? 'image' : 'file';
  let thumbnail: string | undefined;
  if (kind === 'image') {
    const image = nativeImage.createFromPath(file);
    if (!image.isEmpty()) {
      const { width } = image.getSize();
      thumbnail = `data:image/jpeg;base64,${(width > 480 ? image.resize({ width: 480 }) : image).toJPEG(78).toString('base64')}`;
    }
  }
  return { path: file, name: path.basename(file), size: stat.size, kind, thumbnail };
}

async function prune(dir: string) {
  for (const entry of await fs.readdir(dir).catch(() => [] as string[])) {
    const file = path.join(dir, entry);
    const stat = await fs.stat(file).catch(() => undefined);
    if (stat && Date.now() - stat.mtimeMs > 3 * 86400000) await fs.rm(file, { recursive: true, force: true }).catch(() => {});
  }
}

/** Store pasted/dropped bytes that have no file on disk (screenshots from the clipboard, browser images). */
export async function saveAttachment(name: unknown, bytes: unknown, dir = DIR()): Promise<ChatAttachment> {
  if (!ArrayBuffer.isView(bytes)) throw Error('Attachment data is missing');
  if (bytes.byteLength > MAX_BYTES) throw Error('Attachments are limited to 25 MB');
  await fs.mkdir(dir, { recursive: true });
  void prune(dir);
  const folder = path.join(dir, randomUUID());
  await fs.mkdir(folder);
  const file = path.join(folder, safeName(name));
  await fs.writeFile(file, new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return describe(file);
}

export function registerAttachmentIpc(getWindow: () => BrowserWindow | null): void {
  const fromMain = (event: IpcMainInvokeEvent) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame) throw Error('Attachments must come from Ally');
    return win;
  };
  ipcMain.handle('attachments:pick', async (event, images?: boolean) => {
    const win = fromMain(event);
    const result = await dialog.showOpenDialog(win, {
      title: images ? 'Attach images' : 'Attach files',
      properties: ['openFile', 'multiSelections'],
      filters: images ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] : undefined,
    });
    if (result.canceled) return [];
    return Promise.all(result.filePaths.slice(0, MAX_FILES).map(describe));
  });
  ipcMain.handle('attachments:describe', (event, file: string) => { fromMain(event); return describe(file); });
  ipcMain.handle('attachments:save', (event, name: string, bytes: Uint8Array) => { fromMain(event); return saveAttachment(name, bytes); });
}
