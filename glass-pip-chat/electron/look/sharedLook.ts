// The part of Ally's look that phone and watch mirror: orb style, palette and the
// window halo glow. The renderer owns the full Look (src/lib/look.ts); it publishes
// this subset here, main persists it and the device socket fans it out.
import fs from 'node:fs';

export type SharedOrbStyle = 'energy-orb' | 'siri-orb' | 'cloud-wave-orb' | 'agent-avatar';
export type SharedGlowStyle = 'default' | 'violet-bloom' | 'nebula' | 'neon-pulse' | 'cloud' | 'spotlight';

export interface SharedLook {
  orbStyle: SharedOrbStyle;
  /** Three #RRGGBB colors, already resolved from the preset or custom palette. */
  colors: [string, string, string];
  glowStyle: SharedGlowStyle;
  /** 0–100 */
  glowIntensity: number;
  responseGlow: boolean;
  inputGlow: boolean;
  updatedAt: number;
}

const ORB = new Set<SharedOrbStyle>(['energy-orb', 'siri-orb', 'cloud-wave-orb', 'agent-avatar']);
const GLOW = new Set<SharedGlowStyle>(['default', 'violet-bloom', 'nebula', 'neon-pulse', 'cloud', 'spotlight']);
const HEX = /^#[0-9a-f]{6}$/i;

/** Accept only the shape devices understand; anything else is dropped. */
export function sanitizeSharedLook(value: unknown, now = Date.now()): SharedLook | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const colors = Array.isArray(v.colors) ? v.colors.filter((c): c is string => typeof c === 'string' && HEX.test(c)) : [];
  if (!ORB.has(v.orbStyle as SharedOrbStyle) || colors.length < 3) return null;
  const intensity = Number(v.glowIntensity);
  return {
    orbStyle: v.orbStyle as SharedOrbStyle,
    colors: [colors[0], colors[1], colors[2]].map(c => c.toUpperCase()) as SharedLook['colors'],
    glowStyle: GLOW.has(v.glowStyle as SharedGlowStyle) ? v.glowStyle as SharedGlowStyle : 'default',
    glowIntensity: Number.isFinite(intensity) ? Math.max(0, Math.min(100, Math.round(intensity))) : 65,
    responseGlow: v.responseGlow !== false,
    inputGlow: v.inputGlow !== false,
    updatedAt: now,
  };
}

const same = (a: SharedLook | null, b: SharedLook) => !!a && a.orbStyle === b.orbStyle && a.glowStyle === b.glowStyle
  && a.glowIntensity === b.glowIntensity && a.responseGlow === b.responseGlow && a.inputGlow === b.inputGlow
  && a.colors.join() === b.colors.join();

let file = '';
let current: SharedLook | null = null;
const listeners = new Set<(look: SharedLook) => void>();

export function configureSharedLook(path: string) {
  file = path;
  try { current = sanitizeSharedLook(JSON.parse(fs.readFileSync(path, 'utf8')), 0); } catch { current = null; }
}

export function sharedLook() { return current; }

/** Returns true when the look changed (and listeners were told). */
export function publishSharedLook(value: unknown): boolean {
  const next = sanitizeSharedLook(value);
  if (!next || same(current, next)) return false;
  current = next;
  if (file) fs.promises.writeFile(file, JSON.stringify(next)).catch(() => {});
  listeners.forEach(l => { try { l(next); } catch { /* one bad listener can't block the rest */ } });
  return true;
}

export function onSharedLook(listener: (look: SharedLook) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Test hook. */
export function resetSharedLook() { current = null; file = ''; listeners.clear(); }
