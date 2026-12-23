import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ThreadEntry } from '../../../electron/chief/thread';

export type ChiefState = NonNullable<Awaited<ReturnType<NonNullable<NonNullable<typeof window.pip>['chief']>['state']>>>;
export type ChiefTab = 'chat' | 'now' | 'memory' | 'soul' | 'checks' | 'settings';

const THREAD_MS = 2000, STATE_MS = 5000;
const plain = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

function useChiefValue(active: boolean, talking: boolean) {
  const chief = window.pip?.chief, call = window.pip?.call;
  const [tab, setTab] = useState<ChiefTab>('chat');
  const [memory, setMemory] = useState('');
  const [soul, setSoul] = useState<string | null>(null);

  const [state, setState] = useState<ChiefState | null>(null);
  const [stateError, setStateError] = useState('');
  const run = useCallback((p: Promise<ChiefState> | undefined) => { void p?.then(setState).catch(e => setStateError(String(e?.message ?? e))); }, []);
  useEffect(() => {
    if (!active || !chief) return;
    run(chief.state?.());
    const timer = setInterval(() => run(chief.state?.()), STATE_MS);
    return () => clearInterval(timer);
  }, [active, chief, run]);
  /** Why messages cannot be sent right now */
  const off = !state ? undefined : !state.settings.enabled ? 'Ally is switched off as Chief of Staff. Turn it on in Settings.'
    : !state.configured ? 'Messages use Gemini Live. Add a Google Cloud project in Settings › Voice, or set GEMINI_API_KEY on this PC.' : undefined;

  const [entries, setEntries] = useState<ThreadEntry[]>([]);
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState<{ text: string; after: number }[]>([]);
  const [reply, setReply] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  // An old problem is not news when the page is opened again
  useEffect(() => { if (!active) { setError(''); setStateError(''); } }, [active]);
  const load = useCallback(async () => {
    const next = await chief?.thread?.().catch(() => undefined);
    if (!next) return;
    setEntries(old => old.length === next.length && JSON.stringify(old.at(-1)) === JSON.stringify(next.at(-1)) && !next.some((e, i) => e.kind === 'task' && JSON.stringify(e) !== JSON.stringify(old[i])) ? old : next);
    // A line is shown at once, and only until the saved conversation has it
    setSent(old => { const left = old.filter(line => !next.some(e => e.kind === 'message' && e.role === 'user' && e.at >= line.after && e.text === line.text.replace(/\s+/g, ' '))); return left.length === old.length ? old : left; });
  }, [chief]);
  useEffect(() => { if (!active) return; void load(); const timer = setInterval(load, THREAD_MS); return () => clearInterval(timer); }, [active, load]);
  useEffect(() => call?.onTyped?.(event => {
    if (event.type === 'transcript' && event.role === 'assistant') { setWaiting(false); setReply(text => text + String(event.text ?? '')); }
    else if (event.type === 'turn_complete') void load().then(() => { setReply(''); setWaiting(false); });
    else if (event.type === 'error') { setError(String(event.error ?? 'Ally could not answer.')); setWaiting(false); }
    else if (event.type === 'ended') {
      setWaiting(false);
      if (typeof event.unsent === 'string') { const unsent = event.unsent; setSent([]); setDraft(text => text || unsent); }
      void load().then(() => setReply(''));
    }
  }), [call, load]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || off || !call?.text) return;
    const line = { text, after: Date.now() - 1000 };
    setDraft(''); setError(''); setWaiting(!talking); setSent(old => [...old, line]);
    try { await call.text(text); } catch (e) {
      setError(plain(e)); setWaiting(false); setSent(old => old.filter(l => l !== line)); setDraft(current => current || text);
    }
  }, [draft, off, call, talking]);

  return useMemo(() => ({ api: chief, tab, setTab, memory, setMemory, soul, setSoul, state, stateError, run, off, entries, draft, setDraft, sent, reply, waiting, error, send }),
    [chief, tab, memory, soul, state, stateError, run, off, entries, draft, sent, reply, waiting, error, send]);
}

const Context = createContext<ReturnType<typeof useChiefValue> | null>(null);

/**
 * The conversation with Ally and what is being written, kept while the window switches between the
 * full page and the pill. `active`: one of them is showing, so keep it fresh.
 */
export function ChiefProvider({ active, talking, children }: { active: boolean; talking: boolean; children: React.ReactNode }) {
  return <Context.Provider value={useChiefValue(active, talking)}>{children}</Context.Provider>;
}

export function useChief() {
  const value = useContext(Context);
  if (!value) throw new Error('useChief needs a ChiefProvider');
  return value;
}
