import { motion } from 'motion/react';
import { cn } from '@/lib/utils';
import { GlassIconButton } from '@/components/liquid-glass/ally';
import { RobotIcon, type RobotIconName } from './RobotIcon';
import type { RobotEvent } from '../../../electron/robotWatch/feed';
import type { RobotWatch } from '@/hooks/useRobotWatch';

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** A step's icon in a soft disc of its own colour: violet for the AI, blue for the robot. */
export function StepIcon({ event, className }: { event?: RobotEvent; className?: string }) {
  const [name, tone]: [RobotIconName, string] = !event || event.by === 'ai' ? ['ai', 'bg-violet-400/15 text-violet-200']
    : event.by === 'test' ? ['test', event.ok ? 'bg-emerald-400/15 text-emerald-200' : 'bg-red-400/15 text-red-200']
    : event.kind === 'result' ? [event.ok === false ? 'failed' : 'done', 'bg-sky-400/15 text-sky-200']
    : event.kind === 'problem' ? ['problem', 'bg-amber-400/15 text-amber-200']
    : [event.kind === 'walk' || event.kind === 'look' || event.kind === 'sighting' || event.kind === 'task' ? event.kind : 'robot', 'bg-sky-400/15 text-sky-200'];
  return <span className={cn('grid size-[22px] shrink-0 place-items-center rounded-full', tone, className)}><RobotIcon name={name} className="size-[13px]" /></span>;
}

const WHO = { ai: 'AI', robot: 'Robot', test: 'Test' } as const;

function Line({ event, fallback, strong }: { event?: RobotEvent; fallback?: string; strong?: boolean }) {
  const text = fallback ?? event?.text ?? '';
  return (
    <div className="flex min-w-0 items-start gap-2">
      <StepIcon event={event} className={cn(!event && 'animate-pulse')} />
      <span className="w-9 shrink-0 pt-[4px] text-[10px] text-foreground/45">{event ? WHO[event.by] : 'AI'}</span>
      {/* Entrance only: waiting for an exit would leave the old step on screen */}
      <motion.p
        key={text}
        initial={{ opacity: 0.3, y: 5 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.14 }}
        title={text}
        className={cn('line-clamp-2 min-w-0 flex-1 break-words pt-[2px] text-[13px] leading-[18px]', strong ? 'text-foreground' : 'text-foreground/65')}
      >{text}</motion.p>
    </div>
  );
}

/** The live robot under the pill: what the AI chose, and what the robot is doing about it. */
export default function RobotStrip({ watch, onOpen }: { watch: RobotWatch; onOpen?: () => void }) {
  const { feed, view } = watch;
  if (!feed || !view) return null;
  const button = '!size-7 [&_svg]:!size-3.5';
  return (
    <section aria-label="Robot" className="mx-2 mb-1.5 rounded-xl border border-white/10 bg-black/25 px-2 pb-2 pt-1.5" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <div className="flex items-center gap-1.5 text-[10px] text-foreground/50">
        <span className="min-w-0 flex-1 truncate">{feed.title}</span>
        <span className="shrink-0 rounded bg-white/8 px-1 py-px">{feed.source === 'live' ? 'Live' : 'Replay'}</span>
        <span className="shrink-0 tabular-nums">{clock(watch.now)}</span>
        <GlassIconButton className={button} onClick={watch.toggle} aria-label={watch.playing ? 'Pause robot replay' : 'Play robot replay'}><RobotIcon name={watch.playing ? 'pause' : 'play'} /></GlassIconButton>
        <GlassIconButton className={cn(button, '!text-[10px]')} onClick={watch.cycleSpeed} aria-label={`Replay speed ${watch.speed}×`}>{watch.speed}×</GlassIconButton>
        {onOpen && <GlassIconButton className={button} onClick={onOpen} aria-label="Open robot view" title="Camera, map and history"><RobotIcon name="expand" /></GlassIconButton>}
        <GlassIconButton className={button} onClick={watch.close} aria-label="Stop watching the robot"><RobotIcon name="close" /></GlassIconButton>
      </div>
      {/* Fixed room for both lines, so the window does not jump as the text changes */}
      <div className="flex min-h-[58px] flex-col justify-center gap-1" aria-live="polite">
        {view.deciding ? <Line fallback="Deciding what to do next…" /> : view.ai && <Line event={view.ai} />}
        {view.robot && <Line event={view.robot} strong />}
      </div>
    </section>
  );
}
