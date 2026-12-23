/**
 * Robot-watch feed: what a robot did and why, one JSON object per line.
 * A replay file and a live robot use the same lines; see docs/robot-watch.md.
 */

/** ai = the model's own choice or words, robot = ordinary robot code, test = a score the robot did not know. */
export type RobotSpeaker = 'ai' | 'robot' | 'test';
const KINDS = ['task', 'thinking', 'decision', 'reasoning', 'words', 'status', 'walk', 'look', 'sighting', 'problem', 'result'] as const;
export type RobotEventKind = typeof KINDS[number];

export interface RobotEvent {
  t: number;
  by: RobotSpeaker;
  kind: RobotEventKind;
  text: string;
  /** The robot's own words for why, when it logged one */
  note?: string;
  /** Map position the step is about, metres */
  target?: [number, number];
  /** Seconds the model took before this decision */
  thinkS?: number;
  ok?: boolean;
}

export interface RobotPose { t: number; x: number; y: number; yaw: number }

/** Pinhole camera on the robot: height above the floor, downward pitch and half fields of view (radians). */
export interface RobotCamera { height: number; pitch: number; halfH: number; halfV: number }

export interface RobotFeedInfo {
  id: string;
  robot: string;
  title: string;
  source: 'replay' | 'live';
  duration: number;
  /** False when the recording holds the model's choices but not its reasoning */
  hasReasoning: boolean;
  /** Test score, when there is one */
  ok?: boolean;
  camera?: RobotCamera;
  video?: string;
  /** The computer a live run is on */
  machine?: string;
  /** False for a run that must not be talked to, such as a scored test */
  prompts: boolean;
  /** Running right now: a live run that has not ended and was heard from in the last minute */
  live?: boolean;
  /** A live run that said it was finished */
  ended?: boolean;
  /** When its file last changed */
  updatedAt?: number;
  /** Its camera is being saved; the video can be opened once the run is over */
  filming?: boolean;
}

export interface RobotRows { events: RobotEvent[]; poses: RobotPose[]; end?: { ok?: boolean }; last: number }
export interface RobotFeed extends RobotFeedInfo { events: RobotEvent[]; poses: RobotPose[] }
/** What a live run added since `offset` bytes */
export interface RobotMore extends RobotRows { offset: number; live: boolean; filming: boolean; video?: string }
/** The newest seconds of a live camera. `last` is what to ask from next time. */
export interface RobotClips { last: number; frames: { t: number; jpeg: Uint8Array }[] }

const MAX_ROWS = 50_000;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

function header(row: any): RobotFeedInfo {
  if (row?.type !== 'header' || row.version !== 1) throw Error('Not a robot feed Ally can read.');
  const c = row.camera;
  return {
    id: str(row.id, 200),
    robot: str(row.robot, 40) || 'Robot',
    title: str(row.title, 200) || 'Robot run',
    source: row.source === 'live' ? 'live' : 'replay',
    duration: num(row.duration) && row.duration > 0 ? row.duration : 0,
    hasReasoning: row.hasReasoning === true,
    ok: typeof row.ok === 'boolean' ? row.ok : undefined,
    camera: c && [c.height, c.pitch, c.halfH, c.halfV].every(num) ? { height: c.height, pitch: c.pitch, halfH: c.halfH, halfV: c.halfV } : undefined,
    // A plain file name only: the feed may not point outside its own folder
    video: typeof row.video === 'string' && /^[\w.-]+\.mp4$/i.test(row.video) ? row.video : undefined,
    machine: str(row.machine, 80) || undefined,
    prompts: row.prompts === true,
  };
}

export function parseHeader(line: string): RobotFeedInfo {
  let row: unknown;
  try { row = JSON.parse(line); } catch { throw Error('Not a robot feed Ally can read.'); }
  return header(row);
}

