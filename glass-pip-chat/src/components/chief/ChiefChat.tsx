import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Phone } from 'lucide-react';
import type { ThreadEntry } from '../../../electron/chief/thread';
import AgentPresence from '@/components/glow/AgentPresence';
import { GlassIconButton } from '@/components/liquid-glass/ally';
import { EngineDot } from '@/components/EngineTag';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';

const POLL_MS = 2000;
const TASK: Record<string, string> = { running: 'working', done: 'done', failed: 'failed', stopped: 'stopped' };
const plain = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
const minutes = (ms: number) => ms < 60_000 ? 'under a minute' : `${Math.round(ms / 60_000)} min`;

/** One conversation with Ally, typed or spoken, the same one the phone shows. */
export default function ChiefChat({ off, talk, onOpenChat }: {
  /** Why messages cannot be sent right now */
  off?: string;
  talk: { on: boolean; listening: boolean; toggle: () => void };
  onOpenChat: (chatId: string) => void;
}) {
  const chief = window.pip?.chief, call = window.pip?.call;
  const [entries, setEntries] = useState<ThreadEntry[]>([]);
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState<{ text: string; after: number }[]>([]);
  const [reply, setReply] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const near = useRef(true);

  const load = useCallback(async () => {
    const next = await chief?.thread?.().catch(() => undefined);
    if (!next) return;
    setEntries(old => old.length === next.length && JSON.stringify(old.at(-1)) === JSON.stringify(next.at(-1)) && !next.some((e, i) => e.kind === 'task' && JSON.stringify(e) !== JSON.stringify(old[i])) ? old : next);
    // A line is shown at once, and only until the saved conversation has it
    setSent(old => old.filter(line => !next.some(e => e.kind === 'message' && e.role === 'user' && e.at >= line.after && e.text === line.text.replace(/\s+/g, ' '))));
  }, [chief]);
  useEffect(() => { void load(); const timer = setInterval(load, POLL_MS); return () => clearInterval(timer); }, [load]);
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
  useEffect(() => { if (near.current && list.current) list.current.scrollTop = list.current.scrollHeight; }, [entries, sent, reply, waiting]);

  const send = async () => {
    const text = draft.trim();
    if (!text || off || !call?.text) return;
    const line = { text, after: Date.now() - 1000 };
    near.current = true;
    setDraft(''); setError(''); setWaiting(!talk.on); setSent(old => [...old, line]);
    try { await call.text(text); } catch (e) {
      setError(plain(e)); setWaiting(false); setSent(old => old.filter(l => l !== line)); setDraft(current => current || text);
    }
  };

  const bubble = (key: string, mine: boolean, text: string) => (
    <div key={key} className={cn('flex', mine && 'justify-end')}>
      <p className={cn('max-w-[85%] whitespace-pre-wrap break-words text-[14px] leading-relaxed', mine ? 'rounded-2xl bg-white/[0.09] px-3.5 py-2' : 'text-foreground/90')} style={{ userSelect: 'text' }}>{text}</p>
    </div>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={list} role="log" aria-label="Conversation with Ally" onScroll={e => { const el = e.currentTarget; near.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4 scrollbar-thin">
        {!entries.length && !sent.length && <p className="px-6 pt-10 text-center text-[13px] leading-relaxed text-foreground/50">Ask what your agents or the robot are doing, hand over a task, or have Ally do something on this PC.</p>}
        {entries.map(e => e.kind === 'message' ? bubble(e.id, e.role === 'user', e.text)
          : e.kind === 'call' ? e.voice && <p key={e.id} className="flex items-center justify-center gap-1.5 text-[11px] text-foreground/40"><Phone aria-hidden="true" className="size-3" />Voice call · {minutes(e.endedAt - e.at)}</p>
          : <button key={e.id} type="button" onClick={() => onOpenChat(e.chatId)} title="Open this chat" className="flex w-full items-center gap-2.5 rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-left hover:bg-white/[0.06]">
              <EngineDot provider={e.chatId.split(':')[0]} /><span className="min-w-0 flex-1 truncate text-[13px]">{e.title}</span>
              {e.state === 'running' && <Spinner aria-hidden="true" className="size-3.5 text-foreground/50" />}<span className={cn('text-xs', e.state === 'failed' ? 'text-red-300' : 'text-foreground/45')}>{TASK[e.state]}</span>
            </button>)}
        {sent.map((line, i) => bubble(`sent-${i}`, true, line.text))}
        {reply && bubble('reply', false, reply)}
        {waiting && !reply && <p role="status" className="flex items-center gap-2 text-[13px] text-foreground/50"><Spinner aria-hidden="true" className="size-3.5" />Ally is thinking…</p>}
      </div>
      {(error || off) && <p role={error ? 'alert' : undefined} className={cn('px-4 pb-1 text-xs', error ? 'text-red-300' : 'text-foreground/50')}>{error || off}</p>}
      <form onSubmit={e => { e.preventDefault(); void send(); }} className="m-3 mt-1.5 flex items-end gap-1.5 rounded-[22px] border border-white/10 bg-neutral-950/85 p-1.5 pl-4 focus-within:border-white/25">
        <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={1} maxLength={4000} aria-label="Message Ally, Chief of Staff" placeholder="Message Ally…" autoFocus
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          className="max-h-32 min-h-8 flex-1 resize-none bg-transparent py-1.5 text-[14px] leading-5 outline-none [field-sizing:content] placeholder:text-foreground/40" />
        <button type="button" onClick={talk.toggle} aria-pressed={talk.on} aria-label={talk.on ? 'Stop talking' : 'Talk to Ally'} title={talk.on ? 'Stop talking' : 'Talk to Ally'} className="grid size-8 shrink-0 place-items-center rounded-full transition-transform hover:scale-110 active:scale-95">
          <AgentPresence size={26} mood={talk.listening ? 'listening' : waiting ? 'busy' : 'idle'} sensing={talk.listening} trackGlobalCursor={false} />
        </button>
        <GlassIconButton type="submit" disabled={!draft.trim() || !!off} aria-label="Send to Ally"><ArrowUp className="size-4" strokeWidth={2.5} /></GlassIconButton>
      </form>
    </div>
  );
}
