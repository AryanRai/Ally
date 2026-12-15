import { engineColor } from '@/lib/engineColor';
import { cn } from '@/lib/utils';

/** Small tinted engine label: dot + name in the engine's colour. Unknown engines stay neutral. */
export function EngineTag({ provider, label, className }: { provider?: string | null; label: string; className?: string }) {
  const color = engineColor(provider);
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[10.5px] leading-4', !color && 'text-foreground/35', className)}
      style={color ? { color, backgroundColor: `${color}1f` } : undefined}>
      {color && <span aria-hidden="true" className="size-1.5 rounded-full" style={{ backgroundColor: color }} />}
      {label}
    </span>
  );
}

export function EngineDot({ provider, className }: { provider?: string | null; className?: string }) {
  const color = engineColor(provider);
  return color ? <span aria-hidden="true" className={cn('inline-block size-1.5 shrink-0 rounded-full', className)} style={{ backgroundColor: color }} /> : null;
}
