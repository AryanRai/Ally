// Ally desktop as a call device: the renderer streams mic PCM (and, when the user shares, camera or
// screen JPEG frames) over IPC; the main process holds the Gemini Live session like it does for the
// phone, so handoff between desktop, phone and watch keeps one conversation.
import { ipcMain, type BrowserWindow } from 'electron';
import { activeCallDevice, onCallState, startLiveCall, type CallHandle } from '../watch/liveCallSocket.js';
import { TypedCall } from './typedCall.js';

export function registerDesktopCall(getWindow: () => BrowserWindow | null) {
  let call: CallHandle | undefined;
  const toRenderer = (channel: string, payload: unknown) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  const fromAlly = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => {
    const win = getWindow();
    return !!win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
  };
  onCallState(state => toRenderer('call:state', state));

  ipcMain.handle('call:start', event => {
    if (!fromAlly(event)) throw Error('Calls start from Ally.');
    call?.end();
    const handle = startLiveCall({
      device: 'desktop',
      sendEvent: e => toRenderer('call:event', e),
      sendAudio: pcm => { toRenderer('call:audio', new Uint8Array(pcm)); return true; },
      close: () => { if (call === handle) call = undefined; toRenderer('call:event', { type: 'ended' }); },
    });
    call = handle;
    return true;
  });
  const typed = new TypedCall(startLiveCall, event => toRenderer('call:typed', event));
  ipcMain.handle('call:text', (event, line: unknown) => {
    if (!fromAlly(event)) throw Error('Messages to Ally start from Ally.');
    const device = activeCallDevice();
    if (device && device !== 'desktop') throw Error(`You are on a call with Ally on your ${device}. Type there, or end that call first.`);
    if (call) call.text(String(line)); else typed.send(line);
  });
  ipcMain.handle('call:end', event => { if (fromAlly(event)) { call?.end(); call = undefined; } });
  ipcMain.on('call:audio', (event, bytes: unknown) => {
    if (fromAlly(event) && ArrayBuffer.isView(bytes)) call?.audio(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  });
  ipcMain.on('call:image', (event, bytes: unknown) => {
    if (fromAlly(event) && ArrayBuffer.isView(bytes)) call?.image(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  });
}
