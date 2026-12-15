import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Copy, Check, Download, X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Chat images the way standard chat apps show them: rounded thumbnails in the
 * message (one large, several in a grid) that open a full-window viewer with
 * arrow keys, copy and download.
 */
export function ChatImages({ images, className, align = 'start', alt = 'Image' }: {
  images: string[];
  className?: string;
  align?: 'start' | 'end';
  alt?: string;
}) {
  const [open, setOpen] = useState<number | null>(null);
  if (!images.length) return null;
  const single = images.length === 1;
  return <>
    <div className={cn(
      single ? 'flex' : 'grid max-w-[min(100%,360px)] grid-cols-2 gap-1.5',
      align === 'end' && 'ml-auto',
      className,
    )}>
      {images.map((src, i) => (
        <button key={i} type="button" onClick={() => setOpen(i)} aria-label={`Open ${alt.toLowerCase()} ${i + 1}`}
          className={cn('group/img relative cursor-zoom-in overflow-hidden rounded-2xl bg-white/[0.04] outline-none ring-white/30 focus-visible:ring-2',
            single ? 'max-w-[min(100%,320px)]' : 'aspect-square')}>
          <img src={src} alt={`${alt} ${i + 1}`} loading="lazy" draggable={false}
            className={cn('block transition-opacity group-hover/img:opacity-90', single ? 'max-h-72 w-auto max-w-full object-contain' : 'size-full object-cover')} />
        </button>
      ))}
    </div>
    {open !== null && <ImageViewer images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
  </>;
}

function ImageViewer({ images, index, onIndex, onClose }: { images: string[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const src = images[index];
  const step = useCallback((d: number) => onIndex((index + d + images.length) % images.length), [index, images.length, onIndex]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && images.length > 1) step(1);
      else if (e.key === 'ArrowLeft' && images.length > 1) step(-1);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [images.length, onClose, step]);

  const copy = async () => {
    try {
      const blob = await (await fetch(src)).blob();
      await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* not copyable (remote or unsupported type) */ }
  };

  const button = 'grid size-9 place-items-center rounded-full bg-white/10 text-white/90 transition-colors hover:bg-white/20';
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Image viewer" onClick={onClose}
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm animate-in fade-in-0">
      <div className="absolute right-3 top-3 flex gap-2" onClick={e => e.stopPropagation()}>
        <button type="button" className={button} onClick={copy} title={copied ? 'Copied' : 'Copy image'}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />}</button>
        <a className={button} href={src} download title="Download"><Download className="size-4" /></a>
        <button type="button" className={button} onClick={onClose} title="Close (Esc)"><X className="size-4" /></button>
      </div>
      {images.length > 1 && <>
        <button type="button" className={cn(button, 'absolute left-3 top-1/2 -translate-y-1/2')} onClick={e => { e.stopPropagation(); step(-1); }} aria-label="Previous image"><ChevronLeft className="size-5" /></button>
        <button type="button" className={cn(button, 'absolute right-3 top-1/2 -translate-y-1/2')} onClick={e => { e.stopPropagation(); step(1); }} aria-label="Next image"><ChevronRight className="size-5" /></button>
        <span className="absolute bottom-4 left-1/2 -translate-x-1/2 text-xs text-white/60">{index + 1} / {images.length}</span>
      </>}
      <img src={src} alt="" onClick={e => e.stopPropagation()} className="max-h-full max-w-full rounded-xl object-contain shadow-2xl" />
    </div>,
    document.body,
  );
}
