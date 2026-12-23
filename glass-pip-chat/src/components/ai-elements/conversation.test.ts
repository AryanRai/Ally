import { expect, it } from 'vitest';
import { reachableBottom } from './conversation';

const at = (scrollTop: number) => ({ scrollElement: { scrollTop } as HTMLElement, contentElement: {} as HTMLElement });

it('counts a position rounded to the screen as the bottom, so auto-scroll can finish', () => {
  expect(reachableBottom(101, at(100.8))).toBe(100.8);
  expect(reachableBottom(101, at(101.33))).toBe(101.33);
  expect(reachableBottom(101, at(90))).toBe(101);
});
