import { describe, expect, it } from 'vitest';
import { appendLine, fromPcm16, toPcm16 } from './useLiveCall';
import { formatDuration } from '@/components/call/CallScreen';
import { when } from '@/components/chief/ChiefPanel';

describe('live call helpers', () => {
  it('round-trips PCM16 and clips', () => {
    const pcm = toPcm16(new Float32Array([0, 0.5, -1, 2]));
    expect(pcm.byteLength).toBe(8);
    const back = fromPcm16(pcm);
    expect(back[0]).toBe(0); expect(back[1]).toBeCloseTo(0.5, 3); expect(back[2]).toBeCloseTo(-1, 3); expect(back[3]).toBeCloseTo(1, 3);
  });
  it('merges streamed caption fragments per speaker', () => {
    let lines = appendLine([], 'user', 'Check the ');
    lines = appendLine(lines, 'user', 'build');
    lines = appendLine(lines, 'assistant', 'On it.');
    expect(lines).toEqual([{ role: 'user', text: 'Check the build' }, { role: 'assistant', text: 'On it.' }]);
  });
  it('formats call time and check times', () => {
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_661_000)).toBe('1:01:01');
    expect(when(1_000_000 + 5 * 60_000, 1_000_000)).toBe('in 5 min');
    expect(when(1_000_000 - 2 * 60_000, 1_000_000)).toBe('2 min ago');
  });
});
