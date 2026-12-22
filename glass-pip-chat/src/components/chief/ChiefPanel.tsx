import { useCallback, useEffect, useState } from 'react';
import { Phone, Video, X, Trash2, Clock, LoaderCircle, Hand } from 'lucide-react';
import AgentPresence from '@/components/glow/AgentPresence';
import { cn } from '@/lib/utils';
import { EngineDot } from '@/components/EngineTag';
import { LiveDot } from '@/components/robot/RobotLive';
import { clock } from '@/components/robot/RobotSteps';
import type { RobotFeedInfo } from '../../../electron/robotWatch/feed';
import ChiefChat from './ChiefChat';
import ChiefFreefall from './ChiefFreefall';

type ChiefState = NonNullable<Awaited<ReturnType<NonNullable<NonNullable<typeof window.pip>['chief']>['state']>>>;
type Tab = 'chat' | 'now' | 'memory' | 'soul' | 'checks' | 'settings';
const TABS: { id: Tab; label: string }[] = [
  { id: 'chat', label: 'Chat' }, { id: 'now', label: 'Now' }, { id: 'memory', label: 'Memory' }, { id: 'soul', label: 'Soul' }, { id: 'checks', label: 'Checks' }, { id: 'settings', label: 'Settings' },
];
const PROVIDER: Record<string, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', grok: 'Grok' };
const DOT: Record<string, string> = { claude: 'bg-orange-300', codex: 'bg-sky-300', antigravity: 'bg-violet-300', grok: 'bg-zinc-300' };

export function when(ts: number, now = Date.now()) {
  const d = Math.round((ts - now) / 60000);
  if (Math.abs(d) < 1) return 'now';
  if (Math.abs(d) < 60) return d > 0 ? `in ${d} min` : `${-d} min ago`;
  return new Date(ts).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

function Section({ title, children, empty }: { title: string; children?: React.ReactNode; empty?: string }) {
  const has = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <section className="mb-5">
      <h3 className="mb-1.5 px-1 text-xs font-medium text-foreground/50">{title}</h3>
      {has ? <div className="overflow-hidden rounded-xl border border-white/8 bg-white/[0.03]">{children}</div> : <p className="px-1 text-[13px] text-foreground/40">{empty}</p>}
    </section>
  );
}

function Toggle({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 border-b border-white/6 px-3 py-2.5 last:border-0">
      <span><span className="block text-[13px] text-foreground/90">{label}</span><span className="block text-xs text-foreground/45">{hint}</span></span>
      <input type="checkbox" role="switch" checked={value} onChange={e => onChange(e.target.checked)} className="mt-1 size-4 accent-white" />
    </label>
  );
}

