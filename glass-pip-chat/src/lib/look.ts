// Ally's look: orb, glow, palette and robot styling in one persisted store, so
// the composer, the window glow, the pill and Settings all read the same values.
import { useCallback, useSyncExternalStore } from 'react';
import {
  LIVE_ORB_PALETTE_PRESETS,
  type LiveOrbPaletteColors,
  type LiveOrbPalettePresetId,
} from '@/components/glow/livePalette';
import type { LiveOrbStyle, PanelGlowStyle } from '@/components/glow/styles';

export interface RobotLook {
  /** Main body color (agent-robot-avatar `color`) */
  color: string;
  /** 0 = square head, 100 = round */
  headRoundness: number;
  antennaFlash: boolean;
  /** Eyes follow the cursor anywhere on screen */
  followCursor: boolean;
  /** Minutes idle before it dozes off; 0 never */
  autoSleepMinutes: number;
  motion: 'auto' | 'reduce' | 'full';
}

export interface Look {
  orbStyle: LiveOrbStyle;
  palette: { preset: LiveOrbPalettePresetId; custom: LiveOrbPaletteColors };
  glowStyle: PanelGlowStyle;
  /** 0–100 */
  glowIntensity: number;
  /** Window edge glows while the agent works */
  responseGlow: boolean;
  /** Window edge glows while you type */
  inputGlow: boolean;
  /** Orb turns into the robot while Ally sees or hears (capture, voice, perception tools) */
  morphToRobot: boolean;
  robot: RobotLook;
  /** Liquid glass theme: see-through Acrylic window plus WebGL glass controls (off: the dark Mica look). */
  liquidGlass: boolean;
}

export const DEFAULT_LOOK: Look = {
  orbStyle: 'energy-orb',
  palette: { preset: 'sunset', custom: ['#FF6B35', '#F72585', '#FFB347'] },
  glowStyle: 'cloud',
  glowIntensity: 65,
  responseGlow: true,
  inputGlow: true,
  morphToRobot: true,
  liquidGlass: false,
  robot: {
    color: '#08090b',
    headRoundness: 60,
    antennaFlash: true,
    followCursor: true,
    autoSleepMinutes: 3,
    motion: 'auto',
  },
};

const KEY = 'ally-look';
const listeners = new Set<() => void>();

export function mergeLook(saved: Partial<Look> | null | undefined): Look {
  if (!saved || typeof saved !== 'object') return DEFAULT_LOOK;
  return { ...DEFAULT_LOOK, ...saved, palette: { ...DEFAULT_LOOK.palette, ...saved.palette }, robot: { ...DEFAULT_LOOK.robot, ...saved.robot } };
}

function read(): Look {
  try {
    return mergeLook(JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Look> | null);
  } catch {
    return DEFAULT_LOOK;
  }
}

let current = read();

let touched = false;

function write(next: Look, persist = true) {
  current = next;
  if (persist) touched = true;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  if (persist && typeof window !== 'undefined') void window.pip?.look?.save?.(next)?.catch?.(() => {});
  publishToDevices(next);
  applyGlassTheme(next.liquidGlass);
  listeners.forEach(l => l());
}

/** Thin the page tint (CSS `[data-glass]`) and switch the window to Acrylic so the desktop shows through. */
let glassApplied: boolean | null = null;
function applyGlassTheme(on: boolean) {
  if (typeof document === 'undefined' || glassApplied === on) return;
  glassApplied = on;
  if (on) document.documentElement.dataset.glass = 'on'; else delete document.documentElement.dataset.glass;
  void window.pip?.look?.material?.(on ? 'acrylic' : 'mica')?.catch?.(() => {});
}

if (typeof window !== 'undefined') {
  // Another Ally window (or the settings page) changed it
  window.addEventListener('storage', e => {
    if (e.key === KEY) { current = read(); applyGlassTheme(current.liquidGlass); listeners.forEach(l => l()); }
  });
}

/** The subset phone and watch mirror, with the palette already resolved to colors. */
export function deviceLook(look: Look) {
  return {
    orbStyle: look.orbStyle,
    colors: paletteColors(look),
    glowStyle: look.glowStyle,
    glowIntensity: look.glowIntensity,
    responseGlow: look.responseGlow,
    inputGlow: look.inputGlow,
  };
}

function publishToDevices(look: Look) {
  if (typeof window === "undefined") return;
  void window.pip?.look?.publish(deviceLook(look))?.catch?.(() => {});
}

// The userData file is the source of truth (localStorage is lazily flushed and per-origin).
// Devices that connect later get the last published look from main.
if (typeof window !== "undefined") queueMicrotask(() => {
  const saved = window.pip?.look?.saved?.();
  if (!saved) { publishToDevices(current); applyGlassTheme(current.liquidGlass); return; }
  void saved.then(value => {
    if (touched) return; // the user already changed something this run
    if (value) write(mergeLook(value as Partial<Look>), false);
    else if (localStorage.getItem(KEY)) void window.pip?.look?.save?.(current); // migrate the old store
    publishToDevices(current); applyGlassTheme(current.liquidGlass);
  }, () => { publishToDevices(current); applyGlassTheme(current.liquidGlass); });
});

const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

export function paletteColors(look: Look): LiveOrbPaletteColors {
  if (look.palette.preset === 'custom') return look.palette.custom;
  return LIVE_ORB_PALETTE_PRESETS.find(p => p.id === look.palette.preset)?.colors ?? DEFAULT_LOOK.palette.custom;
}

export function useLook() {
  const look = useSyncExternalStore(subscribe, () => current);
  const update = useCallback((patch: Partial<Omit<Look, 'robot'>> & { robot?: Partial<RobotLook> }) => {
    write({ ...current, ...patch, robot: { ...current.robot, ...patch.robot } });
  }, []);
  const reset = useCallback(() => write(DEFAULT_LOOK), []);
  return { look, colors: paletteColors(look), update, reset };
}
