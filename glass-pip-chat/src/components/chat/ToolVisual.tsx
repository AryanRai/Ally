// Ally's own drawing and video tools, shown inline in the chat that called them: study_diagram and
// visual_tutor_draw cards render in the same sandbox as the Study board, and study_manim lessons play
// once their clips are rendered. The board stays the primary surface; this is the chat's copy.
import { useEffect, useState } from 'react';
import { FittedDiagram } from '@/visualTutor/DiagramFrame';
import type { ToolExecution } from '@/types/chat';

const toolName = (name: string) => name.includes('__') ? name.split('__').pop()! : name.replace(/^.*\./, '');

type Visual =
  | { kind: 'diagram'; title: string; html: string; runtime?: 'three' | 'mermaid'; height?: number }
  | { kind: 'manim'; title: string; jobId: string; state: string };

function parse(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') return value && typeof value === 'object' ? value as Record<string, unknown> : null;
  try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' ? parsed : null; } catch { return null; }
}
const runtimeOf = (value: unknown) => value === 'three' || value === 'mermaid' ? value : undefined;
const str = (value: unknown) => typeof value === 'string' ? value : '';

/** What a tool call should show inline, if anything. Exported for tests. */
export function toolVisual(tool: Pick<ToolExecution, 'name' | 'parameters' | 'result' | 'status'>, resultText = ''): Visual | null {
  const name = toolName(tool.name), p = tool.parameters ?? {};
  if (tool.status === 'error') return null;
  if (name === 'study_diagram' && str(p.html)) return { kind: 'diagram', title: str(p.title) || 'Diagram', html: str(p.html), runtime: runtimeOf(p.runtime) };
  if (name === 'visual_tutor_draw') {
    const step = parse(p.step), diagram = step && parse(step.diagram);
    if (diagram && str(diagram.html)) return { kind: 'diagram', title: str(step!.title) || 'Diagram', html: str(diagram.html), runtime: runtimeOf(diagram.runtime), height: typeof diagram.height === 'number' ? diagram.height : undefined };
  }
  if (name === 'study_manim' && ['start', 'followup', 'read', 'wait'].includes(str(p.action))) {
    const job = parse(resultText);
    if (job && str(job.id) && str(job.state)) return { kind: 'manim', title: str(parse(job.spec)?.title) || 'Animated lesson', jobId: str(job.id), state: str(job.state) };
  }
  return null;
}

type Clip = { id: string; title: string; state: string; ready: boolean; duration?: number };

function ClipPlayer({ jobId, clip }: { jobId: string; clip: Clip }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true, made: string | undefined;
    window.pip?.tutor?.manimClip?.(jobId, clip.id).then(bytes => {
      if (!live) return;
      made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'video/mp4' }));
      setUrl(made);
    }).catch(() => live && setFailed(true));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [jobId, clip.id]);
  return (
    <figure className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
      {url ? <video src={url} controls playsInline preload="metadata" className="block max-h-80 w-full" />
        : <div className="grid h-24 place-items-center text-[11px] text-foreground/40">{failed ? 'This clip is no longer on the Study board.' : 'Loading clip…'}</div>}
      <figcaption className="truncate px-3 py-1.5 text-[11px] text-foreground/50">{clip.title}</figcaption>
    </figure>
  );
}

function ManimClips({ jobId, state, title }: { jobId: string; state: string; title: string }) {
  const [clips, setClips] = useState<Clip[] | null>(null);
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const list: Clip[] | null = await window.pip?.tutor?.manimClips?.(jobId).catch(() => null) ?? null;
      if (!live) return;
      setClips(list);
      // Keep checking while the job is still rendering on the board.
      if (list?.some(c => c.state === 'queued' || c.state === 'rendering')) timer = setTimeout(load, 3000);
    };
    void load();
    return () => { live = false; clearTimeout(timer); };
  }, [jobId, state]);
  const ready = clips?.filter(c => c.ready) ?? [];
  if (!ready.length) {
    const note = state === 'error' || state === 'cancelled' ? `Lesson ${state}.` : clips?.length ? 'Rendering on the Study board…' : 'Shown on the Study board.';
    return <div className="ml-3.5 mt-1 text-[11.5px] text-foreground/45">{title} · {note}</div>;
  }
  return <div className="ml-3.5 mt-1.5 space-y-2" data-tool-visual="manim">{ready.map(clip => <ClipPlayer key={clip.id} jobId={jobId} clip={clip} />)}</div>;
}

export default function ToolVisual({ tool, resultText }: { tool: ToolExecution; resultText: string }) {
  const visual = toolVisual(tool, resultText);
  if (!visual) return null;
  if (visual.kind === 'manim') return <ManimClips jobId={visual.jobId} state={visual.state} title={visual.title} />;
  return (
    <div className="ml-3.5 mt-1.5 overflow-hidden rounded-xl border border-white/10 bg-white/[0.025]" data-tool-visual="diagram">
      <FittedDiagram title={visual.title} html={visual.html} runtime={visual.runtime} maxHeight={Math.min(560, Math.max(240, visual.height ?? 480))} className="w-full bg-transparent" />
    </div>
  );
}
