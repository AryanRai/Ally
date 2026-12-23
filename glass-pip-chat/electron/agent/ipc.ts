import { visibleSessions, visibleWorkerRow } from '../chatsMcp/workerVisibility.js';
import { interactions } from '../devices/interactions.js';
import { interruptedSessions } from './interrupted.js';
import { configureUnread, discoveryReadStates, unreadState, acknowledgeUnread } from './unread.js';
import { startNativeUnread, acknowledgeNativeUnread, reconcileNativeUnread } from './codexUnread.js';
import { startUnreadTracking } from './unreadTracking.js';
import { messageQueue, type QueueChange } from './messageQueue.js';
// IPC surface for the agent backends (see preload `pip.agent`).
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { resolveAgentBinary } from './binaries.js';
import { detectAntigravityHub, listAntigravityLsModels } from './antigravityLs.js';
import { startAgentRun, steerAgentRun, stopAgentRun, stopAllAgentRuns, canStopAgentSession, stopAgentSession } from './runner.js';
import { listRunningSessions } from './runningSessions.js';
import { listAgentModels, listAgentSessionsAsync, loadAgentSessionAsync } from './sessions.js';
import { readAgentMonitor } from './agentMonitor.js';
import { watchAgentSessions } from './sessionWatch.js';
import { configureCodexMigrations } from './codexMigration.js';
import { configureCodexHistory, listCodexChats, listCodexChatsPage, loadCodexChat, closeCodexHistory, readLatestCodexTurn } from './codexHistory.js';
import { watchCodexAppLimits } from './codexAppLimits.js';
import { configureMcpSavings } from './mcpSavings.js';
import { codegraphPool, stopCodegraphPool } from './codegraphPool.js';
import { codexAccounts, sharedCodexHome } from './codexAccounts.js';
import { notifyReply } from '../notifications.js';
import { chatSelection, type SharedChatSelection } from './selection.js';
import { generateGreeting } from './greeting.js';
import { registerCodexAccountIpc } from './codexAccountIpc.js';
import { registerClaudeLoginIpc } from './claudeLogin.js';
import { registerClaudeAccountIpc } from './claudeAccountIpc.js';
import { desktopInteraction } from './desktopApprovals.js';
import { startNativeDesktopApprovals } from './nativeDesktopApprovals.js';
import { localImage } from './localImage.js';
import { startWatchBridge } from '../watch/bridge.js';
import { liveStudyReplies } from '../watch/liveStudyReply.js';
import { presentDecisionOnNative, revealFloatingSurface } from '../surface/coordinator.js';
import type { AgentConfig, AgentProvider, AgentRunOptions } from './types.js';
import { CHAT_KEY_RE, isAgentProvider } from './providers.js';
import { registerSettingsTool } from './settingsTool.js';

const CONFIG_FILE = () => path.join(app.getPath('userData'), 'agent-config.json');

function loadConfig(): AgentConfig {
  const defaults: AgentConfig = {
    defaultCwd: app.getPath('home'),
    permission: 'edit',
    robotMcpUrl: 'http://localhost:8090/mcp',
    droidcoreMcpUrl: 'http://localhost:8091/mcp',
    shakeToCircle: true,
  };
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(CONFIG_FILE(), 'utf8')) };
  } catch {
    return defaults;
  }
}

