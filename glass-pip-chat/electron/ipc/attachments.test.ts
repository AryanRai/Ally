import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({ BrowserWindow: class {}, dialog: {}, ipcMain: { handle: vi.fn() }, nativeImage: { createFromPath: () => ({ isEmpty: () => true }) } }));
const { describe: describeFile, safeName, saveAttachment } = await import('./attachments');

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true }); });

describe('chat attachments', () => {
  it('keeps pasted names inside the attachment folder', () => {
    expect(safeName('..\\..\\evil.png')).toBe('evil.png');
    expect(safeName('../a/b:c?.txt')).toBe('b_c_.txt');
    expect(safeName('')).toBe('attachment');
    expect(safeName(42)).toBe('attachment');
  });

  it('stores pasted bytes in a private folder and describes them', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ally-att-test-')); dirs.push(dir);
    const saved = await saveAttachment('../notes.txt', new TextEncoder().encode('hello'), dir);
    expect(saved).toMatchObject({ name: 'notes.txt', size: 5, kind: 'file' });
    expect(path.dirname(path.dirname(saved.path))).toBe(dir);
    expect(await fs.readFile(saved.path, 'utf8')).toBe('hello');
  });

  it('refuses non-files, relative and UNC paths, and missing data', async () => {
    await expect(describeFile('relative.txt')).rejects.toThrow('Unsupported');
    await expect(describeFile('\\\\server\\share\\x.txt')).rejects.toThrow('Unsupported');
    await expect(describeFile(os.tmpdir())).rejects.toThrow('Only files');
    await expect(saveAttachment('x', 'not bytes')).rejects.toThrow('missing');
  });
});
