import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cancelCalmFrame, requestCalmFrame } from './calmFrames';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] }); });
afterEach(() => { vi.runOnlyPendingTimers(); vi.useRealTimers(); });

it('runs several animations in the same frames, at most 30 a second, and stops when none are left', () => {
  const asked = vi.spyOn(window, 'requestAnimationFrame');
  const counts = [0, 0, 0], ids = [0, 0, 0];
  const loop = (i: number, after: number) => () => { counts[i]++; ids[i] = requestCalmFrame(loop(i, after), after); };
  loop(0, 0)(); loop(1, 0)(); loop(2, 250)();
  vi.advanceTimersByTime(2000);
  expect(asked.mock.calls.length).toBeLessThanOrEqual(62);
  expect(counts[0]).toBeGreaterThan(35);
  expect(Math.abs(counts[0] - counts[1])).toBeLessThanOrEqual(1);
  expect(counts[2]).toBeGreaterThanOrEqual(6);
  expect(counts[2]).toBeLessThanOrEqual(9);
  ids.forEach(cancelCalmFrame);
  vi.advanceTimersByTime(100);
  const before = asked.mock.calls.length, last = [...counts];
  vi.advanceTimersByTime(1000);
  expect(asked.mock.calls.length).toBe(before);
  expect(counts).toEqual(last);
});

it('serves an earlier request while already waiting for a later one', () => {
  const ran: string[] = [];
  requestCalmFrame(() => ran.push('late'), 250);
  requestCalmFrame(() => ran.push('soon'));
  vi.advanceTimersByTime(100);
  expect(ran).toEqual(['soon']);
  vi.advanceTimersByTime(250);
  expect(ran).toEqual(['soon', 'late']);
});