/** Registers `agent:*` IPC; `onConfig` sees the config at startup and after every change. */
export function registerAgentIpc(getWindow: () => BrowserWindow | null, onConfig?: (config: AgentConfig) => void): void {
  let config = loadConfig();
  // Fewer MCP servers for Ally's own turns: KiCAD only where needed, one CodeGraph per folder.
  configureMcpSavings(config);
  void codegraphPool();
  app.once('will-quit', stopCodegraphPool);
  registerCodexAccountIpc(getWindow, () => config.codexPath);
  interactions.configure(path.join(app.getPath('userData'), 'chat-interactions.json'));
  const stopInteractionEvents = interactions.subscribe((event) => {
    const win = getWindow(); if (!win || win.isDestroyed()) return;
    win.webContents.send('agent:interactionsChanged');
    if (event.type === 'interaction') {
      if (presentDecisionOnNative(event.request)) return;
      revealFloatingSurface();
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
      win.flashFrame(true);
    }
  });
  app.on('will-quit', stopInteractionEvents);
  interruptedSessions.configure(path.join(app.getPath('userData'), 'interrupted-sessions.json'));
  configureUnread(path.join(app.getPath('userData'), 'chat-read-state.json'));
  messageQueue.configure(path.join(app.getPath('userData'), 'message-queue.json'));
  const stopNativeUnread = startNativeUnread();
  const stopNativeApprovals = startNativeDesktopApprovals(() => !!config.codexDesktop);
  const stopUnreadTracking = startUnreadTracking();
  app.on('will-quit', () => { stopNativeApprovals(); stopNativeUnread(); stopUnreadTracking(); });
  configureCodexMigrations(path.join(app.getPath('userData'), 'codex-migrations.json'));
  configureCodexHistory(config.codexPath);
  onConfig?.(config);
  void app.whenReady().then(() => {
    const stopBridge = startWatchBridge(() => config);
    if (stopBridge) app.on('will-quit', stopBridge);
  });
  const binPath = (provider: AgentProvider) => provider === 'claude' ? config.claudePath : provider === 'codex' ? config.codexPath : undefined;
  registerClaudeLoginIpc(getWindow, () => config.claudePath);
  registerClaudeAccountIpc(getWindow, () => config.claudePath);

  ipcMain.handle('agent:getConfig', () => ({ ...config, homeCwd: app.getPath('home') }));

  const updateConfig = (patch: Partial<AgentConfig>) => {
    config = { ...config, ...patch };
    fs.writeFileSync(CONFIG_FILE(), JSON.stringify(config, null, 2));
    onConfig?.(config);
    configureMcpSavings(config);
    configureCodexHistory(config.codexPath);
    return { ...config, homeCwd: app.getPath('home') };
  };
  ipcMain.handle('agent:updateConfig', (_, patch: Partial<AgentConfig>) => updateConfig(patch));
  // Agents may propose one setting change at a time; each waits for the user's approval in the chat.
  const stopSettingsTool = registerSettingsTool(() => config, updateConfig);
  app.on('will-quit', stopSettingsTool);

  ipcMain.handle('agent:status', async () => {
    const [claude, codex, agHub, agBin, grok] = await Promise.all([
      resolveAgentBinary('claude', config.claudePath),
      resolveAgentBinary('codex', config.codexPath),
      detectAntigravityHub().catch(() => null),
      resolveAgentBinary('antigravity'),
      resolveAgentBinary('grok'),
    ]);
    const agPath = agHub ? `${agHub.useTls ? 'https' : 'http'}://${agHub.host}:${agHub.port}` : agBin;
    return {
      claude: { available: !!claude, path: claude },
      codex: { available: !!codex, path: codex },
      antigravity: { available: !!(agHub || agBin), path: agPath },
      grok: { available: !!grok, path: grok },
    };
  });

  ipcMain.handle('agent:listModels', async (_, provider: AgentProvider) => {
    if (provider === 'antigravity') {
      try {
        const hub = await detectAntigravityHub();
        if (hub) {
          const { models, defaultModel } = await listAntigravityLsModels(hub);
          hub.defaultModel = defaultModel;
          if (models.length) return models;
        }
      } catch { /* fall back to default entry */ }
    }
    return listAgentModels(provider);
  });
  ipcMain.handle('agent:greeting', (_, provider: AgentProvider, model?: string) => generateGreeting(provider, model, binPath(provider)));

  ipcMain.handle('agent:send', async (event, opts: Omit<AgentRunOptions, 'cwd'> & { cwd?: string; robot?: { instructions: string } }) => {
    const sender = event.sender;
    let sessionId = opts.sessionId;
    const resolvedCwd = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : config.defaultCwd;
    return startAgentRun(
      {
        ...opts,
        cwd: resolvedCwd,
        permission: opts.permission ?? config.permission,
        codexDesktop: config.codexDesktop === true,
        robot: opts.robot && {
          instructions: opts.robot.instructions,
          mcpUrl: config.robotMcpUrl,
          motionMcpUrl: config.droidcoreMcpUrl,
        },
      },
      (runId, ev) => { if (ev.kind === 'session') sessionId = ev.sessionId; if (!sender.isDestroyed()) sender.send('agent:event', { runId, event: ev }); },
      binPath(opts.provider),
      opts.provider === 'codex' || opts.provider === 'claude' ? desktopInteraction(() => sessionId ? `${opts.provider}:${sessionId}` : undefined) : undefined,
      'desktop',
    );
  });

  const fromMain = (event: Electron.IpcMainInvokeEvent) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw Error('Decisions must come from Ally chat.');
  };
  const stopSelection = chatSelection.subscribe(state => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('agent:selection', state);
  });
  app.on('will-quit', stopSelection);
  ipcMain.handle('agent:getSelection', event => { fromMain(event); return chatSelection.snapshot(); });
  ipcMain.handle('agent:setSelection', (event, selected: SharedChatSelection | null, version: string) => {
    fromMain(event); return chatSelection.set(selected, version, 'desktop');
  });
  ipcMain.handle('agent:localImage', (event, source: string) => { fromMain(event); return localImage(source); });
  ipcMain.handle('agent:interactionHistory', (event, chatId: string) => {
    fromMain(event);
    if (typeof chatId !== 'string' || !CHAT_KEY_RE.test(chatId)) throw Error('Select the original chat');
    return interactions.history(chatId);
  });
  ipcMain.handle('agent:pendingInteractions', event => { fromMain(event);return interactions.list(); });
  ipcMain.handle('agent:answerInteraction', (event, chatId: string, id: string, answer: import('../watch/approvals').ApprovalAnswer) => {
    fromMain(event);
    const request = interactions.list(chatId).find(request => request.id === id);
    if (!request) throw Error('This request was already answered, cancelled or expired.');
    interactions.answer(id, answer, 'desktop'); return { accepted: true };
  });

  ipcMain.handle('agent:sessionInput', async (_, provider: AgentProvider, sessionId: string, text: string, requestId: string, mode: 'steer' | 'queue') => {
    if (!isAgentProvider(provider) || typeof sessionId !== 'string' || !sessionId || sessionId.length > 200 || typeof text !== 'string' || !text.trim() || text.length > 12000 || !/^[\w-]{1,80}$/.test(requestId) || !['steer', 'queue'].includes(mode)) throw new Error('Invalid session input');
    const bridge = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'watch-bridge.json'), 'utf8'));
    if (!bridge.enabled) throw new Error('Enable the phone/watch connection in Ally settings to send input to an external chat. Your draft is kept.');
    const chatId = `${provider}:${sessionId}`;
    const route = mode === 'steer' ? `/v1/chats/${encodeURIComponent(chatId)}/input` : '/v1/messages';
    const body = mode === 'steer' ? { text, requestId, mode } : { provider, chatId, text, requestId, queueAfterCurrent: true, permission: config.permission };
    const response = await fetch(`http://127.0.0.1:${bridge.port}${route}`, { method: 'POST', headers: { Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
    const result = await response.json() as { error?: string };
    if (!response.ok) throw new Error(result.error || 'Input was not confirmed. Your draft is kept.');
    return mode === 'steer' ? 'steered' : 'queued';
  });
  ipcMain.handle('agent:queue', (_, key: string) => messageQueue.snapshot(key));
  ipcMain.handle('agent:queueChange', (_, key: string, change: QueueChange) => messageQueue.change(key, change));
  ipcMain.handle('agent:steer', (_, runId: string, text: string, requestId: string, mode?: 'auto' | 'steer' | 'queue') => steerAgentRun(runId, text, requestId, mode));

  ipcMain.handle('agent:stopSession', (_, provider: AgentProvider, id: string) => {
    if (!isAgentProvider(provider) || typeof id !== 'string' || !id || id.length > 240) throw Error('Invalid chat');
    return stopAgentSession(`${provider}:${id}`);
  });

  ipcMain.handle('agent:stop', (_, runId: string) => stopAgentRun(runId));

  ipcMain.handle('agent:activity', event => { fromMain(event); return readAgentMonitor(); });
  ipcMain.handle('agent:runningSessions', async () => (await listRunningSessions()).filter(visibleWorkerRow));
  ipcMain.handle('agent:listSessions', async (_, provider: AgentProvider, limit?: number) => visibleSessions(provider, await (provider === 'codex' ? listCodexChats(limit) : listAgentSessionsAsync(provider, limit))));
  ipcMain.handle('agent:listSessionsPage', async (event, provider: AgentProvider, cursor?: string) => {
    fromMain(event);
    if (!isAgentProvider(provider) || (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 16000))) throw Error('Invalid chat page');
    if (provider === 'codex') { const page=await listCodexChatsPage(30,cursor); return {...page,sessions:visibleSessions(provider,page.sessions)}; }
    const offset = cursor === undefined ? 0 : Number(cursor);
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('Invalid chat page');
    const rows = await listAgentSessionsAsync(provider, offset + 31);
    return { sessions: visibleSessions(provider,rows.slice(offset, offset + 30)), nextCursor: rows.length > offset + 30 ? String(offset + 30) : undefined };
  });

  ipcMain.handle('agent:readStates', (_, keys?: string[]) => discoveryReadStates(Array.isArray(keys) ? keys.filter(key => typeof key === 'string' && CHAT_KEY_RE.test(key)) : []));
  ipcMain.handle('agent:markRead', async (_, provider: AgentProvider, id: string, revision: string) => {
    if (!isAgentProvider(provider) || typeof id !== 'string' || typeof revision !== 'string') throw new Error('Invalid read receipt');
    if (provider === 'codex') await reconcileNativeUnread(id);
    const accepted = acknowledgeUnread(provider, id, revision);
    if (accepted && provider === 'codex') acknowledgeNativeUnread(id);
    return accepted;
  });
  ipcMain.handle('agent:liveStudyReply', (event, key: string) => event.sender === getWindow()?.webContents && typeof key === 'string' ? liveStudyReplies.read(key) : null);
  const stopLiveStudy = liveStudyReplies.subscribe(reply => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('agent:liveStudyReply', reply);
  });
  app.once('will-quit', () => { stopLiveStudy(); liveStudyReplies.close(); });
  ipcMain.handle('agent:loadSession', async (_, provider: AgentProvider, id: string, revision?: string, changesOnly?: boolean) => {
    const readState = unreadState(provider, id); // Captured before loading: never acknowledge a later unseen reply.
    const snapshot = provider === 'codex' ? await loadCodexChat(id, revision) : await loadAgentSessionAsync(provider, id, revision, changesOnly === true);
    const key = `${provider}:${snapshot.sessionId ?? id}`;
    const canStop = canStopAgentSession(key);
    interruptedSessions.observe(key, snapshot.lastUserAt ?? snapshot.messages.reduce((at, m) => m.role === 'user' ? Math.max(at, m.timestamp) : at, 0));
    return { ...snapshot, canStop, interrupted: !snapshot.running && !canStop ? interruptedSessions.read(key) : undefined, readState: { ...readState, key: `${provider}:${snapshot.sessionId ?? id}` } };
  });
  const stopWatching = watchAgentSessions(provider => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('agent:sessionsChanged', provider);
  });
  app.on('will-quit', stopWatching);

  // Chats run in the Codex app use only its login; continue one stopped by a usage limit on another account.
  const limitFile = path.join(app.getPath('userData'), 'codex-app-limits.json');
  const waitFile = path.join(app.getPath('userData'), 'codex-limit-waiting.json');
  let limitIds: string[] = [];
  try { limitIds = JSON.parse(fs.readFileSync(limitFile, 'utf8')).filter((id: unknown) => typeof id === 'string'); } catch { /* first run */ }
  const stopLimitWatch = watchCodexAppLimits(path.join(sharedCodexHome(), 'sessions'), {
    latest: readLatestCodexTurn,
    autoSwitch: () => codexAccounts.autoSwitch(),
    markDefaultLimited: () => { try { codexAccounts.limited('default'); } catch { /* Observation only. */ } },
    nextReset: () => {
      const resets = Object.values(codexAccounts.snapshot().status).flatMap(status => status.windows)
        .filter(w => w.usedPercent >= 100 && Number.isFinite(w.resetsAt) && w.resetsAt! > Date.now()).map(w => w.resetsAt!);
      return resets.length ? Math.min(...resets) : undefined;
    },
    waiting: {
      load: () => {
        try {
          return (JSON.parse(fs.readFileSync(waitFile, 'utf8')) as any[]).filter(chat => chat && typeof chat.threadId === 'string' && /^[\w-]{1,200}$/.test(chat.threadId)
            && typeof chat.prompt === 'string' && chat.prompt && typeof chat.cwd === 'string' && typeof chat.title === 'string' && Number.isFinite(chat.since));
        } catch { return []; }
      },
      save: chats => { try { fs.writeFileSync(waitFile, JSON.stringify(chats)); } catch { /* Kept in memory. */ } },
    },
    handled: {
      has: id => limitIds.includes(id),
      add: id => {
        limitIds = [...limitIds.filter(other => other !== id), id].slice(-300);
        try { fs.writeFileSync(limitFile, JSON.stringify(limitIds)); } catch { /* Kept in memory. */ }
      },
    },
    notify: (id, title, text, threadId, cwd) => notifyReply({ id, kind: 'attention', title, text, session: { id: threadId, provider: 'codex', title, cwd } }),
    continueChat: turn => new Promise((resolve, reject) => {
      startAgentRun({ provider: 'codex', prompt: turn.prompt, title: turn.title, cwd: turn.cwd || config.defaultCwd, sessionId: turn.threadId, permission: config.permission, codexDesktop: config.codexDesktop === true },
        (_runId, event) => { if (event.kind === 'done') resolve(event); },
        config.codexPath, desktopInteraction(() => `codex:${turn.threadId}`), 'desktop').catch(reject);
    }),
  });
  app.on('will-quit', stopLimitWatch);

  ipcMain.handle('agent:pickFolder', async (_, current?: string) => {
    const win = getWindow();
    const options = {
      title: 'Choose the agent working folder',
      defaultPath: current || config.defaultCwd,
      properties: ['openDirectory' as const],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : result.filePaths[0];
  });

  app.on('will-quit', stopAllAgentRuns);
  app.on('will-quit', closeCodexHistory);
}
