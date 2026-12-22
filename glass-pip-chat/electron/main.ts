// Ally main process: a glass PiP overlay in front of Claude Code / Codex.
import { app, BrowserWindow, globalShortcut } from 'electron';
import { createTray, createWindow, getWindow, registerWindowIpc } from './window.js';
import { registerContextIpc, stopClipboardMonitoring } from './ipc/context.js';
import { registerReplyNotifications } from './notifications.js';
import { registerCursorIpc, stopCursorWatch } from './ipc/cursor.js';
import { registerAgentIpc } from './agent/ipc.js';
import { registerCircleIpc, startCircle } from './capture/circle.js';
import { registerVisualTutorIpc } from './visualTutor/ipc.js';
import { registerFreefall } from './freefall/index.js';
import { registerRobotWatch } from './robotWatch/index.js';
import { registerBrowserTools } from './browser/index.js';
import { startShakeDetection, stopShakeDetection } from './capture/shake.js';
import { registerSurfaceCoordinator, revealFloatingSurface, toggleAllySurface } from './surface/coordinator.js';

/** Global hotkeys: accelerator → renderer event sent after showing the window. */
const SHORTCUTS: Array<{ accelerator: string; event?: string; run?: () => void }> = [
  { accelerator: 'CommandOrControl+Shift+Space', run: () => void startCircle() },
  { accelerator: 'CommandOrControl+Shift+C', run: () => toggleAllySurface(getWindow()) },
  { accelerator: 'CommandOrControl+Shift+Q', event: 'show-collapsed-and-focus-quick' },
  { accelerator: 'CommandOrControl+Shift+M', event: 'toggle-collapse' },
  { accelerator: 'CommandOrControl+Shift+S', event: 'cycle-size' },
  { accelerator: 'CommandOrControl+Shift+T', event: 'toggle-context' },
  { accelerator: 'CommandOrControl+Shift+V', event: 'toggle-speech' },
];

function registerShortcuts(): void {
  for (const { accelerator, event, run } of SHORTCUTS) {
    const ok = globalShortcut.register(accelerator, () => {
      if (run) return run();
      const win = getWindow();
      if (!win) return;
      if (!win.isVisible()) {
        revealFloatingSurface();
        win.show();
        win.focus();
      }
      if (event) win.webContents.send(event);
    });
    if (!ok) console.error(`Failed to register global shortcut ${accelerator}`);
  }
}

registerWindowIpc();
registerContextIpc();
registerReplyNotifications();
registerCursorIpc();
registerCircleIpc();
registerVisualTutorIpc(getWindow);
void import('./look/ipc.js').then(m => m.registerLookIpc(getWindow));
void import('./ipc/attachments.js').then(m => m.registerAttachmentIpc(getWindow));
registerBrowserTools();
registerFreefall(getWindow);
registerRobotWatch(getWindow);
registerAgentIpc(getWindow, config => {
  // `screen` (used by the detector) is only available once the app is ready
  void app.whenReady().then(() => {
    if (config.shakeToCircle) startShakeDetection(() => void startCircle());
    else stopShakeDetection();
  });
});

app.whenReady().then(async () => {
  await createWindow();
  const surfaceWindow = getWindow();
  if (surfaceWindow) registerSurfaceCoordinator(surfaceWindow);
  createTray();
  registerShortcuts();
  // Speech (Google gRPC stack), perception and the chats MCP (which warms an
  // index by loading transcripts) are heavy and not needed for first paint.
  // Register them only once the window is up so they never block startup.
  void import('./ipc/speech.js').then(m => m.registerSpeechIpc());
  void import('./speech/liveIpc.js').then(m => m.registerLiveSpeechIpc());
  void import('./perception/ipc.js').then(m => m.registerPerceptionIpc(getWindow));
  void import('./chatsMcp/index.js').then(m => m.registerChatsMcp(getWindow));
  void import('./chief/index.js').then(m => m.registerChief(getWindow));
  void import('./calls/desktopCall.js').then(m => m.registerDesktopCall(getWindow));
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on('will-quit', () => {
  stopShakeDetection();
  stopCursorWatch();
  stopClipboardMonitoring();
  globalShortcut.unregisterAll();
});
