import { expect, it } from 'vitest';
import { LiveFrames } from './liveFrames';

const clip = (from: number, seconds = 2, fps = 8) => Array.from({ length: seconds * fps }, (_, i) => ({ t: from + i / fps, jpeg: new Uint8Array() }));
/** What is on screen every 50 ms, while clips arrive at the given moments (s) */
function play(arrivals: [number, ReturnType<typeof clip>][], until: number) {
  const frames = new LiveFrames(), seen: { at: number; t: number }[] = [];
  for (let ms = 0; ms <= until * 1000; ms += 50) {
    for (const [at, more] of arrivals) if (at * 1000 === ms) frames.push(more);
    const shown = frames.next(ms);
    if (shown) seen.push({ at: ms / 1000, t: shown.t });
  }
  return seen;
}

it('plays unevenly arriving clips smoothly and in order', () => {
  const seen = play([[0, clip(0)], [2.5, clip(2)], [4, clip(4)], [6.5, clip(6)], [8, clip(8)], [10.5, clip(10)]], 12);
  expect(seen.map(s => s.t)).toEqual([...seen.map(s => s.t)].sort((a, b) => a - b));
  const steady = seen.filter(s => s.at > 4);
  expect(Math.max(...steady.slice(1).map((s, i) => s.at - steady[i].at))).toBeLessThan(0.3);
  expect(steady.length).toBeGreaterThan(50);
});

it('starts near the newest picture, and skips ahead when it was away', () => {
  expect(play([[0, clip(0, 62)]], 0.1)[0].t).toBeGreaterThan(57);
  const seen = play([[0, clip(0)], [5, clip(100)]], 5.2);
  expect(seen.at(-1)!.t).toBeGreaterThanOrEqual(100);
});

it('catches up when it has fallen behind, and never repeats a picture', () => {
  const seen = play([[0, clip(0)], [6, [...clip(2), ...clip(4), ...clip(6)]], [8, clip(8)], [10, clip(10)], [12, clip(12)], [14, clip(14)]], 15);
  expect(new Set(seen.map(s => s.t)).size).toBe(seen.length);
  expect(16 - seen.at(-1)!.t).toBeLessThan(5);
});
