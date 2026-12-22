import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatsApi } from './useChats';
import type { RobotWatch } from './useRobotWatch';

/**
 * Each robot run is its own chat, listed in the sidebar like any other. Picking a run opens its chat and plays it; going back to
 * that chat later shows the finished run, like any other chat's history. A live run announces
 * itself, but opens only when the user picks it.
 */
const REMOVED = 'ally-removed-robot-runs';
const loadRemoved = (): string[] => { try { const saved = JSON.parse(localStorage.getItem(REMOVED) ?? '[]'); return Array.isArray(saved) ? saved : []; } catch { return []; } };

export function useRobotChats(chats: ChatsApi, watch: RobotWatch, selectChat: (id: string) => void) {
  const id = chats.activeChat?.robot?.id;
  const lastChat = useRef<string>(undefined);
  if (chats.activeChat && !id) lastChat.current = chats.activeChat.id;

  useEffect(() => {
    if (!id) watch.pause();
    else if (watch.feed?.id !== id) void watch.open(id, false);
    else watch.follow();
  }, [id]);
  const [hidden, setHidden] = useState<string[]>([]);
  const [removed, setRemoved] = useState(loadRemoved);
  const keepRemoved = (next: string[]) => { setRemoved(next); try { localStorage.setItem(REMOVED, JSON.stringify(next.slice(-500))); } catch { /* Still hidden until Ally restarts */ } };
  const runs = useMemo(() => watch.feeds.filter(run => !removed.includes(run.id)), [watch.feeds, removed]);
  const waiting = watch.live.filter(run => run.id !== id && !hidden.includes(run.id));

  const show = () => { const feed = watch.latest(); if (feed) chats.openRobotRun({ id: feed.id, robot: feed.robot, source: feed.source }, feed.title); };

  const open = (run: string) => void watch.open(run).then(ok => { if (ok) { setHidden(old => [...old, run]); if (removed.includes(run)) keepRemoved(removed.filter(id => id !== run)); show(); } });
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => window.pip?.robotWatch?.onShow?.(run => openRef.current(run)), []);

  return {
    /** Runs for the sidebar; a run the user deleted there stays away until it is opened again */
    runs,
    remove: (chatId: string) => { const run = chats.getChat(chatId)?.robot?.id; if (run) keepRemoved([...removed, run]); chats.remove(chatId); },
    /** The active chat's run, once it has loaded */
    ready: !!id && watch.feed?.id === id,
    /** Live runs the user has neither opened nor hidden */
    waiting,
    hide: () => setHidden(old => [...old, ...waiting.map(run => run.id)]),
    watch: open,
    /** Open (or make) the chat for the run that was just picked */
    show,
    /** Back to the last ordinary chat */
    leave: () => {
      const target = chats.chats.find(c => c.id === lastChat.current) ?? chats.chats.find(c => !c.robot);
      if (target) selectChat(target.id); else chats.create();
    },
  };
}
