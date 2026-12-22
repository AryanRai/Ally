import { useState } from 'react';
import type { RobotWatch } from '@/hooks/useRobotWatch';
import { Spinner } from '@/components/ui/spinner';
import { RobotIcon } from './RobotIcon';
import { LiveDot } from './RobotLive';
import { clock } from './RobotSteps';

/** Choose a recorded robot run to watch. */
export default function RobotPicker({ watch, label = 'Watch robot', onStarted }: { watch: RobotWatch; label?: string; onStarted?: () => void }) {
  const [open, setOpen] = useState(false);
  if (!watch.available) return null;
  const running = watch.loading ?? (watch.playing ? watch.feed?.id : undefined);
  const toggle = () => { if (!open) void watch.refresh(); setOpen(!open); };
  return (
    <section aria-label={label} className="border-t border-white/10 px-3 py-1 text-xs" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <button type="button" aria-expanded={open} onClick={toggle} className="flex items-center gap-1.5 py-1 text-foreground/70 hover:text-foreground">
        {running && (!open || running === 'list') ? <Spinner className="size-4 text-sky-300" aria-label={watch.loading ? 'Loading' : 'Running'} /> : <RobotIcon name="robot" />}{label} <RobotIcon name="down" className={open ? 'size-3.5 rotate-180' : 'size-3.5'} />
      </button>
      {open && (
        <div className="max-h-48 space-y-1 overflow-auto pb-2 pt-1">
          {watch.issue && <p role="alert" className="text-amber-400">{watch.issue}</p>}
          {watch.liveIssue && <p role="alert" className="text-amber-400">{watch.liveIssue}</p>}
          {watch.feeds.map(feed => (
            <button key={feed.id} type="button" disabled={!!watch.loading}
              onClick={() => void watch.open(feed.id).then(ok => { if (ok) { setOpen(false); onStarted?.(); } })}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/8">
              <span className="grid size-4 shrink-0 place-items-center text-sky-300">{running === feed.id && <Spinner className="size-3.5" aria-label={watch.loading ? 'Loading' : 'Running'} />}</span>
              <span className="min-w-0 flex-1 truncate">{feed.title}</span>
              {feed.live && <span className="flex items-center gap-1.5 text-teal-200"><LiveDot />live</span>}
              {feed.ok !== undefined && <span className={feed.ok ? 'text-emerald-300' : 'text-red-300'}>{feed.ok ? 'passed' : 'failed'}</span>}
              <span className="tabular-nums text-foreground/45">{clock(feed.duration)}</span>
            </button>
          ))}
          {!watch.feeds.length && !watch.issue && !watch.loading && <p className="text-foreground/60">{watch.folder ? 'No robot recordings in this folder.' : 'Choose the folder that holds your robot recordings.'}</p>}
          <button type="button" onClick={() => void watch.chooseFolder()} title={watch.folder} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-foreground/60 hover:bg-white/8 hover:text-foreground">
            <RobotIcon name="folder" className="size-3.5" />{watch.folder ? 'Change folder' : 'Choose folder'}
          </button>
        </div>
      )}
    </section>
  );
}
