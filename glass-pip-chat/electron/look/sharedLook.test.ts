import { afterEach, describe, expect, it, vi } from 'vitest';
import { onSharedLook, publishSharedLook, resetSharedLook, sanitizeSharedLook, sharedLook } from './sharedLook';

const look = { orbStyle: 'siri-orb', colors: ['#ff6b35', '#F72585', '#FFB347'], glowStyle: 'cloud', glowIntensity: 65, responseGlow: true, inputGlow: false };

describe('shared look', () => {
  afterEach(resetSharedLook);

  it('keeps only the fields devices understand', () => {
    const value = sanitizeSharedLook({ ...look, glowIntensity: 400, robot: { color: '#000' } }, 5);
    expect(value).toEqual({ ...look, colors: ['#FF6B35', '#F72585', '#FFB347'], glowIntensity: 100, updatedAt: 5 });
  });

  it('rejects unknown orb styles and bad colors', () => {
    expect(sanitizeSharedLook({ ...look, orbStyle: 'x' })).toBeNull();
    expect(sanitizeSharedLook({ ...look, colors: ['red', 'blue', 'green'] })).toBeNull();
    expect(sanitizeSharedLook({ ...look, glowStyle: 'x' })?.glowStyle).toBe('default');
  });

  it('notifies once per real change', () => {
    const seen = vi.fn();
    onSharedLook(seen);
    expect(publishSharedLook(look)).toBe(true);
    expect(publishSharedLook(look)).toBe(false);
    expect(publishSharedLook({ ...look, glowIntensity: 20 })).toBe(true);
    expect(seen).toHaveBeenCalledTimes(2);
    expect(sharedLook()?.glowIntensity).toBe(20);
  });
});
