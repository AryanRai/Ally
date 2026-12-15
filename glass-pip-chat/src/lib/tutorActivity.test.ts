import { describe, expect, it } from 'vitest';
import { tutorBoardActive } from './tutorActivity';

describe('tutorBoardActive', () => {
  it('treats a board object with a truthy id as active', () => {
    expect(tutorBoardActive({ id: 'board-1' })).toBe(true);
    expect(tutorBoardActive({ id: 'board-1', steps: [] })).toBe(true);
  });

  it('treats null as inactive (what publish() sends after close())', () => {
    expect(tutorBoardActive(null)).toBe(false);
  });

  it('treats an object without a truthy id as inactive', () => {
    expect(tutorBoardActive({})).toBe(false);
    expect(tutorBoardActive({ id: undefined })).toBe(false);
    expect(tutorBoardActive({ id: null })).toBe(false);
    expect(tutorBoardActive({ id: '' })).toBe(false);
  });

  it('treats non-objects as inactive', () => {
    expect(tutorBoardActive(undefined)).toBe(false);
    expect(tutorBoardActive('board-1')).toBe(false);
    expect(tutorBoardActive(0)).toBe(false);
    expect(tutorBoardActive(false)).toBe(false);
  });
});
