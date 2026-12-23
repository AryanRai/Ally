type ChiefState = { settings: import('../../electron/chief/index').ChiefSettings; soul: string; memories: import('../../electron/chief/store').MemoryEntry[]; checks: import('../../electron/chief/store').ScheduledCheck[]; ledger: import('../../electron/chief/store').LedgerEntry[]; inCall: boolean; running: { provider: string; id: string; title?: string; cwd?: string; activity?: string }[]; waiting: { id: string; chatId: string; title: string; kind: string }[]; configured: boolean };
type CallDevice = 'phone' | 'watch' | 'desktop';
type ChatAttachment = import('../../electron/ipc/attachments').ChatAttachment;
import type { AgentProvider, AgentPermission, AgentConfig, AgentModel, AgentSessionSummary, AgentEvent } from './agent';

export interface PipAPI {
  show: () => void;
  hide: () => void;
  toggle: () => void;
  minimize: () => void;
  close: () => void;
  
  // Window resizing
  resizeWindow: (width: number, height: number, mode?: 'collapsed' | 'expanded') => void;
  getWindowSize: () => Promise<{ width: number; height: number }>;
  captureQueryScreen?: () => Promise<{ path: string; thumbnail: string }>;
  attachments?: {
    pick: (images?: boolean) => Promise<ChatAttachment[]>;
    fromFile: (file: File) => Promise<ChatAttachment>;
    save: (name: string, bytes: Uint8Array) => Promise<ChatAttachment>;
  };
  onManualResize?: (callback: (size: { width: number; height: number }) => void) => () => void;
  openLocalDocument?: (file: string) => Promise<void>;
  readVisualization?: (file: string) => Promise<string>;
  
  // Listen for focus input event
  onFocusInput: (callback: () => void) => () => void;
  
  // Listen for resize completion
  onResizeComplete?: (callback: (size: { width: number; height: number }) => void) => () => void;
  
  // Get platform info
  getPlatform: () => Promise<string>;
  
  // Context monitoring
  getClipboard: () => Promise<string>;
  getSelectedText: () => Promise<string>;
  startContextMonitoring: () => void;
  stopContextMonitoring: () => void;
  onClipboardChanged: (callback: (data: { text: string; timestamp: number }) => void) => () => void;
  
  // Theme management
  getTheme: () => Promise<'light' | 'dark'>;
  setTheme: (theme: 'light' | 'dark') => void;
  onThemeChanged: (callback: (theme: 'light' | 'dark') => void) => () => void;

  // Speech service
  speech: {
    outputMute: () => Promise<{ muted: boolean }>;
    setOutputMute: (muted: boolean) => Promise<{ muted: boolean }>;
    onOutputMute: (callback: (value: { muted: boolean }) => void) => () => void;
    settings: () => Promise<import('../../electron/speech/settings').SpeechSettings>;
    saveSettings: (patch: Partial<import('../../electron/speech/settings').SpeechSettings>) => Promise<import('../../electron/speech/settings').SpeechSettings>;
    liveStart: (id: string) => void;
    liveAudio: (id: string, bytes: Uint8Array) => void;
    liveEnd: (id: string, cancel?: boolean) => void;
    streamVoice: (id: string, text: string, name?: string) => Promise<{ success: boolean; error?: string }>;
    streamCancel: () => void;
    onLiveEvent: (callback: (event: import('../../electron/speech/streaming').SpeechEvent) => void) => () => void;
    connect: () => Promise<{ success: boolean; error?: string }>;
    getStatus: () => Promise<{ ready: boolean; state: string; backend?: string; model?: string; error?: string }>;
    voices: () => Promise<{ success: boolean; voices?: string[]; error?: string }>;
    cloudVoices: () => Promise<{ success: boolean; voices?: Array<{ name: string; languageCodes: string[] }>; error?: string }>;
    transcribe: (bytes: Uint8Array) => Promise<{ success: boolean; text?: string; error?: string; status?: number }>;
    synthesize: (text: string, options?: { voice?: string; rate?: number; volume?: number; engine?: 'local' | 'google' | 'gemini'; cloudVoice?: string }) => Promise<{ success: boolean; audio_data?: string; error?: string; warning?: string; provider?: string }>;
    cancel: () => Promise<{ success: boolean }>;
  };

  // Speech toggle event
  notifyReply: (notice: import('../../electron/notifications').ReplyNotice) => void;
  onReplyOpen: (callback: (notice: { chatId?: string; session?: AgentSessionSummary }) => void) => () => void;
  onToggleSpeech: (callback: () => void) => () => void;

