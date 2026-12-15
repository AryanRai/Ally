// The renderer's full Look, mirrored to a file under userData. localStorage alone lost it:
// Chromium flushes it lazily (a hard kill drops recent changes) and it is per-origin
// (dev server vs packaged file:// keep separate stores). The file is the source of truth.
import fs from 'node:fs';

const MAX_BYTES = 64 * 1024;
let file = '';

export function configureSavedLook(path: string) { file = path; }

export function readSavedLook(): unknown {
  if (!file) return null;
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (text.length > MAX_BYTES) return null;
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

/** Stores a plain JSON object (atomically, so a crash mid-write keeps the old look). */
export function writeSavedLook(value: unknown): boolean {
  if (!file || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  let text: string;
  try { text = JSON.stringify(value); } catch { return false; }
  if (text.length > MAX_BYTES) return false;
  try {
    fs.writeFileSync(`${file}.tmp`, text);
    fs.renameSync(`${file}.tmp`, file);
    return true;
  } catch { return false; }
}
