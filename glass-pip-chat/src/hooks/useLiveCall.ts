import { useCallback, useEffect, useRef, useState } from 'react';

export type CallStatus = 'idle' | 'connecting' | 'live' | 'ended';
export type CallDevice = 'phone' | 'watch' | 'desktop';
export interface CallLine { role: 'user' | 'assistant'; text: string }
export type ShareKind = 'camera' | 'screen' | null;

const MIC_RATE = 16_000;
const OUT_RATE = 24_000;
const FRAME_MS = 1_000;
const FRAME_MAX = 768;

/** Float32 [-1, 1] → 16-bit little-endian PCM. */
export function toPcm16(samples: Float32Array): Uint8Array {
  const out = new DataView(new ArrayBuffer(samples.length * 2));
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(out.buffer);
}
/** 16-bit little-endian PCM → Float32. */
export function fromPcm16(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(Math.floor(bytes.byteLength / 2));
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 0x8000;
  return out;
}
/** Merges streamed transcript pieces into turns, like captions. */
export function appendLine(lines: CallLine[], role: CallLine['role'], text: string): CallLine[] {
  const last = lines.at(-1);
  if (last?.role === role) return [...lines.slice(0, -1), { role, text: last.text + text }];
  return [...lines.slice(-30), { role, text: text.trimStart() }];
}

/**
 * A live call with Ally on this PC. Audio and frames go to the main process, which holds the Gemini
 * Live session (so phone and watch can take the same call over). Video is sent only while shared.
 */
export function useLiveCall() {
  const api = typeof window !== 'undefined' ? window.pip?.call : undefined;
  const [status, setStatus] = useState<CallStatus>('idle');
  const [error, setError] = useState('');
  const [lines, setLines] = useState<CallLine[]>([]);
  const [muted, setMuted] = useState(false);
  const [share, setShare] = useState<ShareKind>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [elsewhere, setElsewhere] = useState<CallDevice | undefined>();
  const [startedAt, setStartedAt] = useState(0);
  const mic = useRef<{ ctx: AudioContext; stream: MediaStream; node: ScriptProcessorNode } | null>(null);
  const out = useRef<{ ctx: AudioContext; at: number; sources: Set<AudioBufferSourceNode> } | null>(null);
  const frames = useRef<number | undefined>(undefined);
  const mutedRef = useRef(false);
  mutedRef.current = muted;

  const stopShare = useCallback(() => {
    window.clearInterval(frames.current); frames.current = undefined;
    setStream(s => { s?.getTracks().forEach(t => t.stop()); return null; });
    setShare(null);
  }, []);

  const teardown = useCallback(() => {
    mic.current?.node.disconnect(); mic.current?.stream.getTracks().forEach(t => t.stop()); void mic.current?.ctx.close(); mic.current = null;
    out.current?.sources.forEach(s => { try { s.stop(); } catch { /* already done */ } }); void out.current?.ctx.close(); out.current = null;
    stopShare(); setSpeaking(false);
  }, [stopShare]);

  const flushPlayback = () => {
    const o = out.current;
    if (!o) return;
    o.sources.forEach(s => { try { s.stop(); } catch { /* already done */ } });
    o.sources.clear(); o.at = 0; setSpeaking(false);
  };

  useEffect(() => {
    if (!api) return;
    const offEvent = api.onEvent(event => {
      if (event.type === 'ready') { setStatus('live'); setStartedAt(Date.now()); }
      else if (event.type === 'transcript') setLines(l => appendLine(l, event.role === 'user' ? 'user' : 'assistant', String(event.text ?? '')));
      else if (event.type === 'interrupted') flushPlayback();
      else if (event.type === 'error') setError(String(event.error ?? 'The call failed.'));
      else if (event.type === 'handoff') { setError(''); setElsewhere(event.to as CallDevice); }
      else if (event.type === 'ended') { teardown(); setStatus('ended'); }
    });
    const offAudio = api.onAudio(pcm => {
      const o = out.current;
      if (!o) return;
      const samples = fromPcm16(pcm);
      const buffer = o.ctx.createBuffer(1, samples.length, OUT_RATE);
      buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
      const source = o.ctx.createBufferSource();
      source.buffer = buffer; source.connect(o.ctx.destination);
      o.at = Math.max(o.at, o.ctx.currentTime + 0.03);
      source.start(o.at); o.at += buffer.duration;
      o.sources.add(source); setSpeaking(true);
      source.onended = () => { o.sources.delete(source); if (!o.sources.size) setSpeaking(false); };
    });
    const offState = api.onState(state => setElsewhere(state.active && state.device !== 'desktop' ? state.device : undefined));
    return () => { offEvent(); offAudio(); offState(); };
  }, [api, teardown]);

  useEffect(() => () => { if (mic.current) { void api?.end(); teardown(); } }, [api, teardown]);

  const start = useCallback(async () => {
    if (!api) { setError('Calls need the Ally desktop app.'); setStatus('ended'); return; }
    setError(''); setLines([]); setElsewhere(undefined); setStatus('connecting');
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
      const ctx = new AudioContext({ sampleRate: MIC_RATE });
      const node = ctx.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = e => { if (!mutedRef.current) api.audio(toPcm16(e.inputBuffer.getChannelData(0))); };
      ctx.createMediaStreamSource(media).connect(node); node.connect(ctx.destination);
      mic.current = { ctx, stream: media, node };
      out.current = { ctx: new AudioContext({ sampleRate: OUT_RATE }), at: 0, sources: new Set() };
      await api.start();
    } catch (e) {
      teardown(); setStatus('ended');
      setError(e instanceof DOMException ? 'Ally needs microphone access to call.' : (e as Error).message || 'The call failed to start.');
    }
  }, [api, teardown]);

  const end = useCallback(() => { void api?.end(); teardown(); setStatus('ended'); }, [api, teardown]);

  /** Camera or screen, sent as about one JPEG frame a second (Gemini Live video input). */
  const toggleShare = useCallback(async (kind: Exclude<ShareKind, null>) => {
    if (share === kind) { stopShare(); return; }
    stopShare();
    try {
      const media = kind === 'camera'
        ? await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } })
        : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement('video');
      video.muted = true; video.srcObject = media; await video.play();
      const canvas = document.createElement('canvas');
      media.getVideoTracks()[0]?.addEventListener('ended', stopShare);
      frames.current = window.setInterval(() => {
        if (!video.videoWidth) return;
        const scale = Math.min(1, FRAME_MAX / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => { void blob?.arrayBuffer().then(b => api?.image(new Uint8Array(b))); }, 'image/jpeg', 0.7);
      }, FRAME_MS);
      setStream(media); setShare(kind);
    } catch {
      setError(kind === 'camera' ? 'Camera unavailable.' : 'Screen share was cancelled.');
    }
  }, [api, share, stopShare]);

  return { available: !!api, status, error, lines, muted, setMuted, share, stream, toggleShare, speaking, elsewhere, startedAt, start, end };
}