  // Global hotkey events from the main process
  onShortcut: (callback: (event: 'focus-main-input' | 'show-collapsed-and-focus-quick' | 'toggle-collapse' | 'cycle-size' | 'toggle-context') => void) => () => void;
  onSurfaceFloat?: (callback: (id: number) => void) => () => void;
  onHandoff?: (callback: (value: import('../../electron/devices/handoffPresentation').HandoffVisual | null) => void) => () => void;
  surfaceReady?: (id: number) => void;
  /** Mirrors the pill's live reply (or null to clear) and greeting into the docked notch. */
  /** Reads (or changes one of) the native notch's shared preferences; null when the notch is not connected. */
  nativeSettings?: (change?: { key: string; value: string | number | boolean }) => Promise<Record<string, unknown> | null>;
  surfacePreview?: (value:{ preview?: { question: string; answer: string; thinking: boolean; done: boolean } | null; greeting?: string }) => void;

  // Robot eyes
  /** Start/stop the global cursor feed (window-relative coordinates) */
  watchCursor: (on: boolean) => void;
  onCursorMoved: (callback: (pos: { x: number; y: number }) => void) => () => void;

  // Circle to Ask
  circle: {
    selectionState: () => Promise<import('../../electron/capture/types').CircleSelectionState>;
    selectionAction: (action: import('../../electron/capture/types').CircleSelectionAction) => Promise<void>;
    onSelection: (callback: (state: import('../../electron/capture/types').CircleSelectionState) => void) => () => void;
    updateSelection: (state: import('../../electron/capture/types').CircleSelectionState) => Promise<void>;
    onSelectionAction: (callback: (action: import('../../electron/capture/types').CircleSelectionAction) => void) => () => void;
    start: () => Promise<void>;
    setChat: (chatId?: string, title?: string) => Promise<void>;
    /** Frozen screenshot for the overlay page (PNG data URL) */
    getShot: () => Promise<string | null>;
    context: () => Promise<import('../../electron/capture/types').CircleContext | null>;
    /** `rect` in overlay CSS pixels; omit to send the whole screen */
    submit: (payload: import('../../electron/capture/types').CircleSubmit) => Promise<void>;
    cancel: () => Promise<void>;
    onAsk: (callback: (ask: import('../../electron/capture/types').CircleAsk) => void) => () => void;
  };

  tutor: Pick<import('../../electron/visualTutor/types').VisualTutorApi, 'start' | 'study' | 'displays' | 'state' | 'end' | 'show' | 'action' | 'onChanged' | 'manimClips' | 'manimClip'>;

  /** Publishes the device-shared look (orb, palette, halo glow) to phone and watch. */
  look?: { publish: (look: unknown) => Promise<boolean>; saved?: () => Promise<unknown>; save?: (look: unknown) => Promise<boolean>; devices?: () => Promise<{ kind: 'phone' | 'watch' }[]>; material?: (m: 'acrylic' | 'mica') => Promise<boolean> };

