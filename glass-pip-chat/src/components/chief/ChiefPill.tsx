import { useEffect, useRef } from 'react';
import { ArrowUp, Mic, Phone, Undo2 } from 'lucide-react';
import { SpinIcon } from '@/components/ui/spinner';
import CompactUserMessage from '@/components/chat/CompactUserMessage';
import WatchReplyContent from '@/components/chat/WatchReplyContent';
import { cn } from '@/lib/utils';
import { useChief } from './ChiefProvider';

/** Ally's input in the pill, where a chat has its own. */
export function ChiefPillInput() {
  const { draft, setDraft, send, off } = useChief();
  return (
    <form onSubmit={e => { e.preventDefault(); void send(); }} className="flex min-w-0 flex-1 items-center rounded-[18px] border border-white/10 bg-white/[0.06] pl-3 pr-1 transition-colors focus-within:border-white/30">
      <input id="quick-input" type="text" aria-label="Message Ally, Chief of Staff" placeholder="Message Ally…" maxLength={4000} value={draft} onChange={e => setDraft(e.target.value)}
        className="min-w-0 flex-1 bg-transparent py-1.5 text-[13px] font-light outline-none placeholder:text-foreground/35" />
      <button type="submit" disabled={!draft.trim() || !!off} aria-label="Send to Ally" title="Send" className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-background transition-colors disabled:opacity-30"><ArrowUp className="size-3.5" /></button>
    </form>
  );
}

/** What the agents are doing and the last exchange with Ally, under the pill. */
export function ChiefPillView({ talk, onCall, onExpand, onBack }: {
  talk: { on: boolean; listening: boolean; toggle: () => void };
  onCall: () => void;
  /** Opens the full page */
  onExpand: () => void;
  /** Back to the open chat */
  onBack: () => void;
}) {
  const { state, entries, sent, reply, waiting, error, off, setTab } = useChief();
  const messages = entries.filter(e => e.kind === 'message');
  const last = messages.at(-1);
  const question = sent.at(-1)?.text ?? messages.filter(e => e.role === 'user').at(-1)?.text;
  // Nothing old is shown as the answer to a question still being answered
  const answer = reply || (sent.length || waiting || last?.role !== 'chief' ? '' : last.text);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (reply && panel.current) panel.current.scrollTop = panel.current.scrollHeight; }, [reply]);
  const button = 'grid size-7 shrink-0 place-items-center rounded-[8px] text-foreground/55 transition-colors hover:bg-white/8 hover:text-foreground [&>svg]:size-3.5';
  return (
    <div className="space-y-1.5 px-2 pb-1.5" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => { setTab('now'); onExpand(); }} title="See everything that is running" className="min-w-0 flex-1 truncate py-1 text-left text-[11px] text-foreground/55 hover:text-foreground/80">
          {state ? <>Chief of Staff · {state.running.length} running{!!state.waiting.length && <span className="text-amber-200"> · {state.waiting.length} waiting on you</span>}</> : 'Chief of Staff'}
        </button>
        <button type="button" onClick={talk.toggle} aria-pressed={talk.on} aria-label={talk.on ? 'Stop talking' : 'Talk to Ally'} title={talk.on ? 'Stop talking' : 'Talk to Ally'} className={cn(button, talk.on && 'bg-white/12 text-foreground')}><Mic /></button>
        <button type="button" onClick={onCall} aria-label="Voice call" title="Voice call" className={button}><Phone /></button>
        <button type="button" onClick={onBack} aria-label="Back to your chat" title="Back to your chat" className={button}><Undo2 /></button>
      </div>
      {question && <CompactUserMessage key={question} content={question} />}
      {answer && <div ref={panel} role="region" aria-label="Ally's answer" tabIndex={0} style={{ userSelect: 'text' }} className="max-h-48 overflow-y-auto overscroll-contain break-words rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[13px] [overflow-wrap:anywhere] scrollbar-thin">
        <WatchReplyContent content={answer} streaming={!!reply} compact />
      </div>}
      {waiting && !reply && <p role="status" className="flex items-center gap-2 text-xs text-foreground/50"><SpinIcon className="size-3" />Ally is thinking…</p>}
      {(error || off) && <p role={error ? 'alert' : undefined} className={cn('text-xs', error ? 'text-red-300' : 'text-foreground/50')}>{error || off}</p>}
    </div>
  );
}
