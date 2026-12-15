import { Ref, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react';
import { Clipboard, Cpu, FolderOpen, Lasso, LoaderCircle, ArrowUp, Play, Plus, Square, Eye, ShieldCheck, ShieldAlert, ImagePlus, Paperclip, Monitor, FileText, X } from 'lucide-react';
import { PromptInput, PromptInputSubmit, PromptInputTextarea } from '@/components/ai-elements/prompt-input';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import AgentSelectors from './AgentSelectors';
import AuroraGlow from '@/components/glow/AuroraGlow';
import AgentPresence from '@/components/glow/AgentPresence';
import type { OrbMood } from '@/components/glow/EnergyOrb';
import type { RobotStatus } from '@/components/glow/RobotAvatar';
import { GlassComposerBar, GlassIconButton } from '@/components/liquid-glass/ally';
import { useLook } from '@/lib/look';
import { cn } from '@/lib/utils';
import type { Message } from '@/types/chat';
import type { AgentPermission, AgentProvider } from '@/types/agent';
import type { ContextData } from '@/hooks/useContextMonitoring';
import type { ChatAttachment } from '../../../electron/ipc/attachments';

export type { ChatAttachment };

interface ChatInputProps {
  accountControls?: ReactNode;
  ref?: Ref<HTMLTextAreaElement>;
  input: string;
  setInput: (value: string) => void;
  /** Sends the typed text; attachments ride along when the user added some */
  onSend: (mode?: 'steer' | 'queue', attachments?: ChatAttachment[]) => void;
  isTyping: boolean;
  /** The answer text is streaming in right now (drives the glow; thinking and tools don't). Defaults to isTyping. */
  writing?: boolean;
  workingStatus?: string;
  onStop: () => void;
  onResume?: () => void;
  /** The turn belongs to another app, so Ally can show it but not stop it */
  stopDisabledReason?: string;
  contextData: ContextData;
  onExplainClipboard: () => void;
  placeholder?: string;
  messages?: Message[];
  /** Ally is seeing or hearing: the orb morphs into the robot */
  sensing?: boolean;
  robotStatus?: RobotStatus;
  /** Voice: the orb toggles it, like Mary's live-mode orb */
  voice: {
    enabled: boolean;
    listening: boolean;
    onToggle: () => void;
  };
  /** Robot mode — DroidCore persona + robot MCP servers handed to the agent */
  robotMode?: boolean;
  onRobotModeToggle?: () => void;
  /** The agent behind this chat */
  agent: {
    label: string;
    provider: AgentProvider;
    model: string;
    folder: string;
    homeFolder?: string;
    recentFolders: string[];
    permission: AgentPermission;
    onPickFolder: () => void;
    onCyclePermission: () => void;
    onModel: (id: string) => void;
    onFolder: (folder: string) => void;
    onPermission: (permission: AgentPermission) => void;
  };
}

const PERMISSION: Record<AgentPermission, { text: string; title: string }> = {
  readonly: { text: 'Read-only', title: 'Agent can read but not change files' },
  edit: { text: 'Can edit', title: 'Agent can edit files in the folder; risky commands may be blocked' },
  full: { text: 'Full access', title: 'Unrestricted files and fewer prompts; required browser confirmations still apply' },
};
const MAX_ATTACHMENTS = 10;

function folderName(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

const formatSize = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;

/** Pasted or dropped files: use the file on disk when there is one, else store the bytes. */
async function toAttachments(files: File[]): Promise<ChatAttachment[]> {
  const api = window.pip?.attachments;
  if (!api) return [];
  const out: ChatAttachment[] = [];
  for (const file of files) {
    try { out.push(await api.fromFile(file)); continue; } catch { /* no path: pasted bytes */ }
    try {
      const ext = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'bin';
      out.push(await api.save(file.name || `pasted-${Date.now()}.${ext}`, new Uint8Array(await file.arrayBuffer())));
    } catch (error) { console.warn('[attachments]', error); }
  }
  return out;
}

/** One attachment in the tray above the text: image thumbnail or file card, with remove. */
function AttachmentChip({ item, onRemove }: { item: ChatAttachment; onRemove: () => void }) {
  return (
    <div className="group/att relative shrink-0" title={item.path}>
      {item.kind === 'image' && item.thumbnail ? (
        <img src={item.thumbnail} alt={item.name} className="size-14 rounded-xl object-cover ring-1 ring-white/10" />
      ) : (
        <div className="flex h-14 w-48 items-center gap-2.5 rounded-xl bg-white/[0.06] px-2.5 ring-1 ring-white/10">
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sky-500/80 text-white"><FileText className="size-4" /></span>
          <span className="min-w-0">
            <span className="block truncate text-xs font-medium text-foreground">{item.name}</span>
            <span className="block text-[11px] text-foreground/50">{formatSize(item.size)}</span>
          </span>
        </div>
      )}
      <button type="button" onClick={onRemove} aria-label={`Remove ${item.name}`}
        className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-neutral-800 text-white/90 ring-1 ring-white/20 transition-colors hover:bg-neutral-700">
        <X className="size-3" />
      </button>
    </div>
  );
}

// Strip PromptInput's own box: the rounded message bar below draws the frame instead
const BARE_GROUP =
  '[&>[data-slot=input-group]]:border-0! [&>[data-slot=input-group]]:bg-transparent! [&>[data-slot=input-group]]:ring-0! [&>[data-slot=input-group]]:shadow-none! [&>[data-slot=input-group]]:overflow-visible! [&>[data-slot=input-group]]:block! [&>[data-slot=input-group]]:h-auto!';

/**
 * Composer: a standard chat message bar (attachment tray, text, then a row
 * with "+" attach menu, agent chips, the voice orb and send), with Ally's
 * aurora glow behind it while the agent responds.
 */
export default function ChatInput({
  ref,
  input,
  setInput,
  onSend,
  isTyping,
  writing,
  workingStatus = 'Working…',
  onStop,
  onResume,
  stopDisabledReason,
  contextData,
  onExplainClipboard,
  placeholder = 'Ask the agent…',
  sensing = false,
  robotStatus,
  voice,
  robotMode = false,
  onRobotModeToggle,
  agent,
  accountControls,
}: ChatInputProps) {
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState('');
  const dragDepth = useRef(0);
  const { colors, look } = useLook();
  const glowing = (writing ?? isTyping) || voice.listening;
  const mood: OrbMood = isTyping ? 'busy' : voice.listening ? 'listening' : 'idle';

  const canSend = !!input.trim() || (!isTyping && attachments.length > 0);
  const canAttach = !!window.pip?.attachments;
  const normalized = (p?: string) => p?.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
  const folderLabel = agent.homeFolder && normalized(agent.folder) === normalized(agent.homeFolder) ? 'Home' : folderName(agent.folder);
  const imagesWait = isTyping && attachments.some(a => a.kind === 'image');

  const add = (items: ChatAttachment[]) => {
    if (!items.length) return;
    setNotice('');
    setAttachments(current => {
      const merged = [...current, ...items.filter(item => !current.some(c => c.path === item.path))];
      if (merged.length > MAX_ATTACHMENTS) setNotice(`Up to ${MAX_ATTACHMENTS} attachments per message.`);
      return merged.slice(0, MAX_ATTACHMENTS);
    });
  };
  const pick = async (images: boolean) => {
    try { add(await window.pip!.attachments!.pick(images)); } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const screenshot = async () => {
    try {
      const shot = await window.pip!.captureQueryScreen!();
      add([{ path: shot.path, name: 'Screenshot.png', size: 0, kind: 'image', thumbnail: shot.thumbnail }]);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };

  /** Mid-turn, Queue/Steer take text only: images stay in the tray for the next message. */
  const send = (mode?: 'steer' | 'queue') => {
    const sending = isTyping ? attachments.filter(a => a.kind !== 'image') : attachments;
    if (sending.length) {
      onSend(mode, sending);
      setAttachments(current => current.filter(a => !sending.includes(a)));
    } else onSend(mode);
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (!files.length || !canAttach) return;
    event.preventDefault();
    void toAttachments(files).then(add);
  };
  const dragHandlers = canAttach ? {
    onDragEnter: (event: DragEvent) => { if (event.dataTransfer.types.includes('Files')) { dragDepth.current++; setDragging(true); } },
    onDragLeave: () => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); },
    onDragOver: (event: DragEvent) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); },
    onDrop: (event: DragEvent) => {
      dragDepth.current = 0; setDragging(false);
      const files = Array.from(event.dataTransfer.files);
      if (!files.length) return;
      event.preventDefault();
      void toAttachments(files).then(add);
    },
  } : {};

  const menuIcon = 'size-4 text-foreground/70';
  return (
    <div className="relative shrink-0 px-3 pb-3 pt-1.5" {...dragHandlers}>
      <AuroraGlow active={glowing} colors={colors} />

      <div className="relative z-10 flex flex-col gap-1.5">
        {isTyping && <div role="status" className="flex min-w-0 items-center gap-1.5 px-2 text-xs text-foreground/70"><LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin" /><span className="truncate" title={workingStatus}>{workingStatus}</span></div>}

        <PromptInput onSubmit={() => send(isTyping ? 'queue' : undefined)} className={BARE_GROUP}>
          <ComposerBar
            glass={look.liquidGlass}
            glassClassName={cn(robotMode && 'ring-1 ring-destructive/40', dragging && 'ring-1 ring-sky-400/60')}
            className={cn(
              // Solid bar; Ally's aurora glows around it while responding
              'relative w-full rounded-[22px] border bg-neutral-950/85 shadow-[0_4px_24px_rgba(0,0,0,0.35)] backdrop-blur-xl transition-colors duration-500 focus-within:border-white/25',
              robotMode ? 'border-destructive/40' : glowing ? 'border-white/20' : 'border-white/10',
              dragging && 'border-sky-400/60 bg-sky-500/10',
            )}
          >
            {dragging && <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[22px] text-sm font-medium text-sky-200">Drop files to attach</div>}

            {attachments.length > 0 && (
              <div className="flex gap-2.5 overflow-x-auto px-3 pb-1 pt-3" aria-label="Attachments">
                {attachments.map(item => <AttachmentChip key={item.path} item={item} onRemove={() => setAttachments(current => current.filter(a => a !== item))} />)}
              </div>
            )}

            <PromptInputTextarea
              ref={ref}
              id="main-input"
              rows={1}
              value={input}
              onChange={e => setInput(e.target.value)}
              onPaste={onPaste}
              onKeyDown={event => {
                if (isTyping && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (canSend) send(event.shiftKey ? 'steer' : 'queue');
                }
              }}
              placeholder={placeholder}
              className="max-h-48 min-h-11 w-full resize-none border-0 bg-transparent! px-4 pb-1 pt-3 text-[14px] leading-[1.5] shadow-none placeholder:text-foreground/40 focus-visible:ring-0"
            />

            <div className="flex items-center gap-1 px-2 pb-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="Add files and more" title="Add files and more"
                    className="grid size-8 shrink-0 place-items-center rounded-full text-foreground/75 transition-colors hover:bg-white/10 hover:text-foreground data-[state=open]:bg-white/10">
                    <Plus className="size-[18px]" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="min-w-60">
                  <DropdownMenuItem disabled={!canAttach} onSelect={() => void pick(false)}><Paperclip className={menuIcon} /> Add photos & files</DropdownMenuItem>
                  <DropdownMenuItem disabled={!canAttach} onSelect={() => void pick(true)}><ImagePlus className={menuIcon} /> Add images</DropdownMenuItem>
                  <DropdownMenuItem disabled={!window.pip?.captureQueryScreen} onSelect={() => void screenshot()}><Monitor className={menuIcon} /> Take a screenshot</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => window.pip?.circle.start()}><Lasso className={menuIcon} /> Circle to ask<span className="ml-auto text-[11px] text-muted-foreground">Ctrl+Shift+Space</span></DropdownMenuItem>
                  {!!contextData.clipboard && <DropdownMenuItem onSelect={onExplainClipboard}><Clipboard className={menuIcon} /> Explain clipboard</DropdownMenuItem>}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={agent.onPickFolder}><FolderOpen className={menuIcon} /> Working folder<span className="ml-auto max-w-28 truncate text-[11px] text-muted-foreground">{folderLabel}</span></DropdownMenuItem>
                  <DropdownMenuItem onSelect={agent.onCyclePermission}>
                    {agent.permission === 'readonly' ? <Eye className={menuIcon} /> : agent.permission === 'full' ? <ShieldAlert className="size-4 text-destructive" /> : <ShieldCheck className={menuIcon} />}
                    Permissions<span className={cn('ml-auto text-[11px]', agent.permission === 'full' ? 'text-destructive' : 'text-muted-foreground')}>{PERMISSION[agent.permission].text}</span>
                  </DropdownMenuItem>
                  {onRobotModeToggle && <DropdownMenuCheckboxItem checked={robotMode} onCheckedChange={() => onRobotModeToggle()}><Cpu className={menuIcon} /> Robot mode</DropdownMenuCheckboxItem>}
                </DropdownMenuContent>
              </DropdownMenu>

              {/* Selectors are locked mid-response, so Steer/Queue take their place */}
              {/* Stays as the spacer while busy so Steer/Queue, orb and Stop keep their place on the right */}
              <div className="min-w-0 flex-1 overflow-hidden">
                {!isTyping && <AgentSelectors
                  accountControls={accountControls}
                  provider={agent.provider}
                  model={agent.model}
                  folder={agent.folder}
                  homeFolder={agent.homeFolder}
                  recentFolders={agent.recentFolders}
                  permission={agent.permission}
                  onModel={agent.onModel}
                  onFolder={agent.onFolder}
                  onPickFolder={agent.onPickFolder}
                  onPermission={agent.onPermission}
                  disabled={isTyping}
                  prefix={robotMode ? <span className="px-1.5 text-xs font-medium text-destructive/90">Robot</span> : undefined}
                />}
              </div>

              {isTyping && <>
                <button type="button" disabled={!canSend} onClick={() => send('steer')} title="Shift+Enter · add to the current work" className="h-8 shrink-0 rounded-full px-3 text-xs font-medium text-foreground/80 hover:bg-white/10 disabled:opacity-40">Steer now</button>
                <button type="submit" disabled={!canSend} title="Enter · send after the current response" className="h-8 shrink-0 rounded-full px-3 text-xs font-medium text-foreground/80 hover:bg-white/10 disabled:opacity-40">Queue</button>
              </>}

              <button
                type="button"
                onClick={voice.onToggle}
                className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full transition-transform hover:scale-110 active:scale-95"
                title={voice.enabled ? 'Voice on · click to stop listening' : 'Talk to Ally'}
                aria-label={voice.enabled ? 'Stop voice' : 'Start voice'}
                aria-pressed={voice.enabled}
              >
                <AgentPresence size={26} mood={mood} sensing={sensing || voice.listening} robotStatus={robotStatus} />
              </button>

              {look.liquidGlass ? (
                <GlassIconButton
                  type={isTyping || (onResume && !canSend) ? 'button' : 'submit'}
                  onClick={isTyping ? event => { event.preventDefault(); onStop(); } : onResume && !canSend ? event => { event.preventDefault(); onResume(); } : undefined}
                  aria-label={isTyping ? 'Stop response' : onResume && !canSend ? 'Resume response' : 'Send message'}
                  title={isTyping ? stopDisabledReason ?? 'Stop response' : onResume && !canSend ? 'Resume response' : 'Send message'}
                  disabled={isTyping ? !!stopDisabledReason : !canSend && !onResume}
                >
                  {isTyping ? <Square className="size-3" fill="currentColor" /> : onResume && !canSend ? <Play className="size-3.5" /> : <ArrowUp className="size-4" strokeWidth={2.5} />}
                </GlassIconButton>
              ) : <PromptInputSubmit
                size="icon-sm"
                variant="default"
                status={isTyping ? 'streaming' : 'ready'}
                onStop={onStop}
                onClick={onResume && !isTyping && !canSend ? event => { event.preventDefault(); onResume(); } : undefined}
                aria-label={isTyping ? 'Stop response' : onResume && !canSend ? 'Resume response' : 'Send message'}
                title={isTyping ? stopDisabledReason ?? 'Stop response' : onResume && !canSend ? 'Resume response' : 'Send message'}
                disabled={isTyping ? !!stopDisabledReason : !canSend && !onResume}
                className={cn(
                  'size-8 shrink-0 rounded-full transition-colors',
                  isTyping || canSend || onResume ? 'bg-foreground text-background hover:bg-foreground/85' : 'bg-white/10 text-foreground/35',
                )}
              >
                {isTyping ? <Square className="size-3" fill="currentColor" /> : onResume && !canSend ? <Play className="size-3.5" /> : <ArrowUp className="size-4" strokeWidth={2.5} />}
              </PromptInputSubmit>}
            </div>
          </ComposerBar>
        </PromptInput>

        {(notice || imagesWait) && <p role="status" className="px-3 text-[11px] text-foreground/55">{notice || 'Images send with your next message after this response.'}</p>}
      </div>
    </div>
  );
}

/** The message bar's shell: the standard solid bar, or the opt-in Liquid Glass card (Settings › Look). */
function ComposerBar({ glass, className, glassClassName, children }: { glass: boolean; className: string; glassClassName?: string; children: ReactNode }) {
  return glass
    ? <GlassComposerBar className={glassClassName}>{children}</GlassComposerBar>
    : <div className={className}>{children}</div>;
}
