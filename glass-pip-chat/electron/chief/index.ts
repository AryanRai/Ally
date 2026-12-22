// Wires the Chief of Staff into Ally: its store, tools over the real agent runner and approval
// broker, the live call brain, proactive updates and renderer IPC. Without Gemini credentials the
// calls simply fail to connect as before; text chat and local voice are unaffected.
import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ChiefStore } from './store.js';
import { CallRecorder, ChiefThread, chiefThread, setChiefThread } from './thread.js';
import { threadForDisplay } from './threadView.js';
import { ChiefHeartbeat, type ChiefUpdate } from './heartbeat.js';
import { ChiefToolCalls, chiefLiveSetup, contextUpdate, type ThinkingLevel } from './live.js';
import { runChiefTool, type ChiefDeps } from './tools.js';
import { interactions } from '../devices/interactions.js';
import { inviteToCall } from '../calls/callInvites.js';
import { speechSettings } from '../speech/settings.js';
import { notifyReply, onReplyNotice } from '../notifications.js';
import { setLiveCallBrain } from '../watch/liveCallSocket.js';
import { listRunningSessions, managedSessionRunId, sessionActivityText } from '../agent/runningSessions.js';
import { startAgentRun, steerAgentRun, stopAgentRun } from '../agent/runner.js';
import { desktopInteraction } from '../agent/desktopApprovals.js';
import type { AgentProvider } from '../agent/types.js';
import { chatSelection } from '../agent/selection.js';
import { meetingEngine } from '../perception/ipc.js';
import { liveRobotRuns } from '../robotWatch/index.js';

export interface ChiefSettings { enabled: boolean; proactiveAudio: boolean; thinking: ThinkingLevel; speakUpdates: boolean; video: boolean }
const DEFAULTS: ChiefSettings = { enabled: true, proactiveAudio: true, thinking: 'MEDIUM', speakUpdates: true, video: false };
const THINKING: ThinkingLevel[] = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'];

const split = (chatId: string) => { const i = chatId.indexOf(':'); return { provider: chatId.slice(0, i) as AgentProvider, id: chatId.slice(i + 1) }; };