  // Claude Code / Codex agent backends
  chief?: {
    state: () => Promise<ChiefState>;
    /** The Chief's one ongoing conversation, shared with phone and watch */
    thread: () => Promise<import('../../electron/chief/thread').ThreadEntry[]>;
    /** Live calls are set up and the Chief is switched on */
    canTalk: () => Promise<boolean>;
    setSoul: (text: string) => Promise<ChiefState>;
    remember: (text: string) => Promise<ChiefState>;
    forget: (id: string) => Promise<ChiefState>;
    cancelCheck: (id: string) => Promise<ChiefState>;
    setSettings: (patch: Partial<import('../../electron/chief/index').ChiefSettings>) => Promise<ChiefState>;
    onJoinCall: (callback: (target: { chatId?: string }) => void) => () => void;
  };
  call?: {
    start: () => Promise<boolean>;
    end: () => Promise<void>;
    /** Type to Ally: into the running call, or as a quiet session of its own */
    text: (line: string) => Promise<void>;
    onTyped: (callback: (event: { type: string; [key: string]: unknown }) => void) => () => void;
    audio: (pcm: Uint8Array) => void;
    image: (jpeg: Uint8Array) => void;
    onEvent: (callback: (event: { type: string; [key: string]: unknown }) => void) => () => void;
    onAudio: (callback: (pcm: Uint8Array) => void) => () => void;
    onState: (callback: (state: { active: boolean; device?: CallDevice }) => void) => () => void;
  };
  agent: {
    queue: (key: string) => Promise<import('../../electron/agent/messageQueueTypes').QueueSnapshot>;
    queueChange: (key: string, change: import('../../electron/agent/messageQueueTypes').QueueChange) => Promise<import('../../electron/agent/messageQueueTypes').QueueSnapshot>;
    status: () => Promise<Record<AgentProvider, { available: boolean; path: string | null }>>;
    claudeAccounts: {
      list: () => Promise<import('../../electron/agent/claudeAccounts').ClaudeAccountsSnapshot>;
      add: (label: string) => Promise<import('../../electron/agent/claudeAccounts').ClaudeAccountsSnapshot>;
      select: (id: string) => Promise<import('../../electron/agent/claudeAccounts').ClaudeAccountsSnapshot>;
      remove: (id: string) => Promise<import('../../electron/agent/claudeAccounts').ClaudeAccountsSnapshot>;
      check: (id: string) => Promise<import('../../electron/agent/claudeAccounts').ClaudeAccountsSnapshot>;
      autoSwitch: (on: boolean) => Promise<import('../../electron/agent/claudeAccounts').ClaudeAccountsSnapshot>;
      login: (id: string) => Promise<import('../../electron/agent/claudeAccounts').ClaudeAccountsSnapshot>;
      onChanged: (cb: (snapshot: import('../../electron/agent/claudeAccounts').ClaudeAccountsSnapshot) => void) => () => void;
    };
    codexAccounts: {
      list: () => Promise<import('../../electron/agent/codexAccounts').CodexAccountsSnapshot>;
      add: (label: string) => Promise<import('../../electron/agent/codexAccounts').CodexAccountsSnapshot>;
      select: (id: string) => Promise<import('../../electron/agent/codexAccounts').CodexAccountsSnapshot>;
      remove: (id: string) => Promise<import('../../electron/agent/codexAccounts').CodexAccountsSnapshot>;
      check: (id: string) => Promise<import('../../electron/agent/codexAccounts').CodexAccountsSnapshot>;
      autoSwitch: (on: boolean) => Promise<import('../../electron/agent/codexAccounts').CodexAccountsSnapshot>;
      login: (id: string) => Promise<import('../../electron/agent/codexAccounts').CodexAccountsSnapshot>;
      cancelLogin: () => Promise<import('../../electron/agent/codexAccounts').CodexAccountsSnapshot>;
    };
    getConfig: () => Promise<AgentConfig>;
    updateConfig: (patch: Partial<AgentConfig>) => Promise<AgentConfig>;
    listModels: (provider: AgentProvider) => Promise<AgentModel[]>;
    greeting: (provider: AgentProvider, model: string) => Promise<string>;
    send: (opts: {
      provider: AgentProvider;
      prompt: string;
      cwd?: string;
      sessionId?: string;
      codexAccountId?: string;
      model?: string;
      permission?: AgentPermission;
      /** Robot mode: persona instructions; the HowYouSeeMe MCP URL comes from agent config */
      robot?: { instructions: string };
      /** Image files shown to the agent (e.g. a circled screen region) */
      images?: string[];
    }) => Promise<string>;
    localImage: (source: string) => Promise<string>;
    interactionHistory: (chatId: string) => Promise<import('../../electron/devices/interactions').InteractionHistory[]>;
    pendingInteractions: () => Promise<import('../../electron/devices/interactions').ChatInteraction[]>;
    answerInteraction: (chatId: string, id: string, answer: import('../../electron/watch/approvals').ApprovalAnswer) => Promise<{ accepted: boolean }>;
    onInteractionsChanged: (callback: () => void) => () => void;
    sessionInput: (provider: AgentProvider, sessionId: string, text: string, requestId: string, mode: 'steer' | 'queue') => Promise<'steered' | 'queued'>;
    steer: (runId: string, text: string, requestId: string, mode?: 'auto' | 'steer' | 'queue') => Promise<'steered' | 'queued'>;
    stopSession: (provider: AgentProvider, id: string) => Promise<boolean>;
    stop: (runId: string) => Promise<boolean>;
    activity: () => Promise<ReturnType<typeof import('../../electron/watch/assistantActivity').assistantActivity>>;
    runningSessions: () => Promise<AgentSessionSummary[]>;
    listSessions: (provider: AgentProvider, limit?: number) => Promise<AgentSessionSummary[]>;
    listSessionsPage: (provider: AgentProvider, cursor?: string) => Promise<{ sessions: AgentSessionSummary[]; nextCursor?: string }>;
    getSelection: () => Promise<import('../../electron/agent/selection').SelectionSnapshot>;
    setSelection: (selected: import('../../electron/agent/selection').SharedChatSelection | null, version: string) => Promise<import('../../electron/agent/selection').SelectionSnapshot & { accepted: boolean }>;
    onSelection: (callback: (state: import('../../electron/agent/selection').SelectionSnapshot) => void) => () => void;
    readStates: (keys?: string[]) => Promise<{ key: string; revision: string; unread: boolean; hidden?: boolean }[]>;
    markRead: (provider: AgentProvider, id: string, revision: string) => Promise<boolean>;
    /** `changesOnly`: may return just the messages after the first `keep` since `revision` */
    loadSession: (provider: AgentProvider, id: string, revision?: string, changesOnly?: boolean) => Promise<import('../../electron/agent/types').AgentSessionSnapshot>;
    liveStudyReply?: (key: string) => Promise<import('../../electron/watch/liveStudyReply').LiveStudyReply | null>;
    onLiveStudyReply?: (callback: (reply: import('../../electron/watch/liveStudyReply').LiveStudyReply) => void) => () => void;
    /** Claude Code sign-in state, verified with a real request */
    claudeAccount: () => Promise<import('../../electron/agent/claudeLogin').ClaudeAccount>;
    claudeLogin: {
      start: () => Promise<void>;
      onEvent: (callback: (event: import('../../electron/agent/claudeLogin').ClaudeLoginEvent) => void) => () => void;
    };
    onSessionsChanged: (callback: (provider: AgentProvider) => void) => () => void;
    pickFolder: (current?: string) => Promise<string | null>;
    onEvent: (callback: (data: { runId: string; event: AgentEvent }) => void) => () => void;
  };
  /** Robot runs to watch (electron/robotWatch); video bytes stay in this window */
  robotWatch?: {
    list(): Promise<{ folder: string; feeds: import('../../electron/robotWatch/feed').RobotFeedInfo[]; issue?: string }>;
    chooseFolder(): Promise<{ folder: string; feeds: import('../../electron/robotWatch/feed').RobotFeedInfo[]; issue?: string }>;
    open(id: string): Promise<import('../../electron/robotWatch/feed').RobotFeed & { offset: number }>;
    video(id: string): Promise<Uint8Array | null>;
    live(): Promise<{ runs: import('../../electron/robotWatch/feed').RobotFeedInfo[]; issue: string }>;
    more(id: string, offset: number): Promise<import('../../electron/robotWatch/feed').RobotMore>;
    picture(id: string, shown?: number): Promise<{ at: number; bytes: Uint8Array } | null>;
    clips(id: string, after: number): Promise<import('../../electron/robotWatch/feed').RobotClips | null>;
    /** The Chief or an agent was asked to put a run on screen */
    onShow(callback: (id: string) => void): () => void;
  };
  freefall?: {
    status():Promise<{issue:string;models:string[];task?:import('../../electron/freefall/session').State}>;
    start(task:{text:string;mode:'preview'|'live';model?:string}):Promise<import('../../electron/freefall/session').State>;
    stop(id:string):Promise<void>;
  };
  /** ally-chats MCP server (electron/chatsMcp) */
  chatsMcp: {
    status: () => Promise<{ running: boolean; port?: number; tools: string[]; indexed: number }>;
    cloudStatus: () => Promise<{ enabled: boolean; available: boolean; url?: string }>;
    setCloudEnabled: (enabled: boolean) => Promise<{ enabled: boolean; available: boolean; url?: string }>;
    /** null = that app isn't installed */
    appStatus: () => Promise<{ claude: boolean | null; codex: boolean | null; antigravity?: boolean | null }>;
    addToApps: () => Promise<{ claude: string; codex: string; antigravity?: string }>;
    removeFromApps: () => Promise<void>;
    /** Read-only title + transcript search across Claude Code and Codex chats */
    search: (query: string) => Promise<import('../components/ChatSearch').ChatSearchResult>;
    onOpenChat: (callback: (req: { provider: AgentProvider; sessionId: string; title: string; cwd?: string }) => void) => () => void;
  };
  /** Realtime perception sessions (electron/perception) */
  perception: import('./perception').PerceptionApi;
}

declare global {
  interface Window {
    pip: PipAPI;
  }
}
