import { useEffect, useMemo, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Spinner } from '@/components/ui/spinner';
import { GlassIconButton, GlassSlider } from '@/components/liquid-glass/ally';
import { floorInPicture, viewAt, type RobotFeed, type RobotView as View } from '../../../electron/robotWatch/feed';
import type { RobotWatch } from '@/hooks/useRobotWatch';
import LiveCamera from './LiveCamera';
import { RobotIcon } from './RobotIcon';
import { LiveDot } from './RobotLive';
import RobotPicker from './RobotPicker';
import RobotSteps, { clock } from './RobotSteps';

function Camera({ watch, feed, view }: { watch: RobotWatch; feed: RobotFeed; view: View }) {
  const ref = useRef<HTMLVideoElement>(null);
  const { now, playing, speed, videoUrl, pictureUrl } = watch;
  const status = feed.source !== 'live' ? 'Replay' : feed.live ? 'Live' : feed.ended ? 'Finished' : 'No signal';
  // The feed's clock leads; the picture follows and is only nudged when it drifts.
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.playbackRate = speed;
    // The last steps can come after the last picture. Playing an ended video would start it again.
    const length = video.duration || Infinity, running = playing && now < length;
    if (Math.abs(video.currentTime - Math.min(now, length)) > (running ? 0.35 * speed : 0.05)) video.currentTime = Math.min(now, length);
    if (running && video.paused) void video.play().catch(() => {});
    if (!running && !video.paused) video.pause();
  }, [now, playing, speed, videoUrl]);
  // Live pictures are a few seconds behind the steps, so the target is marked for the moment in the picture
  const [picture, setPicture] = useState<{ id: string; t: number }>();
  const moving = watch.streaming && !videoUrl && picture?.id === feed.id;
  const then = moving && feed.camera ? viewAt(feed, picture.t) : view;
  const goal = (videoUrl || playing) && feed.camera && then.pose && then.target && floorInPicture(feed.camera, then.pose, then.target);
  const note = playing || videoUrl ? '' : feed.filming ? (feed.ended ? 'Making the video…' : 'Paused. You can watch it all when the run ends.') : feed.video ? 'Loading the video…' : pictureUrl ? 'Only the newest picture of this run was kept' : '';
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black/50">
      {videoUrl ? <video ref={ref} src={videoUrl} muted playsInline preload="auto" className="size-full object-cover" aria-label="Robot head camera" />
        : <>
          {watch.streaming && <LiveCamera key={feed.id} id={feed.id} playing={playing} visible={moving} onPicture={t => setPicture(old => old?.id === feed.id && !feed.camera ? old : { id: feed.id, t })} />}
          {!moving && (pictureUrl ? <img src={pictureUrl} alt="Newest picture from the robot" className={cn('size-full object-cover', !playing && 'opacity-40')} />
            : <p className="grid size-full place-items-center text-xs text-foreground/50">{feed.video ? 'Loading camera…' : feed.live ? 'No picture yet' : 'No camera in this recording'}</p>)}
        </>}
      <span className={cn('absolute left-2 top-2 flex items-center gap-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px]', status === 'No signal' ? 'text-amber-200' : 'text-teal-200')}>{feed.live && <LiveDot />}{feed.robot} · {status}{feed.machine && ` · ${feed.machine}`}</span>
      {note && <span className="absolute inset-x-0 bottom-2 text-center text-[10px] text-foreground/70">{note}</span>}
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

