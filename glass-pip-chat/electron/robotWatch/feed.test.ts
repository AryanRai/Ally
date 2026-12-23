import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ app: {}, dialog: {}, ipcMain: {} }));
import { floorInPicture, parseFeed, viewAt } from './feed';
import { listFeeds, readClips, readFeed, readMore, readPicture, readVideo } from './index';
import { startFeeder } from './feeder';

const line = (row: object) => JSON.stringify(row);
const head = { type: 'header', version: 1, id: 'x', robot: 'G1', source: 'replay', title: 'Find the stove', duration: 30, video: 'a.mp4' };
const feedText = [
  line(head),
  line({ type: 'event', t: 12, by: 'robot', kind: 'status', text: 'Reached it.' }),
  line({ type: 'event', t: 4, by: 'ai', kind: 'decision', text: 'Find the stove and go to it', thinkS: 3 }),
  line({ type: 'event', t: 5, by: 'robot', kind: 'walk', text: 'Walking 3 m', target: [3, 0] }),
  line({ type: 'event', t: 8, by: 'robot', kind: 'look', text: 'Pausing to look left' }),
  line({ type: 'pose', t: 5, x: 0, y: 0, yaw: 3 }), line({ type: 'pose', t: 6, x: 1, y: 0, yaw: -3 }),
  '{broken', line({ type: 'event', t: 9, by: 'robot', kind: 'from-the-future', text: 'x' }), line({ type: 'event', t: 9, by: 'stranger', kind: 'status', text: 'x' }),
].join('\n');

describe('robot feed', () => {
  it('sorts steps and skips lines it does not understand', () => {
    const feed = parseFeed(feedText);
    expect(feed.events.map(e => e.t)).toEqual([4, 5, 8, 12]);
    expect(feed.hasReasoning).toBe(false);
  });
  it('rejects other files and video paths outside the folder', () => {
    expect(() => parseFeed('{"hello":1}')).toThrow('Not a robot feed');
    expect(() => parseFeed('')).toThrow('Not a robot feed');
    expect(parseFeed(line({ ...head, video: '../../secret.mp4' })).video).toBeUndefined();
  });
  it('never shows a step before it happened', () => {
    const feed = parseFeed(feedText);
    expect(viewAt(feed, 0.5)).toMatchObject({ past: [], deciding: false, ai: undefined, robot: undefined });
    expect(viewAt(feed, 2)).toMatchObject({ past: [], deciding: true });
    expect(viewAt(feed, 4).ai?.text).toBe('Find the stove and go to it');
  });
  it('keeps the walk target through a side look and drops it on arrival', () => {
    const feed = parseFeed(feedText);
    expect(viewAt(feed, 9)).toMatchObject({ target: [3, 0], robot: { text: 'Pausing to look left' } });
    expect(viewAt(feed, 12).target).toBeUndefined();
  });
  it('turns the short way between poses', () => {
    const pose = viewAt(parseFeed(feedText), 5.5).pose!;
    expect(pose.x).toBeCloseTo(0.5);
    expect(Math.abs(Math.atan2(Math.sin(pose.yaw), Math.cos(pose.yaw)))).toBeCloseTo(Math.PI);
  });
  it('puts a floor spot in the picture only when it is in view', () => {
    const camera = { height: 1.25, pitch: 0.1, halfH: 0.96, halfV: 0.68 }, pose = { t: 0, x: 0, y: 0, yaw: 0 };
    const near = floorInPicture(camera, pose, [3, 0])!, far = floorInPicture(camera, pose, [8, 0])!, left = floorInPicture(camera, pose, [3, 1])!;
    expect(near.u).toBeCloseTo(0.5);
    expect(near.v).toBeGreaterThan(far.v);
    expect(left.u).toBeLessThan(0.5);
    expect(floorInPicture(camera, pose, [-3, 0])).toBeUndefined();
  });
});

describe('recordings folder', () => {
  let folder = '';
  beforeEach(async () => {
    folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ally-robot-'));
    await fs.writeFile(path.join(folder, 'stove.robot.jsonl'), feedText);
    await fs.writeFile(path.join(folder, 'bad.robot.jsonl'), 'nope');
    await fs.writeFile(path.join(folder, 'notes.txt'), 'x');
  });
  afterEach(() => fs.rm(folder, { recursive: true, force: true }));
  it('lists readable recordings only', async () => {
    expect((await listFeeds(folder)).map(f => f.id)).toEqual(['stove']);
  });
  it('opens listed ids only', async () => {
    expect((await readFeed(folder, 'stove')).events).toHaveLength(4);
    await expect(readFeed(folder, '../stove')).rejects.toThrow('no longer');
    await expect(readFeed(folder, 7)).rejects.toThrow('no longer');
  });
  it('works without its video', async () => {
    expect(await readVideo(folder, 'stove')).toBeNull();
    await fs.writeFile(path.join(folder, 'a.mp4'), 'abc');
    expect((await readVideo(folder, 'stove'))?.length).toBe(3);
  });
});

