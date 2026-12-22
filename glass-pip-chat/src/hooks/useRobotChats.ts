import { useEffect, useRef, useState } from 'react';
import type { ChatsApi } from './useChats';
import type { RobotWatch } from './useRobotWatch';

/**
 * Each robot run is its own chat. Picking a run opens its chat and plays it; going back to
 * that chat later shows the finished run, like any other chat's history. A live run announces
 * itself, but opens only when the user picks it.
 */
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
  const waiting = watch.live.filter(run => run.id !== id && !hidden.includes(run.id));

  const show = () => { const feed = watch.latest(); if (feed) chats.openRobotRun({ id: feed.id, robot: feed.robot, source: feed.source }, feed.title); };

  return {
    /** The active chat's run, once it has loaded */
    ready: !!id && watch.feed?.id === id,
    /** Live runs the user has neither opened nor hidden */
    waiting,
    hide: () => setHidden(old => [...old, ...waiting.map(run => run.id)]),
    watch: (run: string) => void watch.open(run).then(ok => { if (ok) { setHidden(old => [...old, run]); show(); } }),
    /** Open (or make) the chat for the run that was just picked */
    show,
    /** Back to the last ordinary chat */
    leave: () => {
      const target = chats.chats.find(c => c.id === lastChat.current) ?? chats.chats.find(c => !c.robot);
      if (target) selectChat(target.id); else chats.create();
    },
  };
}
