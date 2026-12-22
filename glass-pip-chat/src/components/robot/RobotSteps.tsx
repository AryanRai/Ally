import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import type { RobotEvent, RobotView } from '../../../electron/robotWatch/feed';
import { RobotIcon, type RobotIconName } from './RobotIcon';

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** A step's icon in a soft disc of its own colour: violet for the AI, blue for the robot. */
function StepIcon({ event, className }: { event?: RobotEvent; className?: string }) {
  const [name, tone]: [RobotIconName, string] = !event || event.by === 'ai' ? ['ai', 'bg-violet-400/15 text-violet-200']
    : event.by === 'test' ? ['test', event.ok ? 'bg-emerald-400/15 text-emerald-200' : 'bg-red-400/15 text-red-200']
    : event.kind === 'result' ? [event.ok === false ? 'failed' : 'done', 'bg-sky-400/15 text-sky-200']
    : event.kind === 'problem' ? ['problem', 'bg-amber-400/15 text-amber-200']
    : [event.kind === 'walk' || event.kind === 'look' || event.kind === 'sighting' || event.kind === 'task' ? event.kind : 'robot', 'bg-sky-400/15 text-sky-200'];
  return <span className={cn('grid size-[22px] shrink-0 place-items-center rounded-full', tone, className)}><RobotIcon name={name} className="size-[13px]" /></span>;
}

const WHO = { ai: 'AI', robot: 'Robot', test: 'Test' } as const;

const SHOWN = 300;

/** What the AI chose and what the robot did, newest at the bottom. Click a step to jump there. */
export default function RobotSteps({ view, onSeek, className }: { view: RobotView; onSeek: (t: number) => void; className?: string }) {
  const list = useRef<HTMLOListElement>(null);
  const count = view.past.length;
  const steps = view.past.slice(-SHOWN);      // a live test can run for hours
  const from = count - steps.length;
  const toEnd = () => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; };
  useEffect(toEnd, [count]);
  // Text wraps again when the window changes size, which would leave the newest step out of sight
  useEffect(() => { const watcher = new ResizeObserver(toEnd); watcher.observe(list.current!); return () => watcher.disconnect(); }, []);
  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
    {/* The AI speaks rarely, so its current thought stays put while the robot's steps scroll */}
    {(view.ai || view.deciding) && <div aria-live="polite" className="mb-1 flex shrink-0 items-start gap-2 rounded-lg bg-violet-400/10 px-1.5 py-1.5 text-[13px] leading-[18px] text-violet-100">
      <StepIcon className={cn('-mt-0.5', view.deciding && 'animate-pulse')} />
      <span className="w-9 shrink-0 text-[10px] text-violet-200/60">AI</span>
      <span className="min-w-0 flex-1 break-words">{view.deciding || !view.ai ? 'Deciding what to do next…' : view.ai.kind === 'words' ? `“${view.ai.text}”` : view.ai.text}</span>
    </div>}
    <ol ref={list} aria-label="What the robot is thinking and doing" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto scrollbar-thin select-text">
      {!count && <li className="px-1.5 py-1 text-xs text-foreground/50">No steps yet.</li>}
      {steps.map((event, i) => (
        <li key={from + i}>
          <button type="button" onClick={() => onSeek(event.t)} title={`Jump to ${clock(event.t)}`} className={cn('flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left text-[13px] leading-[18px] hover:bg-white/5', i === steps.length - 1 ? 'text-foreground' : 'text-foreground/65')}>
            <StepIcon event={event} className="-mt-0.5" />
            <span className="w-9 shrink-0 text-[10px] text-foreground/45">{WHO[event.by]}</span>
            <span className={cn('min-w-0 flex-1 break-words', event.by === 'ai' && 'text-violet-100')}>{event.kind === 'words' ? `“${event.text}”` : event.text}</span>
            <span className="shrink-0 text-[10px] tabular-nums text-foreground/35">{clock(event.t)}</span>
          </button>
        </li>
      ))}
    </ol>
    </div>
  );
}