/** Ally as your Chief of Staff: one place to see every agent, talk it through on a call, and tune it. */
export default function ChiefPanel({ onClose, onCall, onOpenChat, inCall, robots, talk, meeting, orbToChat, onOrbToChat }: {
  onClose: () => void;
  onCall: (video: boolean) => void;
  onOpenChat: (provider: string, id: string) => void;
  inCall?: boolean;
  robots?: { runs: RobotFeedInfo[]; folder: string; issue: string; onOpen: (id: string) => void; onChooseFolder: () => void };
  talk: { on: boolean; listening: boolean; toggle: () => void };
  /** Meeting controls for the open chat */
  meeting?: React.ReactNode;
  /** The orb talks straight to the open chat instead of to Ally */
  orbToChat?: boolean;
  onOrbToChat?: (on: boolean) => void;
}) {
  const api = window.pip?.chief;
  const [state, setState] = useState<ChiefState | null>(null);
  const [tab, setTab] = useState<Tab>('chat');
  const [memory, setMemory] = useState('');
  const [soul, setSoul] = useState<string | null>(null);
  const [error, setError] = useState('');
  const run = useCallback((p: Promise<ChiefState> | undefined) => { void p?.then(setState).catch(e => setError(String(e?.message ?? e))); }, []);
  useEffect(() => {
    if (!api) return;
    run(api.state());
    const t = setInterval(() => run(api.state()), 5000);
    return () => clearInterval(t);
  }, [api, run]);

  const open = (chatId: string) => { const i = chatId.indexOf(':'); if (i > 0) onOpenChat(chatId.slice(0, i), chatId.slice(i + 1)); };

  return (
    <div className="flex h-full min-h-0 flex-col bg-black/40">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
        <AgentPresence size={40} mood={inCall ? 'listening' : state?.running.length ? 'busy' : 'idle'} sensing={false} trackGlobalCursor={false} />
        <div className="min-w-0 flex-1">
          <h2 className="font-tanker text-xl leading-none tracking-wide">ALLY</h2>
          <p className="mt-1 truncate text-xs text-foreground/55">
            {state ? `Chief of Staff · ${state.running.length} running · ${state.waiting.length} waiting on you` : 'Chief of Staff'}
          </p>
        </div>
        <div className="flex gap-1" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <button type="button" onClick={() => onCall(false)} aria-label="Voice call" title="Voice call" className="grid size-9 place-items-center rounded-full text-foreground/80 hover:bg-white/10"><Phone className="size-[18px]" /></button>
          <button type="button" onClick={() => onCall(true)} aria-label="Video call" title="Video call" className="grid size-9 place-items-center rounded-full text-foreground/80 hover:bg-white/10"><Video className="size-[18px]" /></button>
          <button type="button" onClick={onClose} aria-label="Close" title="Back to chats" className="grid size-9 place-items-center rounded-full text-foreground/60 hover:bg-white/10"><X className="size-[18px]" /></button>
        </div>
      </header>

      <div role="tablist" aria-label="Chief" className="flex gap-1 border-b border-border px-3 py-2">
        {TABS.map(t => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
          className={cn('rounded-full px-3 py-1 text-xs font-medium transition-colors', tab === t.id ? 'bg-white/12 text-foreground' : 'text-foreground/55 hover:text-foreground')}>{t.label}</button>)}
      </div>

      {tab === 'chat' && api && <ChiefChat talk={talk} onOpenChat={open}
        off={!state ? undefined : !state.settings.enabled ? 'Ally is switched off as Chief of Staff. Turn it on in Settings.' : !state.configured ? 'Messages use Gemini Live. Add a Google Cloud project in Settings › Voice, or set GEMINI_API_KEY on this PC.' : undefined} />}
      <div className={cn('min-h-0 flex-1 overflow-y-auto px-4 py-4 scrollbar-thin', tab === 'chat' && api && 'hidden')}>
        {!api && <p className="text-sm text-foreground/50">The Chief of Staff runs in the Ally desktop app.</p>}
        {error && <p role="alert" className="mb-3 text-xs text-red-300">{error}</p>}
        {state && !state.configured && (
          <p className="mb-4 rounded-xl border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs leading-relaxed text-amber-100/80">
            Calls use Gemini Live. Add a Google Cloud project in Settings › Voice, or set GEMINI_API_KEY on this PC. Chat and local voice work without it.
          </p>
        )}

        {state && tab === 'now' && <>
          <Section title="Waiting on you" empty="Nothing needs you right now.">
            {state.waiting.map(w => (
              <button key={w.id} type="button" onClick={() => open(w.chatId)} className="flex w-full items-center gap-2.5 border-b border-white/6 px-3 py-2.5 text-left last:border-0 hover:bg-white/[0.04]">
                <Hand className="size-4 shrink-0 text-amber-200" />
                <span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{w.title}</span><span className="flex items-center gap-1.5 text-xs text-foreground/45"><EngineDot provider={w.chatId.split(':')[0]} />{PROVIDER[w.chatId.split(':')[0]] ?? 'Agent'} · {w.kind === 'approval' ? 'approval, confirm on a device' : 'question'}</span></span>
              </button>
            ))}
          </Section>
          <Section title="Agents working" empty="No agents are running.">
            {state.running.map(r => (
              <button key={`${r.provider}:${r.id}`} type="button" onClick={() => onOpenChat(r.provider, r.id)} className="flex w-full items-center gap-2.5 border-b border-white/6 px-3 py-2.5 text-left last:border-0 hover:bg-white/[0.04]">
                <span className={cn('size-2 shrink-0 rounded-full', DOT[r.provider] ?? 'bg-white/60')} />
                <span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{r.title || 'Untitled'}</span><span className="flex min-w-0 items-center gap-1.5 truncate text-xs text-foreground/45"><EngineDot provider={r.provider} />{PROVIDER[r.provider] ?? r.provider}{r.activity ? ` · ${r.activity}` : ''}</span></span>
                <LoaderCircle className="size-3.5 shrink-0 animate-spin text-foreground/40" />
              </button>
            ))}
          </Section>
          {robots && <Section title="Robots" empty="">
            {robots.issue && <p role="alert" className="border-b border-white/6 px-3 py-2 text-xs text-amber-200">{robots.issue}</p>}
            {robots.runs.slice(0, 4).map(run => (
              <button key={run.id} type="button" onClick={() => robots.onOpen(run.id)} className="flex w-full items-center gap-2.5 border-b border-white/6 px-3 py-2.5 text-left hover:bg-white/[0.04]">
                <span className="grid size-2 shrink-0 place-items-center">{run.live ? <LiveDot /> : <EngineDot provider="robot" />}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{run.title}</span><span className="block truncate text-xs text-foreground/45">{run.live ? `Live${run.machine ? ` · ${run.machine}` : ''}` : [run.ok === undefined ? '' : run.ok ? 'Passed' : 'Failed', clock(run.duration)].filter(Boolean).join(' · ')}</span></span>
              </button>
            ))}
            <button type="button" onClick={robots.onChooseFolder} title={robots.folder} className="w-full px-3 py-2 text-left text-xs text-foreground/50 hover:bg-white/[0.04] hover:text-foreground">{robots.folder ? 'Change recordings folder' : 'Choose the folder with your robot recordings'}</button>
          </Section>}
          <section aria-label="On this PC" className="mb-5 space-y-2">
            <h3 className="mb-1.5 px-1 text-xs font-medium text-foreground/50">On this PC</h3>
            {meeting && <div className="overflow-hidden rounded-xl border border-white/8 bg-white/[0.03] px-1 [&>*]:border-t-0">{meeting}</div>}
            <ChiefFreefall />
          </section>
          <Section title="Recent" empty="Nothing yet. Ask Ally to hand something over.">
            {state.ledger.slice().reverse().slice(0, 20).map((e, i) => (
              <div key={i} className="flex gap-3 border-b border-white/6 px-3 py-2 last:border-0">
                <span className="w-16 shrink-0 text-xs tabular-nums text-foreground/40">{when(e.at)}</span>
                <span className="min-w-0 flex-1 text-[13px] text-foreground/80">{e.text}</span>
              </div>
            ))}
          </Section>
        </>}

        {state && tab === 'memory' && <>
          <form className="mb-4 flex gap-2" onSubmit={e => { e.preventDefault(); if (memory.trim()) { run(api?.remember(memory.trim())); setMemory(''); } }}>
            <input value={memory} onChange={e => setMemory(e.target.value)} placeholder="Something Ally should remember…" aria-label="New memory"
              className="h-9 flex-1 rounded-full border border-white/10 bg-white/[0.04] px-4 text-[13px] outline-none focus:border-white/25" />
            <button type="submit" disabled={!memory.trim()} className="h-9 rounded-full bg-white px-4 text-xs font-medium text-black disabled:opacity-40">Remember</button>
          </form>
          <Section title="Ally remembers" empty="No memories yet.">
            {state.memories.slice().reverse().map(m => (
              <div key={m.id} className="group flex items-start gap-2 border-b border-white/6 px-3 py-2.5 last:border-0">
                <span className="min-w-0 flex-1 text-[13px] text-foreground/85">{m.text}</span>
                <button type="button" onClick={() => run(api?.forget(m.id))} aria-label={`Forget ${m.text}`} className="opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"><Trash2 className="size-3.5 text-foreground/50 hover:text-red-300" /></button>
              </div>
            ))}
          </Section>
        </>}

        {state && tab === 'soul' && <>
          <p className="mb-2 text-xs text-foreground/50">SOUL.md: who Ally is on calls, how it talks and what it may decide on its own. Safety rules for approvals always apply.</p>
          <textarea value={soul ?? state.soul} onChange={e => setSoul(e.target.value)} aria-label="Soul"
            className="h-72 w-full resize-y rounded-xl border border-white/10 bg-white/[0.03] p-3 font-mono text-xs leading-relaxed outline-none focus:border-white/25" />
          <div className="mt-2 flex justify-end gap-2">
            {soul !== null && <button type="button" onClick={() => setSoul(null)} className="h-8 rounded-full px-3 text-xs text-foreground/60 hover:bg-white/10">Discard</button>}
            <button type="button" disabled={soul === null} onClick={() => { run(api?.setSoul(soul ?? '')); setSoul(null); }} className="h-8 rounded-full bg-white px-4 text-xs font-medium text-black disabled:opacity-40">Save</button>
          </div>
        </>}

        {state && tab === 'checks' && (
          <Section title="Scheduled checks" empty="No checks scheduled. Ask Ally to check on something later.">
            {state.checks.map(c => (
              <div key={c.id} className="flex items-start gap-2.5 border-b border-white/6 px-3 py-2.5 last:border-0">
                <Clock className="mt-0.5 size-4 shrink-0 text-foreground/45" />
                <span className="min-w-0 flex-1"><span className="block text-[13px]">{c.prompt}</span><span className="block text-xs text-foreground/45">{when(c.dueAt)}{c.everyMinutes ? ` · every ${c.everyMinutes} min` : ''}</span></span>
                <button type="button" onClick={() => run(api?.cancelCheck(c.id))} className="h-7 rounded-full px-2.5 text-xs text-foreground/60 hover:bg-white/10">Cancel</button>
              </div>
            ))}
          </Section>
        )}

        {state && tab === 'settings' && <>
          <Section title="Chief of Staff">
            <Toggle label="Use Ally as Chief of Staff on calls" hint="Off: calls are a plain voice assistant with no agent tools." value={state.settings.enabled} onChange={v => run(api?.setSettings({ enabled: v }))} />
            {onOrbToChat && <Toggle label="The orb talks straight to the open chat" hint="Off: pressing the orb in a chat talks to Ally, who can pass things on to that chat." value={!!orbToChat} onChange={onOrbToChat} />}
            <Toggle label="Speak updates during calls" hint="Agents finishing or waiting on you are mentioned briefly." value={state.settings.speakUpdates} onChange={v => run(api?.setSettings({ speakUpdates: v }))} />
            <Toggle label="Proactive audio" hint="Ally may stay quiet when speech isn't meant for it." value={state.settings.proactiveAudio} onChange={v => run(api?.setSettings({ proactiveAudio: v }))} />
            <Toggle label="Proactive video" hint="While you share camera or screen, Ally may comment on what it sees." value={state.settings.video} onChange={v => run(api?.setSettings({ video: v }))} />
          </Section>
          <Section title="Thinking">
            <div className="flex gap-1 p-2">
              {(['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'] as const).map(level => (
                <button key={level} type="button" aria-pressed={state.settings.thinking === level} onClick={() => run(api?.setSettings({ thinking: level }))}
                  className={cn('flex-1 rounded-lg py-1.5 text-xs capitalize', state.settings.thinking === level ? 'bg-white/12 text-foreground' : 'text-foreground/55 hover:bg-white/[0.05]')}>{level.toLowerCase()}</button>
              ))}
            </div>
          </Section>
          <p className="px-1 text-xs leading-relaxed text-foreground/45">Verbal answers on calls only cover low-risk questions. Passwords, payments, permission prompts and Send/Pay/Delete actions always go to a device for explicit confirmation.</p>
        </>}
      </div>
    </div>
  );
}
