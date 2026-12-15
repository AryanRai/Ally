// Universal diagram/artifact blocks: any agent (Claude Code, Codex, Antigravity, Grok, the Chief)
// can answer with a fenced ```mermaid, ```svg, ```html or ```three block and Ally renders it live,
// like Claude artifacts or ChatGPT canvas. Everything runs in the same opaque, network-less sandbox
// the study board uses (FittedDiagram): no preload, no parent access, no remote fetches.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Code2, Copy, Download, Eye, Maximize2, X } from 'lucide-react';
import { FittedDiagram } from '@/visualTutor/DiagramFrame';
import { cn } from '@/lib/utils';

export type RichKind = 'mermaid' | 'svg' | 'html' | 'three';
export const RICH_LANGUAGES = ['mermaid', 'mmd', 'svg', 'html', 'htm', 'three', 'threejs', 'artifact'];
const LABEL: Record<RichKind, string> = { mermaid: 'Diagram', svg: 'SVG', html: 'HTML preview', three: '3D scene' };
const EXT: Record<RichKind, string> = { mermaid: 'mmd', svg: 'svg', html: 'html', three: 'js' };

/** Which renderer a fence gets; null keeps it an ordinary code block. */
export function richKind(language: string, code: string): RichKind | null {
  const lang = language.toLowerCase();
  if (lang === 'mermaid' || lang === 'mmd') return 'mermaid';
  if (lang === 'three' || lang === 'threejs') return 'three';
  if (lang === 'svg' || (lang === 'xml' && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(code))) return 'svg';
  if (lang === 'html' || lang === 'htm' || lang === 'artifact') return 'html';
  return null;
}

/** HTML blocks are often samples to copy, so only page-like ones open as a preview. */
export function previewByDefault(kind: RichKind, code: string) {
  return kind !== 'html' || /<!doctype|<html[\s>]|<body[\s>]|<svg[\s>]|<canvas[\s>]|<script[\s>]|<style[\s>]/i.test(code);
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** The sandbox document and runtime for a block. */
export function richDocument(kind: RichKind, code: string): { html: string; runtime?: 'mermaid' | 'three' } {
  if (kind === 'mermaid') return { html: `<pre class="mermaid" style="margin:0;display:flex;justify-content:center;background:transparent">${escape(code.trim())}</pre>`, runtime: 'mermaid' };
  if (kind === 'three') return { html: `<div id="app" style="width:100%;height:360px"></div><script>${code.replace(/<\/script/gi, '<\\/script')}</script>`, runtime: 'three' };
  if (kind === 'html' && /\bTHREE\./.test(code)) return { html: code, runtime: 'three' };
  if (kind === 'html' && /class=["']mermaid["']/.test(code)) return { html: code, runtime: 'mermaid' };
  return { html: code };
}

function useStable(value: string, wait = 400) {
  const [stable, setStable] = useState(value);
  useEffect(() => { const t = setTimeout(() => setStable(value), wait); return () => clearTimeout(t); }, [value, wait]);
  return stable;
}

function ToolButton({ label, onClick, children, active }: { label: string; onClick: () => void; children: React.ReactNode; active?: boolean }) {
  return <button type="button" onClick={onClick} aria-label={label} title={label} aria-pressed={active}
    className={cn('grid size-7 place-items-center rounded-md text-foreground/55 transition-colors hover:bg-white/10 hover:text-foreground', active && 'bg-white/10 text-foreground')}>{children}</button>;
}

export default function RichBlock({ code, language, isIncomplete = false }: { code: string; language: string; isIncomplete?: boolean }) {
  const kind = richKind(language, code) ?? 'html';
  const [mode, setMode] = useState<'preview' | 'code'>(() => previewByDefault(kind, code) ? 'preview' : 'code');
  const [copied, setCopied] = useState(false);
  const [large, setLarge] = useState(false);
  // Render once the block has stopped streaming, so a half-written diagram never flashes errors.
  const settled = useStable(code);
  const ready = !isIncomplete && settled === code;
  const doc = richDocument(kind, settled);
  const title = LABEL[kind];
  useEffect(() => { if (!large) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && setLarge(false); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [large]);

  const copy = () => void navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  const save = () => {
    const url = URL.createObjectURL(new Blob([code], { type: kind === 'svg' ? 'image/svg+xml' : 'text/plain' }));
    const a = document.createElement('a'); a.href = url; a.download = `ally-${kind}.${EXT[kind]}`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="not-prose my-3 overflow-hidden rounded-xl border border-white/10 bg-white/[0.025]" data-rich-block={kind}>
      <div className="flex items-center gap-1 border-b border-white/8 py-1 pl-3 pr-1">
        <span className="flex-1 truncate text-xs font-medium text-foreground/60">{isIncomplete ? `Drawing ${LABEL[kind].toLowerCase()}…` : title}</span>
        <ToolButton label="Preview" active={mode === 'preview'} onClick={() => setMode('preview')}><Eye className="size-3.5" /></ToolButton>
        <ToolButton label="Code" active={mode === 'code'} onClick={() => setMode('code')}><Code2 className="size-3.5" /></ToolButton>
        <ToolButton label={copied ? 'Copied' : 'Copy'} onClick={copy}>{copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}</ToolButton>
        <ToolButton label="Save" onClick={save}><Download className="size-3.5" /></ToolButton>
        {mode === 'preview' && ready && <ToolButton label="Open large" onClick={() => setLarge(true)}><Maximize2 className="size-3.5" /></ToolButton>}
      </div>
      {mode === 'code' || !ready ? (
        <pre className={cn('max-h-80 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed text-foreground/70', !ready && mode === 'preview' && 'animate-pulse')}><code>{code}</code></pre>
      ) : (
        <FittedDiagram title={title} html={doc.html} runtime={doc.runtime} maxHeight={kind === 'three' ? 400 : 480} className="w-full bg-transparent" />
      )}
      {large && createPortal(
        <div role="dialog" aria-label={title} className="dark fixed inset-0 z-[150] flex flex-col bg-black/85 p-4 backdrop-blur-sm">
          <div className="mb-2 flex items-center gap-2 text-sm text-white/80"><span className="flex-1">{title}</span>
            <button type="button" onClick={() => setLarge(false)} aria-label="Close" className="grid size-8 place-items-center rounded-full hover:bg-white/10"><X className="size-4" /></button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-white/10">
            <FittedDiagram title={title} html={doc.html} runtime={doc.runtime} fill className="w-full flex-1 bg-transparent" />
          </div>
        </div>, document.body)}
    </div>
  );
}

/** Streamdown custom renderers: one entry per fence language. */
export const richRenderers = [{ language: RICH_LANGUAGES, component: ({ code, language, isIncomplete }: { code: string; language: string; isIncomplete: boolean }) =>
  richKind(language, code) ? <RichBlock code={code} language={language} isIncomplete={isIncomplete} /> : <pre className="overflow-auto rounded-lg bg-white/[0.04] p-3 font-mono text-[11.5px]"><code>{code}</code></pre> }];
