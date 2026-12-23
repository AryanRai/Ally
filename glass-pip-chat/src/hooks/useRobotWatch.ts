import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { viewAt, type RobotFeed, type RobotFeedInfo, type RobotView } from '../../electron/robotWatch/feed';

const TICK_MS = 200;
const FOLLOW_MS = 1000;
const FIND_MS = 4000;
const LIST_MS = 60_000;
const VIDEO_MS = 3000;
/** A video that takes longer than this to be made is not waited for */
const VIDEO_WAIT_MS = 10 * 60_000;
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
  /** The newest picture of a live run */
  pictureUrl?: string;
  /** A live run that can still say more. While it plays, `now` stays at its newest step. */
  streaming: boolean;
  /** Runs that are live right now */
  live: RobotFeedInfo[];
  liveIssue: string;
  refresh(): Promise<unknown>;
  chooseFolder(): Promise<unknown>;
  /** Why the last run could not be opened, until dismissed or another opens */
  openIssue: string;
  dismissIssue(): void;
  /** False when it could not be opened; `openIssue` says why */
  open(id: string, play?: boolean): Promise<boolean>;
  /** The open run right now, for code that runs after an await */
  latest(): RobotFeed | undefined;
  pause(): void;
  /** Go back to the newest step of a live run; a recording stays where it was */
  follow(): void;
  toggle(): void;
  seek(t: number): void;
  cycleSpeed(): void;
}

