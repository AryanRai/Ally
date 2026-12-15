import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTextGrowing } from './useTextGrowing';

describe('useTextGrowing', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is on only while text streams in, and off while the agent just thinks', () => {
    const { result, rerender } = renderHook(({ text }) => useTextGrowing(text, 1000), { initialProps: { text: '' } });
    expect(result.current).toBe(false);
    rerender({ text: 'Hel' });
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(600); });
    rerender({ text: 'Hello' });
    act(() => { vi.advanceTimersByTime(600); });
    expect(result.current).toBe(true);
    act(() => { vi.advanceTimersByTime(500); });
    expect(result.current).toBe(false); // paused to think or run a tool
    rerender({ text: '' }); // next turn
    expect(result.current).toBe(false);
  });
});