describe('live runs', () => {
  const live = { ...head, source: 'live', title: 'House search', machine: 'vm-1', duration: undefined, video: undefined };
  const step = (t: number, text: string) => line({ type: 'event', t, by: 'robot', kind: 'status', text }) + '\n';
  let folder = '';
  beforeEach(async () => { folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ally-live-')); });
  afterEach(() => fs.rm(folder, { recursive: true, force: true }));

  it('reads only whole new lines, and knows live from ended and silent', async () => {
    const file = path.join(folder, 'r.robot.jsonl');
    await fs.writeFile(file, line(live) + '\n' + step(1, 'one') + '{"type":"event","t":2,');
    const feed = await readFeed(folder, 'r');
    expect(feed).toMatchObject({ live: true, ended: false, machine: 'vm-1', prompts: false });
    expect(feed.events).toHaveLength(1);
    await fs.appendFile(file, '"by":"robot","kind":"status","text":"zwei é"}\n' + step(3, 'three'));
    const more = await readMore(folder, 'r', feed.offset);
    expect(more.events.map(e => e.text)).toEqual(['zwei é', 'three']);
    expect((await readMore(folder, 'r', more.offset)).events).toEqual([]);
    expect((await listFeeds(folder, true))[0]).toMatchObject({ id: 'r', live: true, duration: 3 });
    const old = new Date(Date.now() - 120_000);
    await fs.utimes(file, old, old);
    expect((await readMore(folder, 'r', more.offset)).live).toBe(false);
    expect(await listFeeds(folder, true)).toEqual([]);
    await fs.appendFile(file, line({ type: 'end', t: 4, ok: true }) + '\n');
    expect(await readMore(folder, 'r', more.offset)).toMatchObject({ live: false, end: { ok: true } });
    expect((await listFeeds(folder))[0]).toMatchObject({ live: false, ended: true, ok: true });
    await expect(readMore(folder, '../r', 0)).rejects.toThrow('no longer in the folder');
  });

  it('sends a picture once', async () => {
    await fs.writeFile(path.join(folder, 'r.robot.jsonl'), line(live) + '\n');
    expect(await readPicture(folder, 'r', undefined)).toBeNull();
    await fs.writeFile(path.join(folder, 'r.jpg'), 'a');
    const first = await readPicture(folder, 'r', undefined);
    expect(Buffer.from(first!.bytes).toString()).toBe('a');
    expect(await readPicture(folder, 'r', first!.at)).toBeNull();
  });

  const clip = (...frames: [number, string][]) => JSON.stringify({ t: frames.map(f => f[0]), size: frames.map(f => f[1].length) }) + '\n' + frames.map(f => f[1]).join('');

  it('sends only the newest seconds of the camera, each clip once, and survives a damaged one', async () => {
    await fs.writeFile(path.join(folder, 'r.robot.jsonl'), line(live) + '\n');
    expect(await readClips(folder, 'r', 0)).toBeNull();
    const dir = path.join(folder, 'r.clips');
    await fs.mkdir(dir);
    for (let i = 1; i <= 5; i++) await fs.writeFile(path.join(dir, `clip-00000${i}`), i === 4 ? 'cut' : clip([i, `a${i}`], [i + 0.5, `bb${i}`]));
    await fs.writeFile(path.join(dir, 'clip-000006.part'), 'half');
    const first = (await readClips(folder, 'r', 0))!;
    expect(first.last).toBe(5);
    expect(first.frames.map(f => [f.t, Buffer.from(f.jpeg).toString()])).toEqual([[3, 'a3'], [3.5, 'bb3'], [5, 'a5'], [5.5, 'bb5']]);
    expect(await readClips(folder, 'r', first.last)).toBeNull();
    await expect(readClips(folder, '../r', 0)).rejects.toThrow('no longer in the folder');
  });

  it('knows that a video is being made, then opens it', async () => {
    const file = path.join(folder, 'r.robot.jsonl');
    await fs.writeFile(file, line(live) + '\n' + step(1, 'one'));
    await fs.mkdir(path.join(folder, 'r.clips'));
    expect(await readFeed(folder, 'r')).toMatchObject({ filming: true, video: undefined, ended: false });
    expect(await readMore(folder, 'r', 0)).toMatchObject({ filming: true });
    expect(await readVideo(folder, 'r')).toBeNull();
    await fs.writeFile(path.join(folder, 'r.mp4'), 'abc');
    expect((await readVideo(folder, 'r'))?.length).toBe(3);
    expect(await readFeed(folder, 'r')).toMatchObject({ filming: false, video: 'r.mp4', live: true, ended: false });
    expect(await readMore(folder, 'r', 0)).toMatchObject({ filming: false, video: 'r.mp4' });
    const old = new Date(Date.now() - 700_000);
    await fs.utimes(file, old, old);
    expect(await readFeed(folder, 'r')).toMatchObject({ live: false, ended: true });
  });

  it('shows that the model is thinking until it answers', () => {
    const at = (t: number, kind: string) => line({ type: 'event', t, by: 'ai', kind, text: 'x' });
    const feed = parseFeed([line(live), at(1, 'thinking'), at(4, 'decision')].join('\n'));
    expect(viewAt(feed, 2)).toMatchObject({ deciding: true, past: [] });
    expect(viewAt(feed, 4)).toMatchObject({ deciding: false, ai: { kind: 'decision' } });
  });

  it('passes on what the helper program reports, and stops it with Ally', async () => {
    const said: string[] = [];
    const stop = startFeeder([process.execPath, '-e', 'console.log(JSON.stringify({issue:process.argv[1]}));process.stdin.resume()', 'not signed in'], issue => said.push(issue));
    await vi.waitFor(() => expect(said).toEqual(['not signed in']), { timeout: 8000 });
    stop();
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(said).toHaveLength(1);
  });
});