/** Unknown or damaged lines are skipped, so a newer robot can add kinds without breaking Ally. */
export function parseRows(lines: string[]): RobotRows {
  const events: RobotEvent[] = [];
  const poses: RobotPose[] = [];
  let end: RobotRows['end'];
  let last = 0;
  for (const line of lines.slice(-MAX_ROWS)) {
    let row: any;
    try { row = JSON.parse(line); } catch { continue; }
    if (!row || !num(row.t)) continue;
    last = Math.max(last, row.t);
    if (row.type === 'end') end = { ok: typeof row.ok === 'boolean' ? row.ok : undefined };
    if (row.type === 'pose' && num(row.x) && num(row.y) && num(row.yaw)) poses.push({ t: row.t, x: row.x, y: row.y, yaw: row.yaw });
    if (row.type !== 'event' || !KINDS.includes(row.kind) || !['ai', 'robot', 'test'].includes(row.by)) continue;
    const text = str(row.text, 4000).trim();
    if (!text) continue;
    events.push({
      t: row.t, by: row.by, kind: row.kind, text,
      note: str(row.note, 500) || undefined,
      target: Array.isArray(row.target) && num(row.target[0]) && num(row.target[1]) ? [row.target[0], row.target[1]] : undefined,
      thinkS: num(row.thinkS) ? row.thinkS : undefined,
      ok: typeof row.ok === 'boolean' ? row.ok : undefined,
    });
  }
  events.sort((a, b) => a.t - b.t);
  poses.sort((a, b) => a.t - b.t);
  return { events, poses, end, last };
}

export function parseFeed(content: string): RobotFeed {
  const lines = content.split(/\r?\n/).filter(Boolean);
  const info = parseHeader(lines[0] ?? '');
  const { events, poses, end, last } = parseRows(lines.slice(1));
  return { ...info, ok: info.ok ?? end?.ok, duration: info.duration || last, events, poses };
}

export interface RobotView {
  /** Everything said so far, oldest first */
  past: RobotEvent[];
  ai?: RobotEvent;
  /** What the robot (or, at the end, the test) said last */
  robot?: RobotEvent;
  /** The model is working on its next decision right now */
  deciding: boolean;
  pose?: RobotPose;
  /** Where it is heading, while it is walking there */
  target?: [number, number];
}

/** The state at one moment. Only looks back, so a replay shows what a live viewer would have seen. */
export function viewAt(feed: RobotFeed, now: number): RobotView {
  const said = feed.events.filter(e => e.t <= now);
  const past = said.filter(e => e.kind !== 'thinking');
  const back = [...past].reverse();
  const robot = back.find(e => e.by !== 'ai');
  // A look on the way does not end a walk; reaching, failing or finishing does.
  const step = back.find(e => ['walk', 'status', 'problem', 'result'].includes(e.kind));
  const after = feed.poses.findIndex(p => p.t > now);
  const i = (after < 0 ? feed.poses.length : after) - 1;
  const a = feed.poses[i], b = feed.poses[i + 1];
  let pose = a;
  if (a && b && b.t - a.t < 2) {
    const f = (now - a.t) / (b.t - a.t);
    const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
    pose = { t: now, x: a.x + f * (b.x - a.x), y: a.y + f * (b.y - a.y), yaw: a.yaw + f * turn };
  }
  return {
    past, robot, pose,
    ai: back.find(e => e.by === 'ai'),
    // A live run says that it is thinking; a recording only knows afterwards how long it took
    deciding: said.filter(e => e.by === 'ai').at(-1)?.kind === 'thinking' || feed.events.some(e => e.by === 'ai' && !!e.thinkS && e.t > now && e.t - e.thinkS <= now),
    target: step?.kind === 'walk' ? step.target : undefined,
  };
}

/** Where a spot on the floor sits in the camera picture (0..1 from the top left), or nothing when it is out of view. */
export function floorInPicture(camera: RobotCamera, pose: RobotPose, [tx, ty]: [number, number]): { u: number; v: number; distance: number } | undefined {
  const dx = tx - pose.x, dy = ty - pose.y;
  const ahead = dx * Math.cos(pose.yaw) + dy * Math.sin(pose.yaw);
  const left = -dx * Math.sin(pose.yaw) + dy * Math.cos(pose.yaw);
  const depth = ahead * Math.cos(camera.pitch) + camera.height * Math.sin(camera.pitch);
  const up = ahead * Math.sin(camera.pitch) - camera.height * Math.cos(camera.pitch);
  if (depth <= 0.2) return undefined;
  const u = 0.5 - left / depth / Math.tan(camera.halfH) / 2;
  const v = 0.5 - up / depth / Math.tan(camera.halfV) / 2;
  return u > 0 && u < 1 && v > 0 && v < 1 ? { u, v, distance: Math.hypot(dx, dy) } : undefined;
}
