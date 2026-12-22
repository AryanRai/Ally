import type { RobotFeedInfo } from '../../../electron/robotWatch/feed';
import { GlassIconButton } from '@/components/liquid-glass/ally';
import { RobotIcon } from './RobotIcon';

export const LiveDot = () => <span aria-hidden="true" className="relative grid size-2 shrink-0 place-items-center"><span className="absolute size-2 animate-ping rounded-full bg-teal-300/50" /><span className="size-1.5 rounded-full bg-teal-300" /></span>;

/** Says that a robot run has started somewhere. It never takes over the chat the user is in. */
export default function RobotLive({ runs, issue, onOpen, onDismiss, onDismissIssue }: { runs: RobotFeedInfo[]; issue?: string; onOpen: (id: string) => void; onDismiss: () => void; onDismissIssue?: () => void }) {
  if (issue) return (
    <div role="alert" className="mx-2 mb-1.5 mt-1 flex items-center gap-2 rounded-xl border border-amber-300/20 bg-amber-300/8 py-1.5 pl-2.5 pr-2 text-xs text-amber-100" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <span className="min-w-0 flex-1">{issue}</span><button type="button" onClick={onDismissIssue} className="shrink-0 underline">Dismiss</button>
    </div>
  );
  if (!runs.length) return null;
  const [run] = runs;
  return (
    <div role="status" aria-label="Live robot" className="mx-2 mb-1.5 mt-1 flex items-center gap-2 rounded-xl border border-teal-300/20 bg-teal-300/8 py-1 pl-2.5 pr-1 text-xs" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <LiveDot />
      <button type="button" onClick={() => onOpen(run.id)} title={`Watch ${run.title}`} className="min-w-0 flex-1 text-left">
        <span className="block truncate">{run.title}</span>
        <span className="block truncate text-[10px] text-foreground/50">{run.robot} live{run.machine ? ` · ${run.machine}` : ''}{runs.length > 1 ? ` · ${runs.length - 1} more` : ''}</span>
      </button>
      <button type="button" onClick={() => onOpen(run.id)} className="rounded-lg bg-teal-300/15 px-2 py-1 text-teal-100 hover:bg-teal-300/25">Watch</button>
      <GlassIconButton onClick={onDismiss} aria-label="Hide live robot" className="!size-6 [&_svg]:!size-3"><RobotIcon name="close" /></GlassIconButton>
    </div>
  );
}
