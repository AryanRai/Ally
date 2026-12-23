import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { cancelCalmFrame, requestCalmFrame } from '@/lib/calmFrames';
import { LiveFrames, type LiveFrame } from '@/lib/liveFrames';

const FETCH_MS = 700;
const DRAW_MS = 50;

/** The picture on screen, so that a paused run still shows it when the window changes size */
let shown: { id: string; t: number; jpeg: Uint8Array } | undefined;

/** The moving picture of a live run. It draws straight to the canvas, so the rest of the window is left alone. */
export default function LiveCamera({ id, playing, visible, onPicture }: { id: string; playing: boolean; visible: boolean; onPicture: (t: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const report = useRef(onPicture);
  report.current = onPicture;

  useEffect(() => {
    const api = window.pip?.robotWatch;
    const frames = new LiveFrames();
    let over = false, busy = false, after = 0, next = 0;
    const paint = async ({ t, jpeg }: LiveFrame) => {
      try {
        const picture = await createImageBitmap(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }));
        const canvas = ref.current;
        if (canvas && !over) {
          if (canvas.width !== picture.width || canvas.height !== picture.height) { canvas.width = picture.width; canvas.height = picture.height; }
          canvas.getContext('2d')?.drawImage(picture, 0, 0);
          shown = { id, t, jpeg };
          report.current(t);
        }
        picture.close();
      } catch { /* A damaged picture: keep the one on screen */ }
    };
    if (shown?.id === id) void paint(shown);
    if (!playing || !api?.clips) return () => { over = true; };
    const fetch = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const more = await api.clips(id, after);
        if (more && !over) { after = more.last; frames.push(more.frames); }
      } catch { /* The drive is away for a moment; the next look tries again */ } finally { busy = false; }
    };
    const draw = async (now: number) => {
      const frame = frames.next(now);
      if (frame) await paint(frame);
      if (!over) next = requestCalmFrame(draw, DRAW_MS);
    };
    void fetch();
    const timer = setInterval(fetch, FETCH_MS);
    next = requestCalmFrame(draw);
    return () => { over = true; clearInterval(timer); cancelCalmFrame(next); };
  }, [id, playing]);

  return <canvas ref={ref} role="img" aria-label="Live robot camera" className={cn('size-full object-cover', !visible && 'hidden')} />;
}