/** One shared playback clock, so the small and large windows always show the same moment. */
export function useRobotWatch(): RobotWatch {
  const api = window.pip?.robotWatch;
  const [listing, setListing] = useState<{ folder: string; feeds: RobotFeedInfo[]; issue?: string }>({ folder: '', feeds: [] });
  const [issue, setIssue] = useState('');
  const [loading, setLoading] = useState<string>();
  const [feed, setFeed] = useState<RobotFeed>();
  const [videoUrl, setVideoUrl] = useState<string>();
  const [pictureUrl, setPictureUrl] = useState<string>();
  const [found, setFound] = useState<{ runs: RobotFeedInfo[]; issue: string }>({ runs: [], issue: '' });
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const request = useRef(0);
  const offset = useRef(0);
  const shown = useRef<number>(undefined);
  const opened = useRef<RobotFeed>(undefined);

  const accept = useCallback((next: { folder: string; feeds: RobotFeedInfo[]; issue?: string }) => { setListing(next); setIssue(''); }, []);
  const attempt = useCallback(async (what: string, run: () => Promise<void>) => {
    setLoading(what);
    try { await run(); return true; } catch (error) { setIssue((error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')); return false; }
    finally { setLoading(current => current === what ? undefined : current); }
  }, []);
  const refresh = useCallback(() => attempt('list', async () => { if (api) accept(await api.list()); }), [api, accept, attempt]);
  const chooseFolder = useCallback(() => attempt('list', async () => { if (api) accept(await api.chooseFolder()); }), [api, accept, attempt]);

  const showPicture = useCallback(async (id: string) => {
    const picture = await api?.picture(id, shown.current).catch(() => null);
    if (!picture || opened.current?.id !== id) return;
    shown.current = picture.at;
    setPictureUrl(URL.createObjectURL(new Blob([picture.bytes as BlobPart], { type: 'image/jpeg' })));
  }, [api]);

  /** Plays from the start, or shows the finished run when `play` is false. */
  const open = useCallback((id: string, play = true) => attempt(id, async () => {
    if (!api) throw Error('Open Ally desktop to watch a robot.');
    const mine = ++request.current;
    setIssue('');
    const next = await api.open(id);
    if (mine !== request.current) return;
    opened.current = next; offset.current = next.offset; shown.current = undefined;
    const streams = next.source === 'live' && !next.ended;
    setFeed(next); setVideoUrl(undefined); setPictureUrl(undefined);
    setNow(play && !streams ? 0 : next.duration); setPlaying(play || streams);
    if (next.source === 'live') { void showPicture(id); return; }
    // The steps can start before the camera has loaded
    void api.video(id).then(bytes => {
      if (bytes && mine === request.current) setVideoUrl(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'video/mp4' })));
    }).catch(() => {});
  }), [api, attempt, showPicture]);
  const latest = useCallback(() => opened.current, []);
  const pause = useCallback(() => setPlaying(false), []);

  useEffect(() => videoUrl ? () => URL.revokeObjectURL(videoUrl) : undefined, [videoUrl]);

  useEffect(() => pictureUrl ? () => URL.revokeObjectURL(pictureUrl) : undefined, [pictureUrl]);

  // Who is live, so a run can announce itself
  useEffect(() => {
    if (!api?.live) return;
    let over = false;
    const look = () => void api.live().then(next => { if (!over) setFound(old => JSON.stringify(old) === JSON.stringify(next) ? old : next); }).catch(() => {});
    look();
    const timer = setInterval(look, FIND_MS);
    return () => { over = true; clearInterval(timer); };
  }, [api]);

  // The sidebar lists every run, so keep the list current: on start, when a run starts or ends, and now and then
  const liveIds = found.runs.map(run => run.id).join();
  useEffect(() => {
    if (!api) return;
    let over = false;
    const look = () => { if (!document.hidden) void api.list().then(next => { if (!over) setListing(next); }).catch(() => {}); };
    look();
    const timer = setInterval(look, LIST_MS);
    return () => { over = true; clearInterval(timer); };
  }, [api, liveIds]);

  // A live run becomes a video a little after it ends
  const awaited = feed?.source === 'live' && feed.ended && (feed.filming || feed.video) && !videoUrl ? feed.id : undefined;
  useEffect(() => {
    if (!awaited || !api) return;
    let over = false;
    const since = Date.now();
    const look = () => void api.video(awaited).catch(() => null).then(bytes => {
      if (over) return;
      if (bytes) setVideoUrl(URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'video/mp4' })));
      if (bytes || Date.now() - since > VIDEO_WAIT_MS) { over = true; clearInterval(timer); setFeed(old => old?.id === awaited ? { ...old, filming: false, video: undefined } : old); }
    });
    const timer = setInterval(look, VIDEO_MS);
    look();
    return () => { over = true; clearInterval(timer); };
  }, [awaited, api]);

  const duration = feed?.duration ?? 0;
  const streaming = feed?.source === 'live' && !feed.ended;
  const id = feed?.id;
  useEffect(() => {
    if (!streaming || !id || !api) return;
    let over = false, busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        const more = await api.more(id, offset.current);
        if (over) return;
        offset.current = more.offset;
        // A machine that went away never says that it is over; its video says so
        const ended = !!more.end || (!more.live && !!more.video);
        // Nothing new: leave the window alone
        setFeed(old => old?.id !== id || (!more.events.length && !more.poses.length && !ended && more.live === old.live && more.filming === old.filming && more.last <= old.duration) ? old : {
          ...old, live: more.live, filming: more.filming, video: more.video, ended, ok: more.end?.ok ?? old.ok, duration: Math.max(old.duration, more.last),
          events: more.events.length ? [...old.events, ...more.events] : old.events, poses: more.poses.length ? [...old.poses, ...more.poses] : old.poses,
        });
        if (!more.filming || ended) await showPicture(id);
      } catch { /* The drive or file is away for a moment; the next look tries again */ } finally { busy = false; }
    }, FOLLOW_MS);
    return () => { over = true; clearInterval(timer); };
  }, [streaming, id, api, showPicture]);
  const followed = useRef<string>(undefined);
  useEffect(() => {
    if (streaming) { followed.current = playing ? id : undefined; if (playing) setNow(duration); return; }
    // It ended while being followed: stay on its last step
    if (followed.current && followed.current === id) { setNow(duration); setPlaying(false); }
    followed.current = undefined;
  }, [streaming, playing, duration, id]);

  useEffect(() => {
    if (!playing || streaming) return;
    let last = performance.now();
    const timer = setInterval(() => {
      const at = performance.now();
      const step = (at - last) / 1000 * speed;
      last = at;
      setNow(value => Math.min(duration, value + step));
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [playing, speed, duration, streaming]);
  useEffect(() => { if (playing && !streaming && duration && now >= duration) setPlaying(false); }, [playing, now, duration, streaming]);

  const view = useMemo(() => feed && viewAt(feed, now), [feed, now]);
  return {
    available: !!api, ...listing, issue: issue || listing.issue || '', openIssue: issue, dismissIssue: () => setIssue(''), loading, feed, view, now, playing, speed, videoUrl, pictureUrl, streaming, live: found.runs, liveIssue: found.issue, refresh, chooseFolder, open, latest, pause,
    follow: () => { if (streaming) setPlaying(true); },
    toggle: () => { if (!playing && now >= duration && !streaming) setNow(0); setPlaying(!playing); },
    seek: t => { if (streaming) setPlaying(t >= duration - 0.5); setNow(Math.max(0, Math.min(duration, t))); },
    cycleSpeed: () => setSpeed(value => ROBOT_SPEEDS[(ROBOT_SPEEDS.indexOf(value) + 1) % ROBOT_SPEEDS.length]),
  };
}
