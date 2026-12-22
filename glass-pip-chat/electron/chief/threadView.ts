import type { AgentProvider } from '../agent/types.js';
import { isManagedSessionRunning } from '../agent/runningSessions.js';
import { chiefThread, type ThreadEntry } from './thread.js';

/** The Chief's conversation as every device shows it. A task Ally no longer runs (e.g. after a restart) never wrote its end; it reads as stopped. */
export const threadForDisplay = (limit = 200, before = Infinity): ThreadEntry[] => (chiefThread()?.read(limit, before) ?? []).map(e => {
  if (e.kind !== 'task' || e.state !== 'running' || Date.now() - e.at <= 15_000) return e;
  const split = e.chatId.indexOf(':');
  return isManagedSessionRunning(e.chatId.slice(0, split) as AgentProvider, e.chatId.slice(split + 1)) ? e : { ...e, state: 'stopped' };
});
