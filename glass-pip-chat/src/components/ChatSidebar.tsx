import { useDiscoveryReadStates } from '@/hooks/useUnreadChats';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import AgentPresence from '@/components/glow/AgentPresence';
import { ChevronRight, Folder, LoaderCircle, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pencil, Phone, Play, Search, Square, SquarePen, Trash2 } from 'lucide-react';
import ChatSearch, { desktopSearchChats, hasDesktopSearch, type ChatSearchHit, type SearchChats } from '@/components/ChatSearch';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AllyGlassTabs } from '@/components/liquid-glass/ally';
import { useLook } from '@/lib/look';
import { cn } from '@/lib/utils';
import type { Chat } from '@/types/chat';
import { AGENT_LABEL, type AgentProvider, type AgentSessionSummary } from '@/types/agent';
import { EngineDot, EngineTag } from '@/components/EngineTag';
import { LiveDot } from '@/components/robot/RobotLive';
import { Spinner } from '@/components/ui/spinner';
import type { RobotFeedInfo } from '../../electron/robotWatch/feed';

interface ChatSidebarProps {
  chats: Chat[];
  activeChat: string | null;
  activeSession?: { provider: AgentProvider; id: string };
  onChatSelect: (chatId: string) => void;
  onChatCreate: () => void;
  onChatDelete: (chatId: string) => void;
  onChatRename: (chatId: string, newTitle: string) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  theme: 'light' | 'dark';
  platform: string;
  homeCwd?: string;
  runningChatId?: string | null;
  workingStatus?: string;
  onStop?: () => void;
  onResume?: () => void;
  /** Pinned Ally contact (Chief of Staff) */
  onOpenChief?: () => void;
  onCallChief?: () => void;
  chiefActive?: boolean;
  callDevice?: string;
  /** Sessions from the Claude Code / Codex apps, listed alongside Ally's chats */
  externalSessions?: AgentSessionSummary[];
  runningSessions?: AgentSessionSummary[];
  runningError?: string;
  discoveryError?: string;
  hasMoreSessions?: boolean;
  loadingSessions?: boolean;
  onLoadMoreSessions?: () => void;
  /** Continue an existing Claude Code / Codex session as a chat */
  onOpenAgentSession?: (session: AgentSessionSummary) => void;
  /** Title + transcript search; defaults to the desktop window's chat index */
  onSearchChats?: SearchChats;
  /** Robot runs, listed like the other engines' sessions; live ones also count as running */
  robotRuns?: RobotFeedInfo[];
  liveRobots?: RobotFeedInfo[];
  onOpenRobot?: (id: string) => void;
  /** The run being opened */
  openingRobot?: string;
}

type Entry =
  | { kind: 'chat'; chat: Chat; updatedAt: number }
  | { kind: 'session'; session: AgentSessionSummary; updatedAt: number }
  | { kind: 'robot'; run: RobotFeedInfo; updatedAt: number };

/** Every unread session remains reachable, even outside the loaded history page. */
export function recentEntries(entries: Entry[], unreadKeys: ReadonlySet<string>): Entry[] {
  const keys=(entry: Entry) => entry.kind==='session'
    ? [entry.session.id,entry.session.originalSessionId].filter(Boolean).map(id=>`${entry.session.provider}:${id}`)
    : entry.kind==='chat' && entry.chat.agent ? [entry.chat.agent.sessionId,entry.chat.agent.originalSessionId].filter(Boolean).map(id=>`${entry.chat.agent!.provider}:${id}`) : [];
  const known=new Set(entries.flatMap(keys));
  const missing: Entry[]=[...unreadKeys].filter(key=>!known.has(key)).flatMap(key=>{
    const match=/^(codex|claude|antigravity|grok):([\w.-]+)$/.exec(key);
    return match ? [{kind:'session' as const,session:{provider:match[1] as AgentProvider,id:match[2],title:'Unread conversation',updatedAt:0},updatedAt:0}] : [];
  });
  const identity = (entry: Entry) => entry.kind === 'chat' ? entry.chat.id : entry.kind === 'robot' ? `robot:${entry.run.id}` : `${entry.session.provider}:${entry.session.id}`;
  return [...entries,...missing].sort((a,b)=>b.updatedAt-a.updatedAt || identity(a).localeCompare(identity(b)));
}