function Map({ feed: whole, view }: { feed: RobotFeed; view: View }) {
  // One job can hold many trials; each starts somewhere new
  const since = view.past.filter(e => e.kind === 'task').at(-1)?.t ?? 0;
  const feed = useMemo(() => ({ poses: whole.poses.filter(p => p.t >= since), events: whole.events.filter(e => e.t >= since) }), [whole, since]);
  const box = useMemo(() => {
    const points = [...feed.poses.map(p => [p.x, p.y]), ...feed.events.flatMap(e => e.target ? [e.target] : []), [0, 0]];
    const xs = points.map(p => p[0]), ys = points.map(p => -p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const size = Math.max(x1 - x0, y1 - y0, 3) + 2;
    return { x: (x0 + x1 - size) / 2, y: (y0 + y1 - size) / 2, size };
  }, [feed]);
  const unit = box.size / 100;
  const walked = feed.poses.filter(p => p.t <= (view.pose?.t ?? 0));
  const seen = view.past.filter(e => e.t >= since && e.kind === 'sighting' && e.target);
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

/**
 * One robot run as a chat: the camera on top, then what the robot is thinking and doing.
 * `compact` is the small window: camera only, no map, and a fixed height so it does not jump.
 */
export default function RobotView({ watch, ready, compact, onPicked, notice }: { watch: RobotWatch; ready: boolean; compact?: boolean; onPicked: () => void; notice?: string }) {
  const { feed, view } = watch;
  // The large window has them in the sidebar
  const picker = compact && <RobotPicker watch={watch} label="Other runs" onStarted={onPicked} />;
  const noDrag = { WebkitAppRegion: 'no-drag' } as React.CSSProperties;
  if (!ready || !feed || !view) {
    return (
      <section aria-label="Robot" className={cn('flex flex-col', !compact && 'min-h-0 flex-1')} style={noDrag}>
        <div className="grid min-h-40 flex-1 place-items-center px-4 text-center text-xs text-foreground/60">
          {watch.issue && !watch.loading ? <p role="alert" className="text-amber-300">{watch.issue}</p> : <Spinner className="size-5 text-sky-300" aria-label="Loading" />}
        </div>
        {picker}
      </section>
    );
  }
  return (
    <section aria-label="Robot" className={cn('flex flex-col', !compact && 'min-h-0 flex-1')} style={noDrag}>
      <div className={cn('flex flex-col gap-2 px-2.5', compact ? 'pb-1' : 'min-h-0 flex-1 py-2.5')}>
        {compact || !feed.poses.length ? <div className={compact ? '' : 'mx-auto w-full max-w-md shrink-0'}><Camera watch={watch} feed={feed} view={view} /></div> : (
          <div className="grid shrink-0 grid-cols-[minmax(0,16fr)_minmax(0,9fr)] gap-2">
            <Camera watch={watch} feed={feed} view={view} />
            <Map feed={feed} view={view} />
          </div>
        )}
        <div className="flex shrink-0 items-center gap-2.5 text-[11px] text-foreground/60">
          <GlassIconButton onClick={watch.toggle} aria-label={watch.playing ? 'Pause' : 'Play'} className={compact ? '' : '!size-9 [&_svg]:!size-4'}><RobotIcon name={watch.playing ? 'pause' : 'play'} /></GlassIconButton>
          <GlassSlider label="Replay position" min={0} max={feed.duration} step={0.1} value={watch.now} onChange={watch.seek} color="#7dd3fc" />
          <span className="tabular-nums">{clock(watch.now)} / {clock(feed.duration)}</span>
          {watch.streaming
            ? <button type="button" onClick={watch.follow} disabled={watch.playing} className={cn('rounded-lg px-2 py-1', watch.playing ? 'text-teal-200' : 'bg-teal-300/15 text-teal-100 hover:bg-teal-300/25')}>{watch.playing ? 'Newest' : 'Go to newest'}</button>
            : <GlassIconButton onClick={watch.cycleSpeed} aria-label={`Replay speed ${watch.speed}×`} className="!text-[11px]">{watch.speed}×</GlassIconButton>}
        </div>
        <RobotSteps view={view} onSeek={watch.seek} className={compact ? 'h-52 rounded-xl border border-white/10 bg-black/25 p-1' : 'flex-1'} />
        {feed.live && !feed.prompts && <p className="flex shrink-0 items-center gap-1.5 px-1.5 text-[10px] text-foreground/50"><Lock aria-hidden="true" className="size-3" />Watch only. This run takes no messages.</p>}
        {!feed.hasReasoning && feed.events.some(e => e.by === 'ai') && <p className="shrink-0 px-1.5 text-[10px] text-foreground/40">This {feed.source === 'live' ? 'run' : 'recording'} has the AI's choices, but not its reasoning.</p>}
        {notice && <p role="alert" className="shrink-0 px-1.5 text-xs text-amber-200">{notice}</p>}
      </div>
      {picker}
    </section>
  );
}
