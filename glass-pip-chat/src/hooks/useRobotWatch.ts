import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { viewAt, type RobotFeed, type RobotFeedInfo, type RobotView } from '../../electron/robotWatch/feed';

const TICK_MS = 200;
export const ROBOT_SPEEDS = [1, 2, 4];

export interface RobotWatch {
  available: boolean;
  folder: string;
  feeds: RobotFeedInfo[];
  issue: string;
  /** The run being opened, or 'list' while the folder is read */
  loading?: string;
  feed?: RobotFeed;
  view?: RobotView;
  now: number;
  playing: boolean;
  speed: number;
  videoUrl?: string;
  refresh(): Promise<unknown>;
  chooseFolder(): Promise<unknown>;
  /** False when it could not be opened; `issue` says why */
  open(id: string): Promise<boolean>;
  close(): void;
  toggle(): void;
  seek(t: number): void;
  cycleSpeed(): void;
}

/** One shared playback clock, so the pill and the full view always show the same moment. */
export function useRobotWatch(): RobotWatch {
  const api = window.pip?.robotWatch;
  const [listing, setListing] = useState<{ folder: string; feeds: RobotFeedInfo[] }>({ folder: '', feeds: [] });
  const [issue, setIssue] = useState('');
  const [loading, setLoading] = useState<string>();
  const [feed, setFeed] = useState<RobotFeed>();
  const [videoUrl, setVideoUrl] = useState<string>();
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const request = useRef(0);

  const accept = useCallback((next: { folder: string; feeds: RobotFeedInfo[]; issue?: string }) => { setListing(next); setIssue(next.issue ?? ''); }, []);
  const attempt = useCallback(async (what: string, run: () => Promise<void>) => {
    setLoading(what);
    try { await run(); return true; } catch (error) { setIssue((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')); return false; }
    finally { setLoading(current => current === what ? undefined : current); }
  }, []);
  const refresh = useCallback(() => attempt('list', async () => { if (api) accept(await api.list()); }), [api, accept, attempt]);
  const chooseFolder = useCallback(() => attempt('list', async () => { if (api) accept(await api.chooseFolder()); }), [api, accept, attempt]);

  const open = useCallback((id: string) => attempt(id, async () => {
    if (!api) throw Error('Open Ally desktop to watch a robot.');
    const mine = ++request.current;
    setIssue('');
    const next = await api.open(id);
    if (mine !== request.current) return;
    setFeed(next); setVideoUrl(undefined); setNow(0); setPlaying(true);
    // The steps can start before the camera has loaded
    void api.video(id).then(bytes => {
      if (bytes && mine === request.current) setVideoUrl(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'video/mp4' })));
    }).catch(() => {});
  }), [api, attempt]);
  const close = useCallback(() => { request.current++; setFeed(undefined); setVideoUrl(undefined); setPlaying(false); setNow(0); }, []);

  useEffect(() => videoUrl ? () => URL.revokeObjectURL(videoUrl) : undefined, [videoUrl]);

  const duration = feed?.duration ?? 0;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const at = performance.now();
      const step = (at - last) / 1000 * speed;
      last = at;
      setNow(value => Math.min(duration, value + step));
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [playing, speed, duration]);
  useEffect(() => { if (playing && duration && now >= duration) setPlaying(false); }, [playing, now, duration]);

  const view = useMemo(() => feed && viewAt(feed, now), [feed, now]);
  return {
    available: !!api, ...listing, issue, loading, feed, view, now, playing, speed, videoUrl, refresh, chooseFolder, open, close,
    toggle: () => { if (!playing && now >= duration) setNow(0); setPlaying(!playing); },
    seek: t => setNow(Math.max(0, Math.min(duration, t))),
    cycleSpeed: () => setSpeed(value => ROBOT_SPEEDS[(ROBOT_SPEEDS.indexOf(value) + 1) % ROBOT_SPEEDS.length]),
  };
}