export function registerChief(getWindow: () => BrowserWindow | null) {
  const dir = path.join(app.getPath('userData'), 'chief');
  const store = new ChiefStore(dir);
  const thread = new ChiefThread(dir);
  setChiefThread(thread);
  const settingsFile = path.join(dir, 'settings.json');
  const settings = (): ChiefSettings => { try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) }; } catch { return DEFAULTS; } };
  const chats = () => import('../chatsMcp/index.js');
  let allyTools: ChiefDeps['allyTools'] = () => [];
  let config = () => ({ defaultCwd: app.getPath('home'), permission: 'edit' } as Record<string, any>);
  void chats().then(m => { allyTools = m.allyToolDefs; config = m.allyAgentConfig as typeof config; });

  const deps: ChiefDeps = {
    store,
    allyTools: () => allyTools(),
    running: async () => (await listRunningSessions()).map(s => ({ ...s, activity: sessionActivityText(s.provider, s.id) })),
    pending: () => interactions.list(),
    openChat: () => chatSelection.snapshot().selected,
    robots: liveRobotRuns,
    meeting: {
      status: () => {
        const meeting = meetingEngine()?.status().session;
        return meeting && meeting.state !== 'stopped' ? { title: meeting.title, state: meeting.state, listening: Object.entries(meeting.capture).flatMap(([source, on]) => on ? [source] : []) } : null;
      },
      heard: minutes => meetingEngine()?.contextText(minutes * 60_000) ?? '',
      start: async () => {
        const chat = chatSelection.snapshot().selected, win = getWindow(), engine = meetingEngine();
        if (!chat?.sessionId) throw Error('Notes go into the open chat. Ask the user to open a chat that already has a message.');
        if (!engine || !win || win.isDestroyed()) throw Error('Open Ally first.');
        win.show();
        const { response } = await dialog.showMessageBox(win, { type: 'question', title: 'Ally · Meeting', message: 'Start listening to this meeting?', noLink: true,
          detail: `Ally will listen to this PC's sound and look at the screen, and write notes in “${chat.title}”. The microphone stays off. You can pause or end it at any time.`, buttons: ['Cancel', 'Start'], cancelId: 0, defaultId: 0 });
        if (response !== 1) throw Error('The user declined on the PC.');
        await engine.start({ provider: chat.provider, sessionId: chat.sessionId, title: chat.title, cwd: chat.cwd, mode: 'meeting', capture: { systemAudio: true, screen: true, microphone: false } });
        return chat.title;
      },
      set: async action => { await meetingEngine()?.[action](); },
    },
    answer: (id, answer) => interactions.answer(id, answer, 'voice'),
    delegate: task => new Promise((resolve, reject) => {
      const cfg = config();
      let chatId: string | undefined;
      // The agent's closing answer (text after its last tool call) rides back with the result, so the Chief can say it.
      let reply = '';
      const timer = setTimeout(() => reject(Error('The agent did not start within a minute. Check it in Ally.')), 60_000);
      const bin = task.provider === 'claude' ? cfg.claudePath : task.provider === 'codex' ? cfg.codexPath : undefined;
      startAgentRun({ provider: task.provider, prompt: task.prompt, title: task.title, cwd: task.cwd || cfg.defaultCwd || app.getPath('home'), permission: cfg.permission ?? 'edit' },
        (_runId, ev) => {
          const title = task.title ?? task.prompt.slice(0, 60);
          if (ev.kind === 'session' && !chatId) {
            chatId = `${task.provider}:${ev.sessionId}`; clearTimeout(timer); resolve({ chatId });
            chiefThread()?.append({ id: randomUUID().slice(0, 12), at: Date.now(), kind: 'task', chatId, title, state: 'running' });
          }
          if (ev.kind === 'tool_start') reply = '';
          if (ev.kind === 'text' && ev.phase !== 'commentary') reply = (reply + ev.text).slice(-4000);
          if (ev.kind === 'done') {
            const said = reply.replace(/\s+/g, ' ').trim().slice(-700);
            clearTimeout(timer);
            if (!chatId) reject(Error(ev.error || 'The agent ended before starting.'));
            else {
              chiefThread()?.append({ id: randomUUID().slice(0, 12), at: Date.now(), kind: 'task', chatId, title, state: ev.stopped ? 'stopped' : ev.isError ? 'failed' : 'done', endedAt: Date.now() });
              heartbeat.push({ id: `delegate-done:${chatId}:${Date.now()}`, chatId, urgent: !!ev.isError,
              text: ev.isError ? `The delegated ${task.provider} task “${task.title ?? task.prompt.slice(0, 60)}” failed: ${ev.error ?? 'unknown error'}` : `The delegated ${task.provider} task “${task.title ?? task.prompt.slice(0, 60)}” finished.${said ? ` It said: ${said}` : ''}` });
            }
          }
        }, bin, desktopInteraction(() => chatId), 'desktop').catch(error => { clearTimeout(timer); reject(error); });
    }),
    input: async (chatId, text, mode) => {
      const { provider, id } = split(chatId);
      const runId = managedSessionRunId(provider, id);
      if (!runId) throw Error('That chat is not replying in Ally right now. Use ally_send_to_chat to send it a new message.');
      return steerAgentRun(runId, text, randomUUID(), mode);
    },
    stop: chatId => { const { provider, id } = split(chatId); const runId = managedSessionRunId(provider, id); return !!runId && stopAgentRun(runId); },
  };

  const calls = new Set<(message: unknown) => void>();
  const heartbeat = new ChiefHeartbeat({
    store,
    speak: update => {
      if (!calls.size || !settings().speakUpdates) return false;
      for (const send of calls) send(contextUpdate(update.text, true));
      return true;
    },
    notify: update => {
      // Asked by typing, so there is no call to hear the answer on: it goes into the conversation
      if (update.id.startsWith('delegate-done:')) thread.append({ id: randomUUID().slice(0, 12), at: Date.now(), kind: 'message', role: 'chief', text: update.text, via: 'text', callId: 'update' });
      const notice = { id: `chief:${update.id}`, chatId: update.chatId, title: 'Ally · Join call to talk it through', text: update.text };
      notifyReply({ ...notice, kind: 'attention', joinCall: true });
      inviteToCall(notice);
    },
    describe: async check => {
      const status = await runChiefTool(deps, 'agents_status');
      const running = (status.output.running as any[] | undefined) ?? [];
      const waiting = (status.output.waitingOnUser as any[] | undefined) ?? [];
      const target = check.chatId ? running.find(r => r.chatId === check.chatId) : undefined;
      if (check.chatId) return target ? `still working — ${target.activity || target.title}` : 'that chat is not running anymore; it finished or stopped.';
      return `${running.length} agent chat${running.length === 1 ? '' : 's'} running${running.length ? ` (${running.map(r => r.title).slice(0, 4).join(', ')})` : ''}; ${waiting.length} waiting on you.`;
    },
  });
  heartbeat.start();

  // Proactive updates during a call. Outside a call, Ally's normal notifications already cover these.
  const speakOnly = (update: ChiefUpdate) => { if (calls.size && settings().speakUpdates) heartbeat.push({ ...update }); };
  onReplyNotice(notice => {
    if (notice.id.startsWith('chief:')) return;
    speakOnly({ id: `reply:${notice.id}`, chatId: notice.chatId, urgent: notice.kind === 'attention', text: `${notice.title}: ${notice.text.slice(0, 300)}` });
  });
  interactions.subscribe(event => {
    if (event.type !== 'interaction') return;
    const r = event.request;
    speakOnly({ id: `wait:${r.id}`, chatId: r.chatId, urgent: true, text: `${r.chatId.split(':')[0]} is waiting on the user: ${r.title}${r.kind === 'approval' ? ' (approval — confirm on a device)' : ''}` });
  });

  setLiveCallBrain(() => {
    const s = settings();
    if (!s.enabled) return undefined;
    let tools: ChiefToolCalls | undefined;
    let recorder: CallRecorder | undefined;
    return {
      setup: (model, voice) => chiefLiveSetup(deps, { model, voice, thinking: s.thinking, proactiveAudio: s.proactiveAudio, video: s.video }),
      handle: (event, send) => (tools ??= new ChiefToolCalls(deps, send)).handle(event),
      join: (send, device, quiet) => {
        const log = (text: string) => { if (!quiet) store.log({ kind: 'call', text }); };
        calls.add(send); recorder = new CallRecorder(thread, device); log('call started');
        return () => { calls.delete(send); recorder?.end(); recorder = undefined; log('call ended'); };
      },
      get callId() { return recorder?.callId; },
      transcript: (role, text, via) => recorder?.add(role, text, via),
      turnComplete: () => recorder?.turnComplete(),
    };
  });

  const mainOnly = (event: Electron.IpcMainInvokeEvent) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents) throw Error('Chief settings must come from Ally.');
  };
  const configured = () => !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) || !!speechSettings().project;
  const state = async () => ({ settings: settings(), soul: store.soul(), memories: store.memories(), checks: store.checks(), ledger: store.ledger(40), inCall: calls.size > 0,
    running: await deps.running().catch(() => []), waiting: interactions.list().map(r => ({ id: r.id, chatId: r.chatId, title: r.title, kind: r.kind })),
    configured: configured() });
  ipcMain.handle('chief:state', event => { mainOnly(event); return state(); });
  ipcMain.handle('chief:thread', event => { mainOnly(event); return threadForDisplay(); });
  ipcMain.handle('chief:canTalk', event => { mainOnly(event); return settings().enabled && configured(); });
  ipcMain.handle('chief:setSoul', (event, text: string) => { mainOnly(event); store.setSoul(text); return state(); });
  ipcMain.handle('chief:remember', (event, text: string) => { mainOnly(event); store.remember(text); return state(); });
  ipcMain.handle('chief:forget', (event, id: string) => { mainOnly(event); store.forget(String(id)); return state(); });
  ipcMain.handle('chief:cancelCheck', (event, id: string) => { mainOnly(event); store.cancel(String(id)); return state(); });
  ipcMain.handle('chief:setSettings', (event, patch: Partial<ChiefSettings>) => {
    mainOnly(event);
    const next = { ...settings() };
    for (const key of ['enabled', 'proactiveAudio', 'speakUpdates', 'video'] as const) if (typeof patch?.[key] === 'boolean') next[key] = patch[key]!;
    if (THINKING.includes(patch?.thinking as ThinkingLevel)) next.thinking = patch.thinking!;
    fs.writeFileSync(settingsFile, JSON.stringify(next, null, 2));
    return state();
  });
  return { store, heartbeat, deps };
}