type ChatEngine = AgentProvider | 'robot' | 'unassigned';
const chatEngine = (chat: Chat): ChatEngine => chat.robot ? 'robot' : chat.agent?.provider ?? 'unassigned';

interface ProjectGroup {
  key: string;
  name: string;
  path?: string;
  entries: Entry[];
  updatedAt: number;
  provider: ChatEngine;
}

const NO_FOLDER = '__none__';
const COLLAPSED_GROUPS_KEY = 'ally-sidebar-collapsed-projects';
const VIEW_KEY = 'ally-sidebar-view';
const RECENT_LIMIT = 40;
type SidebarView = 'chats' | 'folders';
const ROWS_BEFORE_MORE = 6;
const PROVIDER_TAG: Record<ChatEngine, string> = { robot: 'Robot', claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', grok: 'Grok', unassigned: 'No engine' };
/** Codex chats on the Vercel API are labelled so they are never mistaken for plan chats. */
const tag = (provider: keyof typeof PROVIDER_TAG, api?: boolean) => api && provider === 'codex' ? 'Codex · API' : PROVIDER_TAG[provider];

/** Same folder regardless of slash direction, case (Windows) or trailing slash */
const folderKey = (p: string) => p.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();

function folderName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

/** Today / Yesterday / Previous 7 days / Previous 30 days / Older, like standard chat apps. */
export function dateBuckets(entries: Entry[], now = Date.now()): { label: string; entries: Entry[] }[] {
  const day = new Date(now); day.setHours(0, 0, 0, 0);
  const today = day.getTime(), DAY = 86400000;
  const label = (ts: number) => ts >= today ? 'Today' : ts >= today - DAY ? 'Yesterday' : ts >= today - 7 * DAY ? 'Previous 7 days' : ts >= today - 30 * DAY ? 'Previous 30 days' : 'Older';
  const out: { label: string; entries: Entry[] }[] = [];
  for (const entry of entries) {
    const name = label(entry.updatedAt);
    const last = out.at(-1);
    if (last?.label === name) last.entries.push(entry); else out.push({ label: name, entries: [entry] });
  }
  return out;
}


/**
 * Working folders within separate engine sections, newest first. A linked
 * session (including its migration alias) appears once as its Ally chat.
 */
export function groupByProject(chats: Chat[], sessions: AgentSessionSummary[], homeCwd?: string, robotRuns: RobotFeedInfo[] = []): ProjectGroup[] {
  const groups = new Map<string, ProjectGroup>();
  const add = (cwd: string | undefined, entry: Entry, provider: ProjectGroup['provider']) => {
    const key = `${provider}:${cwd ? folderKey(cwd) : NO_FOLDER}`;
    const home = cwd && homeCwd && folderKey(cwd) === folderKey(homeCwd);
    const group = groups.get(key) ?? { key, provider, name: provider === 'robot' ? 'Runs' : home ? 'Home' : cwd ? folderName(cwd) : 'No working folder', path: cwd, entries: [], updatedAt: 0 };
    group.entries.push(entry);
    group.updatedAt = Math.max(group.updatedAt, entry.updatedAt);
    groups.set(key, group);
  };
  const linked = new Set(chats.flatMap(c => [c.agent?.sessionId, c.agent?.originalSessionId].filter(Boolean).map(id => `${c.agent?.provider}:${id}`)));
  for (const saved of chats) {
    const native = sessions.find(s => s.provider === saved.agent?.provider && (s.id === saved.agent?.sessionId || s.id === saved.agent?.originalSessionId));
    const chat = native?.createdAt ? { ...saved, createdAt: native.createdAt } : saved;
    add(chat.agent?.cwd, { kind: 'chat', chat, updatedAt: Math.max(chat.updatedAt, native?.updatedAt ?? 0) }, chatEngine(chat));
  }
  for (const session of sessions) {
    if (!linked.has(`${session.provider}:${session.id}`) && !(session.originalSessionId && linked.has(`${session.provider}:${session.originalSessionId}`))) add(session.cwd, { kind: 'session', session, updatedAt: session.updatedAt }, session.provider);
  }
  const opened = new Set(chats.map(c => c.robot?.id));
  for (const run of robotRuns) if (!opened.has(run.id)) add(undefined, { kind: 'robot', run, updatedAt: run.updatedAt ?? 0 }, 'robot');
  for (const g of groups.values()) g.entries.sort((a, b) => b.updatedAt - a.updatedAt);
  return [...groups.values()].sort((a, b) => a.provider.localeCompare(b.provider) || b.updatedAt - a.updatedAt);
}

/** A Claude Code / Codex session not yet opened in Ally; clicking continues it here. */
function SessionRow({ session, onOpen, unread = false, active = false }: { session: AgentSessionSummary; onOpen: () => void; unread?: boolean; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? 'true' : undefined}
      title={`${session.title}\nFrom ${AGENT_LABEL[session.provider]} · click to open in Ally`}
      className={cn('flex w-full items-center rounded-lg text-left transition-colors hover:bg-white/[0.06] hover:text-foreground', active ? 'bg-white/[0.1] text-foreground' : 'text-foreground/75')}
    >
      <span className="min-w-0 flex-1 truncate py-1.5 pl-2.5 pr-1 text-[13px]">{session.title}</span>
      {unread && <UnreadDot />}
      <EngineTag provider={session.provider} label={tag(session.provider, session.api)} className="mr-2" />
    </button>
  );
}

