import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AgentProvider } from './agent/types';

// Define the API that will be exposed to the renderer
const pipAPI = {
  show: () => ipcRenderer.send('pip:show'),
  hide: () => ipcRenderer.send('pip:hide'),
  toggle: () => ipcRenderer.send('pip:toggle'),
  minimize: () => ipcRenderer.send('pip:minimize'),
  close: () => ipcRenderer.send('pip:close'),
  
  // Window resizing
  resizeWindow: (width: number, height: number, mode?: 'collapsed' | 'expanded') => ipcRenderer.send('window:resize', { width, height, mode }),
  getWindowSize: () => ipcRenderer.invoke('window:get-size'),
  captureQueryScreen: () => ipcRenderer.invoke('context:query-screen'),
  // Composer attachments: pick, describe dropped files, store pasted bytes
  attachments: {
    pick: (images?: boolean) => ipcRenderer.invoke('attachments:pick', !!images),
    fromFile: (file: File) => { const p = webUtils.getPathForFile(file); return p ? ipcRenderer.invoke('attachments:describe', p) : Promise.reject(Error('No file path')); },
    save: (name: string, bytes: Uint8Array) => ipcRenderer.invoke('attachments:save', name, bytes),
  },
  onManualResize: (callback: (size: { width: number; height: number }) => void) => {
    const handler = (_: unknown, size: { width: number; height: number }) => callback(size);
    ipcRenderer.on('window:manual-resize', handler);
    return () => ipcRenderer.removeListener('window:manual-resize', handler);
  },
  openLocalDocument: (file: string) => ipcRenderer.invoke('document:open', file),
  readVisualization: (file: string) => ipcRenderer.invoke('document:visualization', file),
  
  // Listen for resize completion
  onResizeComplete: (callback: (size: { width: number; height: number }) => void) => {
    const handler = (_: any, size: { width: number; height: number }) => callback(size);
    ipcRenderer.on('window:resize-complete', handler);
    return () => ipcRenderer.removeListener('window:resize-complete', handler);
  },
  
  // Listen for focus input event
  onFocusInput: (callback: () => void) => {
    ipcRenderer.on('focus-input', callback);
    return () => ipcRenderer.removeListener('focus-input', callback);
  },
  onSurfaceFloat: (callback: (id: number) => void) => {
    const handler = (_: unknown, id: number) => callback(id);
    ipcRenderer.on('surface:float', handler);
    return () => ipcRenderer.removeListener('surface:float', handler);
  },
  surfaceReady: (id: number) => ipcRenderer.send('surface:ready', id),
  surfacePreview: (value: unknown) => ipcRenderer.send('surface:preview', value),
    onHandoff: (callback: (value: import('./devices/handoffPresentation.js').HandoffVisual | null) => void) => {
      const handler=(_:unknown,value:import('./devices/handoffPresentation.js').HandoffVisual|null)=>callback(value);
      ipcRenderer.on('surface:handoff',handler);return()=>{ipcRenderer.removeListener('surface:handoff',handler);};
    },
  nativeSettings: (change?: { key: string; value: string | number | boolean }) => ipcRenderer.invoke('surface:native-settings', change),

  // Get platform info
  getPlatform: () => ipcRenderer.invoke('system:get-platform'),
  
  // Context monitoring
  getClipboard: () => ipcRenderer.invoke('context:get-clipboard'),
  getSelectedText: () => ipcRenderer.invoke('context:get-selected-text'),
  startContextMonitoring: () => ipcRenderer.send('context:start-monitoring'),
  stopContextMonitoring: () => ipcRenderer.send('context:stop-monitoring'),
  
  // Listen for clipboard changes
  onClipboardChanged: (callback: (data: { text: string; timestamp: number }) => void) => {
    const handler = (_: any, data: { text: string; timestamp: number }) => callback(data);
    ipcRenderer.on('context:clipboard-changed', handler);
    return () => ipcRenderer.removeListener('context:clipboard-changed', handler);
  },
  
  // Theme management
  getTheme: () => ipcRenderer.invoke('theme:get'),
  setTheme: (theme: 'light' | 'dark') => ipcRenderer.send('theme:set', theme),
  onThemeChanged: (callback: (theme: 'light' | 'dark') => void) => {
    const handler = (_: any, theme: 'light' | 'dark') => callback(theme);
    ipcRenderer.on('theme:changed', handler);
    return () => ipcRenderer.removeListener('theme:changed', handler);
  },

  // Speech: audio capture remains explicit in the renderer; credentials stay in main.
  speech: {
    outputMute: () => ipcRenderer.invoke('speech:outputMute'),
    setOutputMute: (muted: boolean) => ipcRenderer.invoke('speech:setOutputMute', muted),
    onOutputMute: (callback: (value: { muted: boolean }) => void) => {
      const handler = (_: unknown, value: { muted: boolean }) => callback(value);
      ipcRenderer.on('speech:outputMute', handler);
      return () => ipcRenderer.removeListener('speech:outputMute', handler);
    },
    settings: () => ipcRenderer.invoke('speech:settings'),
    saveSettings: (patch: unknown) => ipcRenderer.invoke('speech:saveSettings', patch),
    liveStart: (id: string) => ipcRenderer.send('speech:liveStart', id),
    liveAudio: (id: string, bytes: Uint8Array) => ipcRenderer.send('speech:liveAudio', id, bytes),
    liveEnd: (id: string, cancel = false) => ipcRenderer.send('speech:liveEnd', id, cancel),
    streamVoice: (id: string, text: string, name?: string) => ipcRenderer.invoke('speech:streamVoice', id, text, name),
    streamCancel: () => ipcRenderer.send('speech:streamCancel'),
    onLiveEvent: (callback: (event: unknown) => void) => {
      const handler = (_: unknown, event: unknown) => callback(event);
      ipcRenderer.on('speech:liveEvent', handler);
      return () => ipcRenderer.removeListener('speech:liveEvent', handler);
    },
    connect: () => ipcRenderer.invoke('speech:connect'),
    getStatus: () => ipcRenderer.invoke('speech:getStatus'),
    voices: () => ipcRenderer.invoke('speech:voices'),
    cloudVoices: () => ipcRenderer.invoke('speech:cloudVoices'),
    transcribe: (bytes: Uint8Array) => ipcRenderer.invoke('speech:transcribe', bytes),
    synthesize: (text: string, options?: { voice?: string; rate?: number; volume?: number; engine?: 'local' | 'google'; cloudVoice?: string }) => ipcRenderer.invoke('speech:synthesize', text, options),
    cancel: () => ipcRenderer.invoke('speech:cancel'),
  },

  // Listen for speech toggle event
  notifyReply: (notice: unknown) => ipcRenderer.send('reply:notify', notice),
  onReplyOpen: (callback: (notice: any) => void) => {
    const handler = (_: unknown, notice: any) => callback(notice);
    ipcRenderer.on('reply:open', handler);
    return () => ipcRenderer.removeListener('reply:open', handler);
  },
  onToggleSpeech: (callback: () => void) => {
    ipcRenderer.on('toggle-speech', callback);
    return () => ipcRenderer.removeListener('toggle-speech', callback);
  },

  // Global hotkey events from the main process (see SHORTCUTS in main.ts)
  onShortcut: (callback: (event: 'focus-main-input' | 'show-collapsed-and-focus-quick' | 'toggle-collapse' | 'cycle-size' | 'toggle-context') => void) => {
    const events = ['focus-main-input', 'show-collapsed-and-focus-quick', 'toggle-collapse', 'cycle-size', 'toggle-context'] as const;
    const handlers = events.map(name => {
      const handler = () => callback(name);
      ipcRenderer.on(name, handler);
      return [name, handler] as const;
    });
    return () => handlers.forEach(([name, handler]) => ipcRenderer.removeListener(name, handler));
  },


  // Global cursor feed for the robot's eyes
  watchCursor: (on: boolean) => ipcRenderer.send('cursor:watch', on),
  onCursorMoved: (callback: (pos: { x: number; y: number }) => void) => {
    const handler = (_: any, pos: { x: number; y: number }) => callback(pos);
    ipcRenderer.on('cursor:moved', handler);
    return () => ipcRenderer.removeListener('cursor:moved', handler);
  },

  // Circle to Ask (overlay page + the chat window that receives the result)
  circle: {
    selectionState: () => ipcRenderer.invoke('circle:selection-state'),
    selectionAction: (action: string) => ipcRenderer.invoke('circle:selection-action', action),
    onSelection: (callback: (state: unknown) => void) => {
      const handler = (_event: unknown, state: unknown) => callback(state);
      ipcRenderer.on('circle:selection', handler);
      return () => ipcRenderer.removeListener('circle:selection', handler);
    },
    start: () => ipcRenderer.invoke('circle:start'),
    setChat: (chatId?: string, title?: string) => ipcRenderer.invoke('circle:chat', chatId, title),
    getShot: () => ipcRenderer.invoke('circle:getShot'),
    context: () => ipcRenderer.invoke('circle:context'),
    submit: (payload: import('./capture/types').CircleSubmit) =>
      ipcRenderer.invoke('circle:submit', payload),
    cancel: () => ipcRenderer.invoke('circle:cancel'),
    onAsk: (callback: (ask: import('./capture/types').CircleAsk) => void) => {
      const handler = (_: any, ask: import('./capture/types').CircleAsk) => callback(ask);
      ipcRenderer.on('circle:ask', handler);
      return () => ipcRenderer.removeListener('circle:ask', handler);
    },
  },

  tutor: {
    study: (id: string, words: string) => ipcRenderer.invoke('tutor:study', id, words),
    manimClips: (jobId: string): Promise<{ id: string; title: string; state: string; ready: boolean; duration?: number }[]> => ipcRenderer.invoke('tutor:manim-clips', jobId),
    manimClip: (jobId: string, stepId: string): Promise<Uint8Array> => ipcRenderer.invoke('tutor:manim-clip', jobId, stepId),
    action: (id: string, action: import('./visualTutor/types').TutorAction) => ipcRenderer.invoke('tutor:action', id, action),
    show: (id: string, point?: { x: number; y: number }) => ipcRenderer.invoke('tutor:show', id, point),
    start: (chatId: string, displayId?: number, circleCaptureId?: string) => ipcRenderer.invoke('tutor:start', chatId, displayId, circleCaptureId),
    displays: () => ipcRenderer.invoke('tutor:displays'),
    state: () => ipcRenderer.invoke('tutor:state'),
    end: (id: string) => ipcRenderer.invoke('tutor:end', id),
    onChanged: (callback: (board: unknown) => void) => {
      const handler = (_: unknown, board: unknown) => callback(board);
      ipcRenderer.on('tutor:changed', handler);
      return () => ipcRenderer.removeListener('tutor:changed', handler);
    },
  },

  // Chief of Staff: persona, memory, checks and settings (files under userData/chief)
  look: {
    publish: (look: unknown) => ipcRenderer.invoke('look:publish', look) as Promise<boolean>,
    saved: () => ipcRenderer.invoke('look:saved') as Promise<unknown>,
    save: (look: unknown) => ipcRenderer.invoke('look:save', look) as Promise<boolean>,
    devices: () => ipcRenderer.invoke('devices:connected') as Promise<{ kind: 'phone' | 'watch' }[]>,
    material: (m: 'acrylic' | 'mica') => ipcRenderer.invoke('look:material', m) as Promise<boolean>,
  },
  chief: {
    state: () => ipcRenderer.invoke('chief:state'),
    thread: () => ipcRenderer.invoke('chief:thread'),
    canTalk: () => ipcRenderer.invoke('chief:canTalk'),
    setSoul: (text: string) => ipcRenderer.invoke('chief:setSoul', text),
    remember: (text: string) => ipcRenderer.invoke('chief:remember', text),
    forget: (id: string) => ipcRenderer.invoke('chief:forget', id),
    cancelCheck: (id: string) => ipcRenderer.invoke('chief:cancelCheck', id),
    setSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke('chief:setSettings', patch),
    onJoinCall: (callback: (target: { chatId?: string }) => void) => {
      const handler = (_: unknown, target: { chatId?: string }) => callback(target);
      ipcRenderer.on('chief:join-call', handler);
      return () => ipcRenderer.removeListener('chief:join-call', handler);
    },
  },

  // Live calls (Gemini Live via the main process; one call across desktop, phone and watch)
  call: {
    start: () => ipcRenderer.invoke('call:start'),
    end: () => ipcRenderer.invoke('call:end'),
    text: (line: string) => ipcRenderer.invoke('call:text', line),
    onTyped: (callback: (event: { type: string; [key: string]: unknown }) => void) => {
      const handler = (_: unknown, event: { type: string }) => callback(event);
      ipcRenderer.on('call:typed', handler);
      return () => ipcRenderer.removeListener('call:typed', handler);
    },
    audio: (pcm: Uint8Array) => ipcRenderer.send('call:audio', pcm),
    image: (jpeg: Uint8Array) => ipcRenderer.send('call:image', jpeg),
    onEvent: (callback: (event: { type: string; [key: string]: unknown }) => void) => {
      const handler = (_: unknown, event: { type: string }) => callback(event);
      ipcRenderer.on('call:event', handler);
      return () => ipcRenderer.removeListener('call:event', handler);
    },
    onAudio: (callback: (pcm: Uint8Array) => void) => {
      const handler = (_: unknown, pcm: Uint8Array) => callback(pcm);
      ipcRenderer.on('call:audio', handler);
      return () => ipcRenderer.removeListener('call:audio', handler);
    },
    onState: (callback: (state: { active: boolean; device?: 'phone' | 'watch' | 'desktop' }) => void) => {
      const handler = (_: unknown, state: { active: boolean; device?: 'phone' | 'watch' | 'desktop' }) => callback(state);
      ipcRenderer.on('call:state', handler);
      return () => ipcRenderer.removeListener('call:state', handler);
    },
  },

  // Claude Code / Codex agent backends
  agent: {
    queue: (key: string) => ipcRenderer.invoke('agent:queue', key),
    queueChange: (key: string, change: import('./agent/messageQueueTypes.js').QueueChange) => ipcRenderer.invoke('agent:queueChange', key, change),
    status: () => ipcRenderer.invoke('agent:status'),
    codexAccounts: {
      list: () => ipcRenderer.invoke('codex-accounts:list'),
      add: (label: string) => ipcRenderer.invoke('codex-accounts:add', label),
      select: (id: string) => ipcRenderer.invoke('codex-accounts:select', id),
      remove: (id: string) => ipcRenderer.invoke('codex-accounts:remove', id),
      check: (id: string) => ipcRenderer.invoke('codex-accounts:check', id),
      autoSwitch: (on: boolean) => ipcRenderer.invoke('codex-accounts:autoSwitch', on),
      login: (id: string) => ipcRenderer.invoke('codex-accounts:login', id),
      cancelLogin: () => ipcRenderer.invoke('codex-accounts:cancelLogin'),
    },
    claudeAccounts: {
      list: () => ipcRenderer.invoke('claude-accounts:list'),
      add: (label: string) => ipcRenderer.invoke('claude-accounts:add', label),
      select: (id: string) => ipcRenderer.invoke('claude-accounts:select', id),
      remove: (id: string) => ipcRenderer.invoke('claude-accounts:remove', id),
      check: (id: string) => ipcRenderer.invoke('claude-accounts:check', id),
      autoSwitch: (on: boolean) => ipcRenderer.invoke('claude-accounts:autoSwitch', on),
      login: (id: string) => ipcRenderer.invoke('claude-accounts:login', id),
      onChanged: (cb: (snapshot: unknown) => void) => {
        const handler = (_: unknown, snapshot: unknown) => cb(snapshot);
        ipcRenderer.on('claude-accounts:changed', handler);
        return () => ipcRenderer.removeListener('claude-accounts:changed', handler);
      },
    },
    getConfig: () => ipcRenderer.invoke('agent:getConfig'),
    updateConfig: (patch: Record<string, unknown>) => ipcRenderer.invoke('agent:updateConfig', patch),
    listModels: (provider: 'claude' | 'codex') => ipcRenderer.invoke('agent:listModels', provider),
    greeting: (provider: 'claude' | 'codex', model: string) => ipcRenderer.invoke('agent:greeting', provider, model),
    send: (opts: Record<string, unknown>) => ipcRenderer.invoke('agent:send', opts),
    localImage: (source: string) => ipcRenderer.invoke('agent:localImage', source),
    interactionHistory: (chatId: string) => ipcRenderer.invoke('agent:interactionHistory', chatId),
    pendingInteractions: () => ipcRenderer.invoke('agent:pendingInteractions'),
    answerInteraction: (chatId: string, id: string, answer: import('./watch/approvals').ApprovalAnswer) => ipcRenderer.invoke('agent:answerInteraction', chatId, id, answer),
    onInteractionsChanged: (callback: () => void) => {
      const handler = () => callback(); ipcRenderer.on('agent:interactionsChanged', handler);
      return () => ipcRenderer.removeListener('agent:interactionsChanged', handler);
    },
    sessionInput: (provider: AgentProvider, sessionId: string, text: string, requestId: string, mode: 'steer' | 'queue') => ipcRenderer.invoke('agent:sessionInput', provider, sessionId, text, requestId, mode),
    steer: (runId: string, text: string, requestId: string, mode?: 'auto' | 'steer' | 'queue') => ipcRenderer.invoke('agent:steer', runId, text, requestId, mode),
    stopSession: (provider: AgentProvider, id: string) => ipcRenderer.invoke('agent:stopSession', provider, id),
    stop: (runId: string) => ipcRenderer.invoke('agent:stop', runId),
    activity: () => ipcRenderer.invoke('agent:activity'),
    runningSessions: () => ipcRenderer.invoke('agent:runningSessions'),
    listSessions: (provider: 'claude' | 'codex', limit?: number) => ipcRenderer.invoke('agent:listSessions', provider, limit),
    listSessionsPage: (provider: 'claude' | 'codex', cursor?: string) => ipcRenderer.invoke('agent:listSessionsPage', provider, cursor),
    getSelection: () => ipcRenderer.invoke('agent:getSelection'),
    setSelection: (selected: import('./agent/selection').SharedChatSelection | null, version: string) => ipcRenderer.invoke('agent:setSelection', selected, version),
    onSelection: (callback: (state: import('./agent/selection').SelectionSnapshot) => void) => {
      const handler = (_: unknown, state: import('./agent/selection').SelectionSnapshot) => callback(state);
      ipcRenderer.on('agent:selection', handler);
      return () => { ipcRenderer.removeListener('agent:selection', handler); };
    },
    loadSession: (provider: 'claude' | 'codex', id: string, revision?: string, changesOnly?: boolean) => ipcRenderer.invoke('agent:loadSession', provider, id, revision, changesOnly),
    liveStudyReply: (key: string) => ipcRenderer.invoke('agent:liveStudyReply', key),
    onLiveStudyReply: (callback: (reply: import('./watch/liveStudyReply').LiveStudyReply) => void) => {
      const handler = (_: unknown, reply: import('./watch/liveStudyReply').LiveStudyReply) => callback(reply);
      ipcRenderer.on('agent:liveStudyReply', handler);
      return () => ipcRenderer.removeListener('agent:liveStudyReply', handler);
    },
    readStates: (keys?: string[]) => ipcRenderer.invoke('agent:readStates', keys),
    markRead: (provider: 'claude' | 'codex', id: string, revision: string) => ipcRenderer.invoke('agent:markRead', provider, id, revision),
    onSessionsChanged: (callback: (provider: 'claude' | 'codex') => void) => {
      const handler = (_: any, provider: 'claude' | 'codex') => callback(provider);
      ipcRenderer.on('agent:sessionsChanged', handler);
      return () => ipcRenderer.removeListener('agent:sessionsChanged', handler);
    },
    pickFolder: (current?: string) => ipcRenderer.invoke('agent:pickFolder', current),
    // Claude Code sign-in (drives `claude auth login`)
    claudeAccount: () => ipcRenderer.invoke('claude:account'),
    claudeLogin: {
      start: () => ipcRenderer.invoke('claude:loginStart'),
      onEvent: (callback: (event: any) => void) => {
        const handler = (_: any, event: any) => callback(event);
        ipcRenderer.on('claude:loginEvent', handler);
        return () => ipcRenderer.removeListener('claude:loginEvent', handler);
      },
    },
    onEvent: (callback: (data: { runId: string; event: any }) => void) => {
      const handler = (_: any, data: { runId: string; event: any }) => callback(data);
      ipcRenderer.on('agent:event', handler);
      return () => ipcRenderer.removeListener('agent:event', handler);
    },
  },

  // Recorded (later live) robot runs: what the robot does and why
  robotWatch: {
    list: () => ipcRenderer.invoke('robotWatch:list'),
    chooseFolder: () => ipcRenderer.invoke('robotWatch:chooseFolder'),
    open: (id: string) => ipcRenderer.invoke('robotWatch:open', id),
    video: (id: string) => ipcRenderer.invoke('robotWatch:video', id),
    live: () => ipcRenderer.invoke('robotWatch:live'),
    more: (id: string, offset: number) => ipcRenderer.invoke('robotWatch:more', id, offset),
    picture: (id: string, shown?: number) => ipcRenderer.invoke('robotWatch:picture', id, shown),
    clips: (id: string, after: number) => ipcRenderer.invoke('robotWatch:clips', id, after),
    onShow: (callback: (id: string) => void) => {
      const handler = (_: unknown, id: string) => callback(id);
      ipcRenderer.on('robotWatch:show', handler);
      return () => { ipcRenderer.removeListener('robotWatch:show', handler); };
    },
  },
  // ally-chats MCP server: cross-chat find / read / forward for every agent
  freefall: process.platform === 'win32' ? {
    status: () => ipcRenderer.invoke('freefall:status'),
    start: (task:unknown) => ipcRenderer.invoke('freefall:start',task),
    stop: (id:string) => ipcRenderer.invoke('freefall:stop',id),
  } : undefined,
  chatsMcp: {
    status: () => ipcRenderer.invoke('chatsMcp:status'),
    appStatus: () => ipcRenderer.invoke('chatsMcp:appStatus'),
    cloudStatus: () => ipcRenderer.invoke('chatsMcp:cloudStatus'),
    setCloudEnabled: (enabled: boolean) => ipcRenderer.invoke('chatsMcp:setCloudEnabled', enabled),
    addToApps: () => ipcRenderer.invoke('chatsMcp:addToApps'),
    removeFromApps: () => ipcRenderer.invoke('chatsMcp:removeFromApps'),
    search: (query: string) => ipcRenderer.invoke('chatsMcp:search', String(query).slice(0, 200)),
    onOpenChat: (callback: (req: { provider: 'claude' | 'codex'; sessionId: string; title: string; cwd?: string }) => void) => {
      const handler = (_: any, req: any) => callback(req);
      ipcRenderer.on('chats:open', handler);
      return () => ipcRenderer.removeListener('chats:open', handler);
    },
  },

  // Realtime perception sessions (electron/perception)
  perception: {
    status: () => ipcRenderer.invoke('perception:status'),
    cards: () => ipcRenderer.invoke('perception:cards'),
    recent: (ms: number) => ipcRenderer.invoke('perception:recent', ms),
    context: (ms?: number) => ipcRenderer.invoke('perception:context', ms),
    start: (opts: Record<string, unknown>) => ipcRenderer.invoke('perception:start', opts),
    pause: () => ipcRenderer.invoke('perception:pause'),
    resume: () => ipcRenderer.invoke('perception:resume'),
    stop: () => ipcRenderer.invoke('perception:stop'),
    setMode: (mode: string) => ipcRenderer.invoke('perception:setMode', mode),
    setCapture: (patch: Record<string, boolean>) => ipcRenderer.invoke('perception:setCapture', patch),
    setQuiet: (quiet: boolean) => ipcRenderer.invoke('perception:setQuiet', quiet),
    fork: () => ipcRenderer.invoke('perception:fork'),
    ask: (question: string, contextMs?: number) => ipcRenderer.invoke('perception:ask', question, contextMs),
    stopTurn: () => ipcRenderer.invoke('perception:stopTurn'),
    dismiss: (id: string) => ipcRenderer.invoke('perception:dismiss', id),
    getSettings: () => ipcRenderer.invoke('perception:getSettings'),
    updateSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke('perception:updateSettings', patch),
    audioBegin: (source: string, id: string) => ipcRenderer.send('perception:audioBegin', source, id),
    audioChunk: (id: string, pcm: ArrayBuffer) => ipcRenderer.send('perception:audioChunk', id, pcm),
    audioEnd: (source: string, id: string) => ipcRenderer.send('perception:audioEnd', source, id),
    audioError: (source: string, message: string) => ipcRenderer.send('perception:audioError', source, message),
    onEvent: (callback: (push: any) => void) => {
      const handler = (_: any, push: any) => callback(push);
      ipcRenderer.on('perception:event', handler);
      return () => ipcRenderer.removeListener('perception:event', handler);
    },
  },
};

// Expose the API to the renderer process
contextBridge.exposeInMainWorld('pip', pipAPI);

// Add type declarations for TypeScript
export type PipAPI = typeof pipAPI;
