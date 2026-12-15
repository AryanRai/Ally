// Renderer → main: the chat window publishes the device-shared part of the look.
import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';
import { configureSharedLook, publishSharedLook, sharedLook } from './sharedLook.js';
import { configureSavedLook, readSavedLook, writeSavedLook } from './savedLook.js';
import { connectedDevices } from '../devices/socket.js';

export function registerLookIpc(getWindow: () => BrowserWindow | null) {
  configureSharedLook(path.join(app.getPath('userData'), 'shared-look.json'));
  const fromChat = (event: IpcMainInvokeEvent) => {
    const win = getWindow();
    return !!win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
  };
  ipcMain.handle('look:publish', (event, value: unknown) => fromChat(event) ? publishSharedLook(value) : false);
  ipcMain.handle('look:shared', () => sharedLook());
  configureSavedLook(path.join(app.getPath('userData'), 'look.json'));
  ipcMain.handle('look:saved', () => readSavedLook());
  ipcMain.handle('look:save', (event, value: unknown) => fromChat(event) ? writeSavedLook(value) : false);
  // The composer's device menu: which phones/watches are connected right now.
  // Liquid glass theme: Acrylic blurs the desktop behind the window; Mica (default) is the calm dark look.
  // Windows only (macOS already uses vibrancy). Re-applied once shown, since window setup sets Mica then.
  ipcMain.handle('look:material', (event, material: unknown) => {
    const win = getWindow();
    if (!fromChat(event) || !win || process.platform !== 'win32' || (material !== 'acrylic' && material !== 'mica')) return false;
    const apply = () => { try { win.setBackgroundMaterial(material); } catch { /* older Windows: keep current */ } };
    apply();
    if (!win.isVisible()) win.once('show', apply);
    return true;
  });
  ipcMain.handle('devices:connected', event => fromChat(event) ? connectedDevices().map(d => ({ kind: d.kind === 'watch' ? 'watch' : 'phone' })) : []);
}
