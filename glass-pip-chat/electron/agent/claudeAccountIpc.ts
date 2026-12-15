import { app, ipcMain, type BrowserWindow } from 'electron';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { childEnv, isWin, launcherFor, resolveAgentBinary } from './binaries.js';
import { claudeAccounts, claudeProfileEnvironment, type ClaudeAccountStatus } from './claudeAccounts.js';
import { checkClaudeAccount } from './claudeLogin.js';

/** Signed-in identity and one tiny real request on that profile. Never reads credential files. */
export async function readClaudeProfileStatus(id: string, bin: string): Promise<ClaudeAccountStatus> {
  claudeAccounts.require(id);
  const release = claudeAccounts.use(id);
  const status: ClaudeAccountStatus = { id, state: 'unknown', checkedAt: Date.now() };
  try {
    const account = await checkClaudeAccount(bin, claudeProfileEnvironment(childEnv(), claudeAccounts.home(id)));
    status.email = account.email?.slice(0, 200);
    status.plan = account.plan?.slice(0, 80);
    if (account.ok) status.state = 'ready';
    else if (/not (?:signed|logged) in|\/login/i.test(account.error ?? '')) { status.state = 'signed_out'; status.message = 'Not signed in. Use Sign in to log this profile in.'; }
    else if (/limit/i.test(account.error ?? '')) { status.state = 'limited'; status.message = account.error?.slice(0, 300); }
    else { status.state = 'unavailable'; status.message = account.error?.slice(0, 300); }
  } catch {
    status.state = 'unavailable'; status.message = 'Could not check this profile.';
  } finally { release(); }
  claudeAccounts.observe(status);
  return status;
}

export function registerClaudeAccountIpc(getWindow: () => BrowserWindow | null, binaryOverride: () => string | undefined): void {
  claudeAccounts.configure(path.join(app.getPath('userData'), 'claude-accounts.json'));
  const mainOnly = (event: Electron.IpcMainInvokeEvent) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw Error('Account management must come from Ally Settings.');
  };
  const bin = async () => {
    const found = await resolveAgentBinary('claude', binaryOverride());
    if (!found) throw Error('Claude Code CLI not found. Set its path in Settings → Agents.');
    return found;
  };
  let signingIn: string | undefined;
  const snapshot = () => ({ ...claudeAccounts.snapshot(), signingIn });
  ipcMain.handle('claude-accounts:list', event => { mainOnly(event); return snapshot(); });
  ipcMain.handle('claude-accounts:add', (event, label: string) => { mainOnly(event); claudeAccounts.add(label); return snapshot(); });
  ipcMain.handle('claude-accounts:select', (event, id: string) => { mainOnly(event); claudeAccounts.select(id); return snapshot(); });
  ipcMain.handle('claude-accounts:remove', (event, id: string) => { mainOnly(event); claudeAccounts.remove(id); return snapshot(); });
  ipcMain.handle('claude-accounts:autoSwitch', (event, on: boolean) => { mainOnly(event); claudeAccounts.setAutoSwitch(on === true); return snapshot(); });
  ipcMain.handle('claude-accounts:check', async (event, id: string) => { mainOnly(event); await readClaudeProfileStatus(id, await bin()); return snapshot(); });
  ipcMain.handle('claude-accounts:login', async (event, id: string) => {
    mainOnly(event); claudeAccounts.require(id);
    if (id === 'default') throw Error('Sign in to the existing login with Claude Code itself (Settings → Agents → Sign in).');
    if (signingIn) throw Error('Finish the other sign-in first.');
    if (!isWin) throw Error('Profile sign-in from Ally is available on Windows. Run `CLAUDE_CONFIG_DIR=<profile> claude auth login` in a terminal instead.');
    const path = await bin();
    const home = claudeAccounts.home(id)!;
    const launcher = launcherFor(path);
    // The CLI's own sign-in in its own console window; the credential stays in this profile's config dir.
    const child = spawn(launcher.command, [...launcher.prefixArgs, 'auth', 'login'], {
      env: claudeProfileEnvironment(childEnv(), home), shell: launcher.shell, detached: true, windowsHide: false, stdio: 'ignore',
    });
    signingIn = id; claudeAccounts.logins.add(id);
    const done = () => {
      if (signingIn !== id) return;
      signingIn = undefined; claudeAccounts.logins.delete(id);
      void readClaudeProfileStatus(id, path).catch(() => {}).finally(() => getWindow()?.webContents.send('claude-accounts:changed', snapshot()));
    };
    child.on('close', done);
    child.on('error', done);
    return snapshot();
  });
}
