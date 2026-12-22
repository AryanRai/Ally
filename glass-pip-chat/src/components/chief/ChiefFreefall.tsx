import { useEffect, useState } from 'react';
import { MousePointer2, Square } from 'lucide-react';
import type { State } from '../../../electron/freefall/session';

type Status = { issue: string; models: string[]; task?: State };
const working = (task?: State) => !!task && ['approving', 'running', 'stopping'].includes(task.phase);
const PHASE: Record<State['phase'], string> = { approving: 'waiting for your OK', running: 'working', stopping: 'stopping', finished: 'finished', error: 'failed', stopped: 'stopped' };
const modeName = (task: State) => task.mode === 'live' ? 'Controlling this PC' : 'Preview';

function useFreefall(watching: boolean) {
  const api = window.pip?.freefall;
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState('');
  const busy = working(status?.task);
  useEffect(() => {
    if (!api) return;
    let mounted = true;
    const check = async () => {
      try { const next = await api.status(); if (mounted) setStatus(next); } catch { if (mounted) setError('Freefall is unavailable. Restart Ally.'); }
    };
    void check();
    const timer = setInterval(check, watching || busy ? 1000 : 5000);
    return () => { mounted = false; clearInterval(timer); };
  }, [api, watching, busy]);
  return { api, status, setStatus, error, setError, busy };
}

const StopButton = ({ onStop }: { onStop: () => void }) => <button type="button" onClick={onStop} className="flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs text-red-300 hover:bg-red-400/10"><Square size={11} />Stop</button>;

/** Freefall as one of the Chief of Staff's jobs: type it here, or ask Ally on a call. */
export default function ChiefFreefall() {
  const { api, status, setStatus, error, setError, busy } = useFreefall(true);
  const [draft, setDraft] = useState('');
  const [model, setModel] = useState('');
  const [sending, setSending] = useState(false);
  if (!api) return null;
  const task = status?.task;
  const start = async (mode: 'preview' | 'live') => {
    if (sending || busy) return;
    setError(''); setSending(true);
    try {
      const next = await api.start({ text: draft.trim(), mode, model: model || status?.models[0] });
      setStatus(old => old && { ...old, task: next });
      setDraft('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not start Freefall.'); } finally { setSending(false); }
  };
  const disabled = !status || !!status.issue || !draft.trim() || sending || busy;
  return (
    <section aria-label="Freefall">
      <div className="space-y-2 rounded-xl border border-white/8 bg-white/[0.03] p-3">
        <h4 className="flex items-center gap-1.5 text-[13px] text-foreground/85"><MousePointer2 aria-hidden="true" className="size-3.5" />Freefall</h4>
        {status?.issue ? <p role="alert" className="text-xs text-amber-300">{status.issue}</p> : <>
          <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={2} maxLength={4000} aria-label="Screen task" placeholder="Find the export menu and show me the steps…"
            className="w-full resize-none rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-[13px] outline-none placeholder:text-foreground/35 focus:border-white/25" />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button type="button" disabled={disabled} onClick={() => void start('preview')} className="h-8 rounded-full bg-white px-3.5 font-medium text-black disabled:opacity-40">Show me the steps</button>
            <button type="button" disabled={disabled} onClick={() => void start('live')} className="h-8 rounded-full border border-white/20 px-3.5 disabled:opacity-40">Do it for me…</button>
            <select aria-label="Freefall model" value={model || status?.models[0] || ''} onChange={e => setModel(e.target.value)} className="ml-auto min-w-0 rounded-md bg-transparent py-1 text-foreground/55 outline-none">
              {status?.models.map(m => <option className="bg-zinc-900 text-white" value={m} key={m}>{m.replace('gemini-', 'Gemini ').replace('-flash', ' Flash').replace('-lite', ' Lite')}</option>)}
            </select>
          </div>
        </>}
        {task && <div className="border-t border-white/8 pt-2 text-xs">
          <div className="flex items-center justify-between gap-2"><span role="status" className={busy ? 'text-amber-200' : 'text-foreground/60'}>{modeName(task)} · {PHASE[task.phase]}</span>{busy && <StopButton onStop={() => void api.stop(task.id)} />}</div>
          {task.lines.slice(-6).map((line, i) => <p key={i} className="mt-1 break-words text-[11px] text-foreground/60">{line}</p>)}
          {task.summary && <p className="mt-1 whitespace-pre-wrap break-words text-foreground/80">{task.summary}</p>}
        </div>}
        <p className="text-[11px] leading-relaxed text-foreground/40">Freefall shares this display with Gemini after you confirm. Press Esc twice to stop it.</p>
        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      </div>
    </section>
  );
}

/** Keeps Stop within reach in every chat, but only while Freefall is working. */
export function FreefallRunning() {
  const { api, status, busy } = useFreefall(false);
  const task = status?.task;
  if (!api || !task || !busy) return null;
  return (
    <section aria-label="Freefall" className="flex items-center gap-2 border-t border-white/10 px-3 py-1 text-xs" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <MousePointer2 aria-hidden="true" className="size-3.5 shrink-0 text-amber-200" />
      <span role="status" className="min-w-0 flex-1 truncate text-amber-200">{modeName(task)} · {task.lines.at(-1) ?? PHASE[task.phase]}</span>
      <StopButton onStop={() => void api.stop(task.id)} />
    </section>
  );
}
