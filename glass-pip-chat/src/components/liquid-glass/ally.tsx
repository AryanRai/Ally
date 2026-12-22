// Ally's adapters for the opt-in Liquid Glass experiment (Settings › Look › Experimental).
// The other files in this folder are third-party registry code (MIT, liquidglass.onemorethink.dev,
// `npx shadcn@4.24.1 add .../r/{card,button,tabs,dropdown-menu,slider}.json`) and stay verbatim;
// Ally-specific choices live here so a re-install can't drop them.
//
// Ally has no `.dark` class on <html>, so each glass surface sits in a `dark` scope: the
// components' CSS fallback (first paint, or no WebGL2) then uses their dark tint. Once WebGL2
// draws, the glass picks its tone from the backdrop by itself.
import type { ReactNode } from 'react';
import { GlassCard } from './glass-card';
import { GlassLayer, type GlassOptics } from './glass-layer';
import { GlassButton, type GlassButtonProps } from './glass-button';
import { GlassTabs, type GlassTabsProps } from './glass-tabs';
import { RangeSlider, type RangeSliderProps } from './controls/RangeSlider';
import { cn } from '@/lib/utils';

export function DarkScope({ children }: { children: ReactNode }) {
  return <div className="dark contents">{children}</div>;
}

/** The composer's message bar as a glass card. */
export function GlassComposerBar({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <DarkScope>
      <GlassCard className={cn('relative w-full rounded-[22px]', className)} tint={0.55} blur={8}>
        {children}
      </GlassCard>
    </DarkScope>
  );
}

/** A round, icon-sized glass button (send / stop / resume). */
export function GlassIconButton({ className, ...props }: GlassButtonProps) {
  return (
    <DarkScope>
      <GlassButton size="sm" pull={false} className={cn('!size-8 !px-0', className)} {...props} />
    </DarkScope>
  );
}

/** A bare slider: the label names it for screen readers but is not drawn. */
export function GlassSlider({ className, ...props }: RangeSliderProps & { label: string; className?: string }) {
  return (
    <div className={cn('dark min-w-0 flex-1 [&>div]:max-w-none [&>div]:gap-0 [&_label]:sr-only', className)}>
      <RangeSlider theme="dark" showValue={false} size="sm" {...props} />
    </div>
  );
}

/** Full-width segmented tabs (sidebar Chats / By folder). */
export function AllyGlassTabs<T extends string>({ className, ...props }: GlassTabsProps<T>) {
  return (
    <DarkScope>
      <GlassTabs size="sm" className={cn('*:flex-1', className)} {...props} />
    </DarkScope>
  );
}

// A still glass sheet like GlassCard's (radial rim bend, frost, dark tint with a fine white line),
// for surfaces Ally already renders itself, such as Radix menus.
const MENU_OPTICS: GlassOptics = {
  bendMode: 'radial', frostMix: 1, frostEdge: 1, saturation: 1.5, refraction: 1, bendDepth: 0.7, bendCurve: 12,
  dispersion: 0, magnify: 0, light: 0, cursorLight: false, shadow: 0,
  borderColor: '#000000', borderAlpha: 0, borderWidth: 0.95, outlineColor: '#000000', outlineAlpha: 0, outlineWidth: 0.1,
  dark: { tintColor: '#282828', tint: 0.62, borderColor: '#ffffff', borderAlpha: 0.35, outlineColor: '#000000', outlineAlpha: 0.17 },
};

/**
 * Glass for an existing popup (Radix dropdown content and sub-menus). Render it as the host's
 * first child and put `data-glass-host` on the host; the host keeps its own look until the glass draws.
 */
export function GlassMenuSurface() {
  return <GlassLayer material="clear" tint={0.62} blur={8} swell={false} pull={false} optics={MENU_OPTICS} />;
}

/**
 * An on/off switch whose thumb is a glass lens sliding over a tinted track
 * (Settings toggles while Liquid Glass is on). Same semantics as a checkbox: role="switch".
 */
export function GlassSwitch({ checked, onCheckedChange, disabled, label, className }: {
  checked: boolean; onCheckedChange: (next: boolean) => void; disabled?: boolean; label?: string; className?: string;
}) {
  return (
    <DarkScope>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn('relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border border-white/10 transition-colors duration-300 outline-none focus-visible:ring-2 focus-visible:ring-[#3291FF] disabled:opacity-40',
          checked ? 'bg-emerald-500/70' : 'bg-white/10', className)}>
        <span data-glass-host="" className={cn('relative block h-[18px] w-[24px] rounded-full border border-white/20 bg-white/80 shadow-sm transition-transform duration-300 ease-[cubic-bezier(.2,.8,.2,1)]',
          checked ? 'translate-x-[12px]' : 'translate-x-[1px]')}>
          <GlassLayer material="clear" tint={0.1} pull={false} swell={false} />
        </span>
      </button>
    </DarkScope>
  );
}
