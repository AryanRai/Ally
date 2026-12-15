import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mic, MicOff, MonitorUp, PhoneOff, Phone, Video, VideoOff, Minimize2 } from 'lucide-react';
import AgentPresence from '@/components/glow/AgentPresence';
import { cn } from '@/lib/utils';
import type { useLiveCall } from '@/hooks/useLiveCall';

type Call = ReturnType<typeof useLiveCall>;
const DEVICE: Record<string, string> = { phone: 'your phone', watch: 'your watch', desktop: 'this PC' };

export function formatDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(sec).padStart(2, '0')}`;
}

function useTicker(on: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!on) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [on]);
  return now;
}

function RoundButton({ label, onClick, active, danger, children, disabled }: { label: string; onClick: () => void; active?: boolean; danger?: boolean; disabled?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button type="button" aria-label={label} aria-pressed={active} title={label} onClick={onClick} disabled={disabled}
        className={cn('grid size-14 place-items-center rounded-full transition-colors disabled:opacity-40',
          danger ? 'bg-red-500 text-white hover:bg-red-400' : active ? 'bg-white text-black hover:bg-white/90' : 'bg-white/12 text-white hover:bg-white/20')}>
        {children}
      </button>
      <span className="text-[11px] text-white/60">{label}</span>
    </div>
  );
}

/** WhatsApp-style call screen: Ally's orb as the caller photo, captions, camera/screen share, end. */
export default function CallScreen({ call, onMinimize }: { call: Call; onMinimize?: () => void }) {
  const now = useTicker(call.status === 'live');
  const preview = useRef<HTMLVideoElement>(null);
  const captions = useRef<HTMLDivElement>(null);
  useEffect(() => { if (preview.current) preview.current.srcObject = call.stream; }, [call.stream]);
  useEffect(() => { captions.current?.scrollTo({ top: captions.current.scrollHeight }); }, [call.lines]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onMinimize?.(); };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [onMinimize]);

  const status = call.elsewhere ? `On ${DEVICE[call.elsewhere]}`
    : call.status === 'connecting' ? 'Calling…'
    : call.status === 'live' ? formatDuration(now - call.startedAt)
    : call.error ? 'Call failed' : 'Call ended';
  const live = call.status === 'live' && !call.elsewhere;
  const ended = call.status === 'ended' || call.status === 'idle';
  const mood = call.speaking ? 'busy' : live && !call.muted ? 'listening' : 'idle';

  return createPortal(
    <div role="dialog" aria-label="Call with Ally" className="dark fixed inset-0 z-[200] flex flex-col overflow-hidden bg-[#07080b] text-white">
      {/* Shared video fills the screen like a video call; otherwise Ally's orb is the caller photo */}
      {call.stream && <video ref={preview} autoPlay muted playsInline className={cn('absolute inset-0 size-full object-cover opacity-90', call.share === 'camera' && '-scale-x-100')} />}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/60 via-transparent to-black/80" />

      <header className="relative z-10 flex items-center justify-between px-4 pt-4">
        {onMinimize ? <button type="button" onClick={onMinimize} aria-label="Minimize call" title="Back to chat (Esc)" className="grid size-9 place-items-center rounded-full bg-white/10 hover:bg-white/20"><Minimize2 className="size-4" /></button> : <span />}
        <span className="text-[11px] tracking-wide text-white/50">End-to-end through your PC</span>
        <span className="size-9" />
      </header>

      <div className={cn('relative z-10 flex flex-col items-center gap-3 transition-all duration-500', call.stream ? 'mt-4' : 'mt-[12vh]')}>
        <div className={cn('grid place-items-center rounded-full', call.stream ? 'size-16' : 'size-40')}>
          <AgentPresence size={call.stream ? 64 : 160} mood={mood} sensing={!!call.share} trackGlobalCursor={false} />
        </div>
        <h1 className="font-tanker text-3xl tracking-wide">ALLY</h1>
        <p className="text-sm tabular-nums text-white/70" aria-live="polite">{status}</p>
        {call.error && <p role="alert" className="max-w-sm px-6 text-center text-xs text-red-300">{call.error}</p>}
      </div>

      <div ref={captions} className="relative z-10 mx-auto mt-6 w-full max-w-lg flex-1 space-y-2 overflow-y-auto px-6 pb-4 scrollbar-thin" aria-label="Captions">
        {call.lines.slice(-8).map((line, i) => (
          <p key={i} className={cn('text-[15px] leading-relaxed', line.role === 'user' ? 'text-right text-white/55' : 'text-white/90')}>{line.text}</p>
        ))}
      </div>

      <footer className="relative z-10 flex justify-center gap-5 px-6 pb-8 pt-2">
        {ended ? (
          <RoundButton label="Call again" onClick={call.start}><Phone className="size-6" /></RoundButton>
        ) : <>
          <RoundButton label={call.muted ? 'Unmute' : 'Mute'} active={call.muted} onClick={() => call.setMuted(!call.muted)} disabled={!live}>{call.muted ? <MicOff className="size-6" /> : <Mic className="size-6" />}</RoundButton>
          <RoundButton label={call.share === 'camera' ? 'Stop video' : 'Video'} active={call.share === 'camera'} onClick={() => void call.toggleShare('camera')} disabled={!live}>{call.share === 'camera' ? <VideoOff className="size-6" /> : <Video className="size-6" />}</RoundButton>
          <RoundButton label={call.share === 'screen' ? 'Stop sharing' : 'Share screen'} active={call.share === 'screen'} onClick={() => void call.toggleShare('screen')} disabled={!live}><MonitorUp className="size-6" /></RoundButton>
          {call.elsewhere
            ? <RoundButton label="Move here" onClick={call.start}><Phone className="size-6" /></RoundButton>
            : <RoundButton label="End" danger onClick={call.end}><PhoneOff className="size-6" /></RoundButton>}
        </>}
      </footer>
    </div>,
    document.body,
  );
}
