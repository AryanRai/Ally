import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configureSavedLook, readSavedLook, writeSavedLook } from './savedLook';

describe('savedLook', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ally-look-'));
  afterEach(() => fs.rmSync(path.join(dir, 'look.json'), { force: true }));

  it('round-trips the full look through the file', () => {
    configureSavedLook(path.join(dir, 'look.json'));
    expect(readSavedLook()).toBeNull();
    expect(writeSavedLook({ orbStyle: 'siri-orb', palette: { preset: 'aurora' } })).toBe(true);
    expect(readSavedLook()).toEqual({ orbStyle: 'siri-orb', palette: { preset: 'aurora' } });
  });

  it('rejects non-objects and oversized payloads', () => {
    configureSavedLook(path.join(dir, 'look.json'));
    expect(writeSavedLook([1, 2])).toBe(false);
    expect(writeSavedLook('x')).toBe(false);
    expect(writeSavedLook({ big: 'x'.repeat(70 * 1024) })).toBe(false);
    expect(readSavedLook()).toBeNull();
  });
});
