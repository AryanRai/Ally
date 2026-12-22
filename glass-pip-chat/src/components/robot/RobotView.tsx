import { useEffect, useMemo, useRef } from 'react';
import { cn } from '@/lib/utils';
import { GlassIconButton, GlassSlider } from '@/components/liquid-glass/ally';
import { floorInPicture, type RobotFeed, type RobotView as View } from '../../../electron/robotWatch/feed';
import type { RobotWatch } from '@/hooks/useRobotWatch';
import { RobotIcon } from './RobotIcon';
import { clock, StepIcon } from './RobotStrip';

function Camera({ watch, feed, view }: { watch: RobotWatch; feed: RobotFeed; view: View }) {
  const ref = useRef<HTMLVideoElement>(null);
  const { now, playing, speed, videoUrl } = watch;
  // The feed's clock leads; the picture follows and is only nudged when it drifts.
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.playbackRate = speed;
    if (Math.abs(video.currentTime - now) > (playing ? 0.35 * speed : 0.05)) video.currentTime = now;
    if (playing && video.paused) void video.play().catch(() => {});
    if (!playing && !video.paused) video.pause();
  }, [now, playing, speed, videoUrl]);
  const goal = feed.camera && view.pose && view.target && floorInPicture(feed.camera, view.pose, view.target);
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black/50">
      {videoUrl ? <video ref={ref} src={videoUrl} muted playsInline preload="auto" className="size-full object-cover" aria-label="Robot head camera" />
        : <p className="grid size-full place-items-center text-xs text-foreground/50">{feed.video ? 'Loading camera…' : 'No camera in this recording'}</p>}
      {goal && (
        <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${goal.u * 100}%`, top: `${goal.v * 100}%` }} aria-label={`Heading here, ${goal.distance.toFixed(1)} metres`}>
          <span className="absolute -inset-2 animate-ping rounded-full border border-sky-300/60" />
          <span className="block size-3.5 rounded-full border-2 border-sky-300 bg-sky-300/30" />
          <span className="absolute left-1/2 top-5 -translate-x-1/2 whitespace-nowrap rounded bg-black/65 px-1 text-[10px] text-sky-100">{goal.distance.toFixed(1)} m</span>
        </div>
      )}
    </div>
  );
}

function Map({ feed, view }: { feed: RobotFeed; view: View }) {
  const box = useMemo(() => {
    const points = [...feed.poses.map(p => [p.x, p.y]), ...feed.events.flatMap(e => e.target ? [e.target] : []), [0, 0]];
    const xs = points.map(p => p[0]), ys = points.map(p => -p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const size = Math.max(x1 - x0, y1 - y0, 3) + 2;
    return { x: (x0 + x1 - size) / 2, y: (y0 + y1 - size) / 2, size };
  }, [feed]);
  const unit = box.size / 100;
  const walked = feed.poses.filter(p => p.t <= (view.pose?.t ?? 0));
  const seen = view.past.filter(e => e.kind === 'sighting' && e.target);
  const { pose, target } = view;
  return (
    <svg viewBox={`${box.x} ${box.y} ${box.size} ${box.size}`} role="img" aria-label="Map of where the robot has walked" className="aspect-square w-full rounded-xl bg-black/35">
      <polyline points={walked.map(p => `${p.x},${-p.y}`).join(' ')} fill="none" stroke="rgba(125,211,252,.65)" strokeWidth={unit * 1.4} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={0} cy={0} r={unit * 1.8} fill="rgba(255,255,255,.45)" />
      {seen.map((e, i) => <circle key={i} cx={e.target![0]} cy={-e.target![1]} r={unit * 2.2} fill="none" stroke="rgb(252,211,77)" strokeWidth={unit} />)}
      {pose && target && <line x1={pose.x} y1={-pose.y} x2={target[0]} y2={-target[1]} stroke="rgba(125,211,252,.6)" strokeWidth={unit * .7} strokeDasharray={`${unit * 2} ${unit * 2}`} />}
      {target && <circle cx={target[0]} cy={-target[1]} r={unit * 2.4} fill="rgba(125,211,252,.35)" stroke="rgb(125,211,252)" strokeWidth={unit * .8} />}
      {pose && <path d="M4,0 L-3,2.8 L-1.4,0 L-3,-2.8 Z" fill="white" transform={`translate(${pose.x} ${-pose.y}) rotate(${-pose.yaw * 180 / Math.PI}) scale(${unit * 1.1})`} />}
    </svg>
  );
}

/** Camera, map and the full story of one robot run. */
export default function RobotView({ watch, onClose }: { watch: RobotWatch; onClose: () => void }) {
  const { feed, view } = watch;
  const list = useRef<HTMLOListElement>(null);
  const count = view?.past.length ?? 0;
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [count]);
  if (!feed || !view) return null;
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2.5" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <div className="flex items-center gap-2 text-xs" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
        <div style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <GlassIconButton onClick={onClose} aria-label="Back to chat"><RobotIcon name="back" /></GlassIconButton>
        </div>
        <h2 className="min-w-0 flex-1 truncate text-sm">{feed.robot} · {feed.title}</h2>
        <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] text-foreground/60">{feed.source === 'live' ? 'Live' : 'Replay'}</span>
      </div>
      <div className="grid shrink-0 grid-cols-[minmax(0,16fr)_minmax(0,9fr)] gap-2">
        <Camera watch={watch} feed={feed} view={view} />
        <Map feed={feed} view={view} />
      </div>
      <div className="flex items-center gap-2.5 text-[11px] text-foreground/60">
        <GlassIconButton onClick={watch.toggle} aria-label={watch.playing ? 'Pause' : 'Play'} className="!size-9 [&_svg]:!size-4"><RobotIcon name={watch.playing ? 'pause' : 'play'} /></GlassIconButton>
        <GlassSlider label="Replay position" min={0} max={feed.duration} step={0.1} value={watch.now} onChange={watch.seek} color="#7dd3fc" />
        <span className="tabular-nums">{clock(watch.now)} / {clock(feed.duration)}</span>
        <GlassIconButton onClick={watch.cycleSpeed} aria-label={`Replay speed ${watch.speed}×`} className="!text-[11px]">{watch.speed}×</GlassIconButton>
      </div>
      {!feed.hasReasoning && <p className="text-[11px] text-foreground/45">This recording has the AI's choices, but not its reasoning.</p>}
      <ol ref={list} aria-label="What happened" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto select-text">
        {view.past.map((event, i) => (
          <li key={`${event.t}-${i}`}>
            <button type="button" onClick={() => watch.seek(event.t)} className={cn('flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left text-[13px] leading-[18px] hover:bg-white/5', i === count - 1 ? 'text-foreground' : 'text-foreground/65')}>
              <span className="w-8 shrink-0 text-[10px] tabular-nums text-foreground/40">{clock(event.t)}</span>
              <StepIcon event={event} className="-mt-0.5" />
              <span className={cn('min-w-0 flex-1 break-words', event.by === 'ai' && 'text-violet-100')}>{event.kind === 'words' ? `“${event.text}”` : event.text}</span>
            </button>
          </li>
        ))}
        {view.deciding && <li className="flex items-center gap-2 px-1.5 py-1 text-[13px] text-violet-200/70"><span className="w-8" /><StepIcon className="animate-pulse" />Deciding what to do next…</li>}
      </ol>
    </div>
  );
}