/** A robot run that is not a chat yet; clicking opens it as one. */
function RobotRow({ run, opening, onOpen }: { run: RobotFeedInfo; opening: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} title={`${run.title}\n${run.robot} robot run · click to watch`} className="flex w-full items-center rounded-lg text-left text-foreground/75 transition-colors hover:bg-white/[0.06] hover:text-foreground">
      <span className="min-w-0 flex-1 truncate py-1.5 pl-2.5 pr-1 text-[13px]">{run.title}</span>
      {opening ? <Spinner aria-label="Loading" className="size-3.5 shrink-0 text-teal-200" /> : run.live && <LiveDot />}
      <EngineTag provider="robot" label={PROVIDER_TAG.robot} className="ml-1 mr-2" />
    </button>
  );
}

export function runningEntries(chats: Chat[], sessions: AgentSessionSummary[], runningChatId?: string | null): Entry[] {
  const entries = new Map<string, Entry>();
  for (const session of sessions) {
    const chat = chats.find(c => c.agent?.provider === session.provider && [c.agent.sessionId, c.agent.originalSessionId].filter(Boolean).some(id => id === session.id || id === session.originalSessionId));
    const entry: Entry = chat ? { kind: 'chat', chat, updatedAt: session.updatedAt } : { kind: 'session', session, updatedAt: session.updatedAt };
    entries.set(chat ? `chat:${chat.id}` : `${session.provider}:${session.id}`, entry);
  }
  const local = chats.find(c => c.id === runningChatId);
  if (local) entries.set(`chat:${local.id}`, { kind: 'chat', chat: local, updatedAt: local.updatedAt });
  return [...entries.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_GROUPS_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}

function ChatRow({
  chat,
  active,
  onSelect,
  onRename,
  onDelete,
  canDelete,
  workingStatus,
  onStop,
  onResume,
  unread = false,
}: {
  chat: Chat;
  unread?: boolean;
  active: boolean;
  onSelect: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
  canDelete: boolean;
  workingStatus?: string;
  onStop?: () => void;
  onResume?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(chat.title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const commit = () => {
    if (draft.trim() && draft.trim() !== chat.title) onRename(draft.trim());
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') { setDraft(chat.title); setEditing(false); }
        }}
        className="mx-1 w-[calc(100%-0.5rem)] rounded-md border border-ring bg-transparent px-2 py-1 text-[13px] outline-none"
      />
    );
  }

  return (
    <div
      className={cn(
        'group/row relative flex items-center rounded-lg transition-colors',
        active ? 'bg-white/[0.1] text-foreground' : 'text-foreground/75 hover:bg-white/[0.06] hover:text-foreground'
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={() => setEditing(true)}
        className="min-w-0 flex-1 truncate py-1.5 pl-2.5 pr-1 text-left text-[13px]"
        title={`${chat.title}\n${PROVIDER_TAG[chatEngine(chat)]}${chat.agent?.originalSessionId ? '\nContinues an original Codex chat; original history retained.' : ''}`}
      >
        <span className="block truncate">{chat.title || 'Untitled'}</span>
        {workingStatus && <span role="status" className="mt-0.5 flex items-center gap-1 text-[10px] text-foreground/70"><LoaderCircle aria-hidden="true" className="size-3 shrink-0 animate-spin" /><span className="truncate">{workingStatus}</span></span>}
      </button>
      {unread && !workingStatus && <UnreadDot />}
      {!workingStatus && active && onResume && <button type="button" onClick={onResume} aria-label={`Resume ${chat.title || 'Untitled'}`} title="Resume response" className="mr-1 grid size-7 shrink-0 place-items-center rounded-full border border-white/15 bg-white/5 text-foreground/80 hover:bg-white/15"><Play aria-hidden="true" className="size-3" /></button>}
      {workingStatus && onStop && <button type="button" onClick={onStop} aria-label={`Stop ${chat.title || 'Untitled'}`} title="Stop response" className="mr-1 grid size-7 shrink-0 place-items-center rounded-full border border-white/15 bg-white/5 text-foreground/70 hover:bg-white/15 hover:text-foreground"><Square aria-hidden="true" className="size-2.5" fill="currentColor" /></button>}
      {!workingStatus && <EngineTag provider={chatEngine(chat)} label={tag(chatEngine(chat), chat.agent?.api)} className="mr-2 group-hover/row:hidden" />}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="mr-1 hidden size-5 shrink-0 place-items-center rounded text-foreground/50 hover:bg-white/10 hover:text-foreground group-hover/row:grid data-[state=open]:grid"
            title="More"
          >
            <MoreHorizontal className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-36">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            <Pencil className="size-3.5" /> Rename
          </DropdownMenuItem>
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 className="size-3.5" /> Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** Familiar folder layout, separated by large Claude and Codex headers. */
export default function ChatSidebar({
  chats,
  activeChat,
  activeSession,
  onChatSelect,
  onChatCreate,
  onChatDelete,
  onChatRename,
  isCollapsed,
  onToggleCollapse,
  externalSessions = [],
  runningSessions = [],
  runningError = '',
  discoveryError = '',
  hasMoreSessions = false,
  loadingSessions = false,
  onLoadMoreSessions,
  onOpenAgentSession,
  onSearchChats,
  homeCwd,
  runningChatId,
  workingStatus = 'Working…',
  onStop,
  onResume,
  onOpenChief,
  onCallChief,
  chiefActive = false,
  callDevice,
  robotRuns = [],
  liveRobots = [],
  onOpenRobot,
  openingRobot,
}: ChatSidebarProps) {
  const { keys: unreadKeys, hidden } = useDiscoveryReadStates(chats.flatMap(c => [c.agent?.sessionId, c.agent?.originalSessionId].filter(Boolean).map(id => `${c.agent!.provider}:${id}`)));
  const visibleChats = useMemo(() => chats.filter(c => !c.agent || ![c.agent.sessionId, c.agent.originalSessionId].some(id => id && hidden.has(`${c.agent!.provider}:${id}`))), [chats, hidden]);
  const chatUnread = (chat: Chat) => !!chat.agent && [chat.agent.sessionId, chat.agent.originalSessionId].some(id => id && unreadKeys.has(`${chat.agent!.provider}:${id}`));
  const entryUnread = (entry: Entry) => entry.kind === 'robot' ? false : entry.kind === 'chat' ? chatUnread(entry.chat) : unreadKeys.has(`${entry.session.provider}:${entry.session.id}`);
  const visibleExternal = useMemo(() => externalSessions.filter(s => ![s.id, s.originalSessionId].some(id => id && hidden.has(`${s.provider}:${id}`))), [externalSessions, hidden]);
  const visibleRunning = runningSessions.filter(s => ![s.id, s.originalSessionId].some(id => id && hidden.has(`${s.provider}:${id}`)));
  const groups = useMemo(() => groupByProject(visibleChats, visibleExternal, homeCwd, robotRuns), [visibleChats, visibleExternal, homeCwd, robotRuns]);
  const running = runningEntries(visibleChats, visibleRunning, runningChatId);
  const recent = recentEntries(groups.flatMap(g => g.entries),unreadKeys);
  const robotQuickRow = (run: RobotFeedInfo) => {
    const active = chats.some(c => c.id === activeChat && c.robot?.id === run.id);
    return <button key={`robot:${run.id}`} type="button" aria-current={active ? 'true' : undefined} onClick={() => onOpenRobot?.(run.id)} className={cn('flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left hover:bg-white/[0.05]', active && 'bg-white/[0.09]')}>
      <span className="mt-1 grid size-3 shrink-0 place-items-center"><LiveDot /></span>
      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-foreground/85">{run.title}</span><span className="flex min-w-0 items-center gap-1.5 truncate text-[10px] text-foreground/40"><EngineDot provider="robot" />{PROVIDER_TAG.robot} · live{run.machine ? ` · ${run.machine}` : ''}</span></span>
    </button>;
  };
  const quickRow = (entry: Entry, live: boolean) => {
    if (entry.kind === 'robot') return robotQuickRow(entry.run);
    const item = entry.kind === 'chat' ? entry.chat : entry.session;
    const provider = entry.kind === 'chat' ? entry.chat.agent?.provider : entry.session.provider;
    const cwd = entry.kind === 'chat' ? entry.chat.agent?.cwd : entry.session.cwd;
    const active = entry.kind === 'chat' ? entry.chat.id === activeChat : activeSession?.provider === entry.session.provider && activeSession.id === entry.session.id;
    return <button key={`${entry.kind}:${provider}:${item.id}`} type="button" aria-current={active ? 'true' : undefined} onClick={() => entry.kind === 'chat' ? onChatSelect(entry.chat.id) : onOpenAgentSession?.(entry.session)} className={cn('flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left hover:bg-white/[0.05]', active && 'bg-white/[0.09]')}>
      {!live && entryUnread(entry) && <UnreadDot />}
      {live && <LoaderCircle aria-hidden="true" className="mt-0.5 size-3 shrink-0 animate-spin text-amber-200/70" />}
      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-foreground/85">{item.title || 'Untitled'}</span><span className="flex min-w-0 items-center gap-1.5 truncate text-[10px] text-foreground/40"><EngineDot provider={provider} />{tag(provider ?? 'unassigned', entry.kind === 'chat' ? entry.chat.agent?.api : entry.session.api)}{cwd ? ` · ${folderName(cwd)}` : ''}</span></span>
    </button>;
  };
  const entryRow = (entry: Entry) => entry.kind === 'chat' ? (
    <ChatRow
      key={entry.chat.id}
      chat={entry.chat}
      unread={chatUnread(entry.chat)}
      active={entry.chat.id === activeChat}
      onSelect={() => onChatSelect(entry.chat.id)}
      onRename={title => onChatRename(entry.chat.id, title)}
      onDelete={() => onChatDelete(entry.chat.id)}
      canDelete={chats.length > 1 && entry.chat.id !== runningChatId}
      workingStatus={entry.chat.id === runningChatId ? workingStatus : undefined}
      onStop={onStop}
      onResume={onResume}
    />
  ) : entry.kind === 'robot' ? <RobotRow key={`robot:${entry.run.id}`} run={entry.run} opening={openingRobot === entry.run.id} onOpen={() => onOpenRobot?.(entry.run.id)} /> : (
    <SessionRow key={entry.session.provider + entry.session.id} unread={entryUnread(entry)}
      active={activeSession?.provider === entry.session.provider && activeSession.id === entry.session.id}
      session={entry.session} onOpen={() => onOpenAgentSession?.(entry.session)} />
  );
  const [collapsedGroups, setCollapsedGroups] = useState(loadCollapsed);
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const [view, setView] = useState<SidebarView>(() => {
    try { return localStorage.getItem(VIEW_KEY) === 'folders' ? 'folders' : 'chats'; } catch { return 'chats'; }
  });
  const { liquidGlass } = useLook().look;
  const chooseView = (next: SidebarView) => { setView(next); try { localStorage.setItem(VIEW_KEY, next); } catch { /* Still usable without storage. */ } };
  const [showAllRecent, setShowAllRecent] = useState(false);

  const toggleGroup = (key: string) => {
    setCollapsedGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify([...next]));
      return next;
    });
  };

  const search = onSearchChats ?? (hasDesktopSearch() ? desktopSearchChats : undefined);
  const [searching, setSearching] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const latest = useRef({ chats, externalSessions, isCollapsed, onToggleCollapse, onChatSelect, onOpenAgentSession });
  latest.current = { chats, externalSessions, isCollapsed, onToggleCollapse, onChatSelect, onOpenAgentSession };
  const requestSearch = useCallback(() => {
    if (latest.current.isCollapsed) latest.current.onToggleCollapse();
    setFocusRequest(n => n + 1);
  }, []);
  const searchFocused = useCallback(() => setFocusRequest(0), []);
  // Same path as clicking a row: a linked Ally chat is selected, anything else is opened as a session
  const openHit = useCallback((hit: ChatSearchHit) => {
    const { chats: saved, externalSessions: sessions, onChatSelect: select, onOpenAgentSession: openSession } = latest.current;
    const linked = saved.find(c => c.agent?.provider === hit.provider && (c.agent.sessionId === hit.id || c.agent.originalSessionId === hit.id));
    if (linked) return select(linked.id);
    openSession?.(sessions.find(s => s.provider === hit.provider && (s.id === hit.id || s.originalSessionId === hit.id))
      ?? { provider: hit.provider, id: hit.id, title: hit.title, cwd: hit.folder, updatedAt: hit.updatedAt });
  }, []);
  useEffect(() => {
    if (!search) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); requestSearch(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [search, requestSearch]);

  const railButton = 'grid size-8 place-items-center rounded-md text-foreground/60 transition-colors hover:bg-white/[0.07] hover:text-foreground';

  return (
    <motion.nav
      initial={false}
      animate={{ width: isCollapsed ? 48 : 280 }}
      transition={{ duration: 0.2, ease: 'easeInOut' }}
      className="flex h-full flex-col overflow-hidden border-r border-border bg-black/30"
      aria-label="Chats"
    >
      {/* Top: sidebar toggle + New chat */}
      <div className={cn('flex shrink-0 flex-col gap-0.5 p-2', isCollapsed && 'items-center')}>
        <button type="button" onClick={onToggleCollapse} className={railButton} title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {isCollapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
        <button
          type="button"
          onClick={onChatCreate}
          title="New chat"
          className={cn(
            isCollapsed ? railButton : 'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-foreground/85 transition-colors hover:bg-white/[0.07] hover:text-foreground'
          )}
        >
          <SquarePen className="size-4 shrink-0" />
          {!isCollapsed && 'New chat'}
        </button>
        {onOpenChief && (isCollapsed ? (
          <button type="button" onClick={onOpenChief} className={cn(railButton, chiefActive && "bg-white/[0.09]")} title="Ally · Chief of Staff" aria-label="Ally · Chief of Staff">
            <AgentPresence size={20} mood={callDevice ? "listening" : "idle"} sensing={false} trackGlobalCursor={false} />
          </button>
        ) : (
          <div className={cn("group/ally mt-1 flex items-center gap-2.5 rounded-xl px-2 py-1.5 transition-colors", chiefActive ? "bg-white/[0.1]" : "hover:bg-white/[0.06]")}>
            <button type="button" onClick={onOpenChief} className="flex min-w-0 flex-1 items-center gap-2.5 text-left" aria-label="Ally · Chief of Staff">
              <AgentPresence size={28} mood={callDevice ? "listening" : "idle"} sensing={false} trackGlobalCursor={false} />
              <span className="min-w-0"><span className="block font-tanker text-[15px] leading-none tracking-wide">ALLY</span><span className="mt-0.5 block truncate text-[11px] text-foreground/50">{callDevice ? `On a call · ${callDevice}` : "Chief of Staff"}</span></span>
            </button>
            {onCallChief && <button type="button" onClick={onCallChief} aria-label="Call Ally" title="Call Ally" className="grid size-8 shrink-0 place-items-center rounded-full text-emerald-300/90 hover:bg-white/10"><Phone className="size-4" /></button>}
          </div>
        ))}
        {isCollapsed && search && (
          <button type="button" onClick={requestSearch} className={railButton} title="Search chats (Ctrl+F)" aria-label="Search chats">
            <Search className="size-4" />
          </button>
        )}
      </div>

      {!isCollapsed && (
        <>
          {search && <ChatSearch search={search} onOpen={openHit} onActiveChange={setSearching} focusRequest={focusRequest} onFocused={searchFocused} />}
          <div className={cn('min-h-0 flex-1 overflow-y-auto px-2 pb-2 scrollbar-thin', searching && 'hidden')}>
            {liquidGlass ? (
              <AllyGlassTabs<SidebarView> aria-label="Sidebar view" value={view} onValueChange={chooseView} className="mx-1 mb-1 mt-1 w-[calc(100%-0.5rem)]"
                options={[{ value: 'chats', label: 'Chats' }, { value: 'folders', label: 'By folder' }]} />
            ) : <div role="tablist" aria-label="Sidebar view" className="mx-1 mb-1 mt-1 grid grid-cols-2 rounded-lg bg-white/[0.05] p-0.5 text-xs">
              {(['chats', 'folders'] as const).map(v => <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => chooseView(v)}
                className={cn('rounded-md py-1 font-medium transition-colors', view === v ? 'bg-white/[0.12] text-foreground' : 'text-foreground/55 hover:text-foreground')}>{v === 'chats' ? 'Chats' : 'By folder'}</button>)}
            </div>}
            {(running.length > 0 || liveRobots.length > 0 || runningError) && <section aria-label="Running chats" className="pb-2">
              <h2 className="px-2.5 pb-1 pt-2 text-xs font-medium text-foreground/50">Running</h2>
              {liveRobots.map(robotQuickRow)}
              {running.map(entry => quickRow(entry, true))}
              {runningError && <p className="px-2.5 py-2 text-[11px] text-foreground/40">{runningError}</p>}
            </section>}
            {view === 'chats' && <section aria-label="Recent chats" className="pb-2">
              {dateBuckets(showAllRecent ? recent : recent.slice(0, RECENT_LIMIT)).map(bucket => <div key={bucket.label}>
                <h2 className="px-2.5 pb-1 pt-3 text-xs font-medium text-foreground/50">{bucket.label}</h2>
                {bucket.entries.map(entryRow)}
              </div>)}
              {recent.length === 0 && <p className="px-2.5 py-6 text-center text-xs text-foreground/40">No chats yet</p>}
              {recent.length > RECENT_LIMIT && <button type="button" onClick={() => setShowAllRecent(all => !all)}
                className="mt-1 w-full rounded-md px-2.5 py-1.5 text-left text-xs text-foreground/50 transition-colors hover:bg-white/[0.05] hover:text-foreground/80">
                {showAllRecent ? 'Show less' : `Show ${recent.length - RECENT_LIMIT} more`}</button>}
            </section>}
            {discoveryError && <p role="alert" className="px-2.5 py-2 text-xs text-amber-200">{discoveryError}</p>}
            {view === 'folders' && groups.map((group, index) => {
              const hasRunningChat = group.entries.some(entry => entry.kind === 'chat' && entry.chat.id === runningChatId);
              const closed = collapsedGroups.has(group.key) && !hasRunningChat;
              const expandedAll = showAll.has(group.key);
              const shown = expandedAll ? group.entries : group.entries.filter((entry, i) => i < ROWS_BEFORE_MORE || (entry.kind === 'chat' && entry.chat.id === runningChatId));
              const hiddenCount = group.entries.length - shown.length;
              return (
                <div key={group.key} className="mb-1">
                  {(index === 0 || groups[index - 1].provider !== group.provider) && (
                    <div className="px-2.5 pb-1 pt-4">
                      <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-foreground/90"><EngineDot provider={group.provider} className="size-2" />{group.provider === 'unassigned' ? 'Ally' : PROVIDER_TAG[group.provider]}</h2>
                      <p className="mt-0.5 text-[10px] text-foreground/40" title="Grouped by where the agent works, independently of saved Codex projects">{group.provider === 'unassigned' ? 'Choose an engine to start' : group.provider === 'robot' ? 'Live and recorded runs' : 'Working folders'}</p>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    title={group.provider === 'robot' ? 'Robot runs' : group.path ? `Working folder: ${group.path}` : 'Chats without a working folder'}
                    className="group/proj flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-foreground/80 transition-colors hover:bg-white/[0.05]"
                  >
                    <Folder className="size-4 shrink-0 text-foreground/50 group-hover/proj:hidden" />
                    <ChevronRight className={cn('hidden size-4 shrink-0 text-foreground/50 transition-transform group-hover/proj:block', !closed && 'rotate-90')} />
                    <span className="truncate">{group.name}</span>
                  </button>
                  {!closed && (
                    <div className="ml-[18px] border-l border-border pl-1.5">
                      {shown.map(entry =>
                        entry.kind === 'robot' ? entryRow(entry) : entry.kind === 'chat' ? (
                          <ChatRow
                            key={entry.chat.id}
                            chat={entry.chat}
                            unread={chatUnread(entry.chat)}
                            active={entry.chat.id === activeChat}
                            onSelect={() => onChatSelect(entry.chat.id)}
                            onRename={title => onChatRename(entry.chat.id, title)}
                            onDelete={() => onChatDelete(entry.chat.id)}
                            canDelete={chats.length > 1 && entry.chat.id !== runningChatId}
                            workingStatus={entry.chat.id === runningChatId ? workingStatus : undefined}
                            onStop={onStop}
                            onResume={onResume}
                          />
                        ) : (
                          <SessionRow unread={unreadKeys.has(`${entry.session.provider}:${entry.session.id}`)} active={activeSession?.provider === entry.session.provider && activeSession.id === entry.session.id}
                            key={entry.session.provider + entry.session.id}
                            session={entry.session}
                            onOpen={() => onOpenAgentSession?.(entry.session)}
                          />
                        )
                      )}
                      {(hiddenCount > 0 || expandedAll) && group.entries.length > ROWS_BEFORE_MORE && (
                        <button
                          type="button"
                          onClick={() => setShowAll(prev => {
                            const next = new Set(prev);
                            if (next.has(group.key)) next.delete(group.key);
                            else next.add(group.key);
                            return next;
                          })}
                          className="w-full rounded-md py-1 pl-2.5 text-left text-[11px] text-foreground/40 transition-colors hover:text-foreground/70"
                        >
                          {expandedAll ? 'Show less' : `Show ${hiddenCount} more`}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {onLoadMoreSessions && (hasMoreSessions || discoveryError) && <button type="button" disabled={loadingSessions} onClick={onLoadMoreSessions}
              className="w-full rounded-md px-2.5 py-2 text-left text-xs text-foreground/60 hover:bg-white/[0.05]">{loadingSessions ? 'Loading chats…' : discoveryError ? 'Retry loading chats' : 'Load more chats'}</button>}
          </div>

        </>
      )}
    </motion.nav>
  );
}

function UnreadDot() { return <span role="img" aria-label="Unread reply" title="Unread reply" className="mx-1 inline-block size-1.5 shrink-0 rounded-full bg-blue-400" />; }
