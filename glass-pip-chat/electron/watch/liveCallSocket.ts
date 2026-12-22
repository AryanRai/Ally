import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { connectGeminiLive } from '../speech/gemini.js';
import { speechSettings } from '../speech/settings.js';

export const LIVE_CALL_MODEL = 'gemini-4-live';
export function liveCallSetup(model: string, voice = 'Kore') {
  return { setup: { model, generationConfig: { responseModalities: ['AUDIO'],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
    inputAudioTranscription: {}, outputAudioTranscription: {},
    systemInstruction: { parts: [{ text: 'You are Ally, a helpful voice assistant in a live phone conversation. Speak naturally and concisely. The user can interrupt. You have no connected tools in this call. Be clear about what you can answer directly.' }] },
    contextWindowCompression: { slidingWindow: {} },
  } };
}

/** Optional brain for calls (the Chief of Staff): its own setup, tool handling and proactive updates. */
export interface LiveCallBrain {
  setup(model: string, voice?: string): unknown;
  /** Handles server events it owns (tool calls); true when consumed. */
  handle(event: any, send: (message: unknown) => void): boolean;
  /** A call is live; the brain may push messages (context updates) until the returned detach runs. */
  join(send: (message: unknown) => void, device: CallPeer['device'], quiet?: boolean): () => void;
  /** Conversation lines for the Chief's thread: streamed transcription fragments, or a whole typed line. */
  transcript?(role: 'user' | 'chief', text: string, via: 'voice' | 'text'): void;
  turnComplete?(): void;
  /** The thread id of the joined call, sent to the device in `ready` so it can show the live lines in place. */
  readonly callId?: string;
}
let brain: (() => LiveCallBrain | undefined) | undefined;
export function setLiveCallBrain(get: () => LiveCallBrain | undefined) { brain = get; }


/** One end of a call: the paired phone/watch over the bridge socket, or Ally desktop over IPC. */
export interface CallPeer {
  device: 'phone' | 'watch' | 'desktop';
  sendEvent(event: Record<string, unknown>): void;
  /** 24 kHz 16-bit mono PCM from the model. Returns false when the peer fell behind. */
  sendAudio(pcm: Buffer): boolean;
  close(): void;
  /** Typed, not spoken: no device shows it as a call */
  quiet?: boolean;
}
export interface CallHandle {
  /** 16 kHz 16-bit mono PCM from the user's microphone. */
  audio(pcm: Buffer): void;
  /** A camera or screen frame (JPEG), only while the user shares video. */
  image(jpeg: Buffer): void;
  /** A typed line (the phone's power-button overlay lets the user type to the Chief mid-call). */
  text(value: string): void;
  end(error?: string): void;
}
type Upstream = { socket: WebSocket; model: string; voice?: string };

const MAX_AUDIO_CHUNK = 24_000;
const MAX_IMAGE = 400_000;
/** Audio stalls only past this backlog: one queued screen frame (base64 JSON) must not end the call on the next mic chunk. */
const AUDIO_BACKLOG = 256_000 + Math.ceil(MAX_IMAGE * 4 / 3) + 4_096;
const MAX_TEXT = 4_000;
/** Ally keeps one live call; a new device takes it over with the same conversation (handoff). */
let current: { peer: CallPeer; end: (error?: string, event?: Record<string, unknown>) => void } | undefined;
let resumption: { handle: string; at: number } | undefined;
const RESUME_MS = 2 * 60 * 60_000;
const listeners = new Set<(state: { active: boolean; device?: CallPeer['device'] }) => void>();
/** Desktop UI and notifications follow which device holds the call. */
export function onCallState(listener: (state: { active: boolean; device?: CallPeer['device'] }) => void) { listeners.add(listener); return () => listeners.delete(listener); }
export const activeCallDevice = () => current?.peer.quiet ? undefined : current?.peer.device;
const emitState = () => { const peer = current?.peer.quiet ? undefined : current?.peer; for (const l of listeners) l({ active: !!peer, device: peer?.device }); };

const MISSING_LIVE_KEY = 'Gemini 4 Live requires a Gemini API key on the Ally PC. Set GEMINI_API_KEY for the billed AI Studio project and restart Ally.';
const LIVE_PREPAY_ERROR = 'Gemini 4 Live is blocked because the AI Studio prepaid balance is depleted. Add prepaid credits to the billing account for this Gemini API key.';

async function defaultUpstream(): Promise<Upstream> {
  const settings = speechSettings();
  if (settings.liveProvider === 'vertex') {
    const region = 'us-central1';
    const socket = await connectGeminiLive(settings, region, 'v1');
    return { socket, model: `projects/${settings.project}/locations/${region}/publishers/google/models/gemini-3.8-live`, voice: settings.geminiVoice };
  }
  const key = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  if (!key) throw new Error(MISSING_LIVE_KEY);

  const socket = new WebSocket('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    { headers: { 'x-goog-api-key': key }, handshakeTimeout: 10_000, maxPayload: 2_000_000 });
  return { socket, model: `models/${LIVE_CALL_MODEL}`, voice: settings.geminiVoice };
}

/** Runs a Gemini Live call for a peer. Credentials, model setup and tools stay on the PC. */
export function startLiveCall(peer: CallPeer, open: () => Promise<Upstream> = defaultUpstream): CallHandle {
  // Handoff: the device already in the call hears where it went, then leaves.
  current?.end(undefined, { type: 'handoff', to: peer.device });
  let upstream: WebSocket | undefined;
  let ready = false, closed = false;
  let leave: (() => void) | undefined;
  const mind = brain?.();
  const upstreamSend = (message: unknown) => { if (upstream?.readyState === WebSocket.OPEN) upstream.send(JSON.stringify(message)); };
  const end = (error?: string, event?: Record<string, unknown>) => {
    if (closed) return;
    closed = true;
    clearTimeout(setupTimer); clearTimeout(durationTimer); leave?.();
    if (event) peer.sendEvent(event);
    if (error) peer.sendEvent({ type: 'error', error });
    if (upstream) closeQuietly(upstream); peer.close();
    if (current?.peer === peer) { current = undefined; emitState(); }
  };
  current = { peer, end }; emitState();
  const setupTimer = setTimeout(() => end('Gemini did not connect. Check Google credentials, project access and quota.'), 20_000);
  const durationTimer = setTimeout(() => end('Call reached its 30-minute limit. Start a new call to continue.'), 30 * 60_000);
  const live = () => ready && !closed && upstream?.readyState === WebSocket.OPEN;

  void (async () => {
    try {
      const connection = await open();
      upstream = connection.socket;
      if (closed) { closeQuietly(upstream); return; }
      const setup = () => {
        const message = (mind ? mind.setup(connection.model, connection.voice) : liveCallSetup(connection.model, connection.voice)) as { setup: Record<string, unknown> };
        const fresh = resumption && Date.now() - resumption.at < RESUME_MS ? resumption.handle : undefined;
        message.setup = { ...message.setup, sessionResumption: fresh ? { handle: fresh } : {} };
        upstream?.send(JSON.stringify(message));
      };
      upstream.on('error', () => end('Gemini Live connection failed. Check Google credentials, model access and quota.'));
      upstream.on('close', (code, reason) => {
        const why = reason?.toString().trim().slice(0, 200);
        if (!closed) console.warn(`[calls] Gemini Live closed ${code}${why ? `: ${why}` : ''}`);
        if (why && /prepay(?:ment|id) credits.*depleted/i.test(why)) { end(LIVE_PREPAY_ERROR); return; }
        end(why && code !== 1000 ? `Gemini ended the call: ${why}` : 'Gemini ended the call. You can start another call.');
      });
      upstream.on('message', data => {
        try {
          const event = JSON.parse(data.toString());
          if (event.error) {
            end(/prepay(?:ment|id) credits.*depleted/i.test(String(event.error.message))
              ? LIVE_PREPAY_ERROR : 'Gemini rejected the call. Check model access and quota for Gemini Live.');
            return;
          }
          if (event.sessionResumptionUpdate?.resumable && event.sessionResumptionUpdate.newHandle) resumption = { handle: String(event.sessionResumptionUpdate.newHandle), at: Date.now() };
          if (event.setupComplete) {
            ready = true; clearTimeout(setupTimer); leave = mind?.join(upstreamSend, peer.device, peer.quiet);
            peer.sendEvent({ type: 'ready', sampleRate: 24000, model: connection.model.split('/').pop(), chief: !!mind, ...(mind?.callId ? { callId: mind.callId } : {}) });
          }
          if (mind?.handle(event, upstreamSend)) return;
          if (event.goAway) { end('Gemini is ending this session. Start a new call to continue.'); return; }
          const content = event.serverContent;
          if (!content) return;
          if (content.interrupted) peer.sendEvent({ type: 'interrupted' });
          if (content.inputTranscription?.text) { peer.sendEvent({ type: 'transcript', role: 'user', text: content.inputTranscription.text }); mind?.transcript?.('user', content.inputTranscription.text, 'voice'); }
          if (content.outputTranscription?.text) { peer.sendEvent({ type: 'transcript', role: 'assistant', text: content.outputTranscription.text }); mind?.transcript?.('chief', content.outputTranscription.text, 'voice'); }
          for (const part of content.modelTurn?.parts ?? []) {
            if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/pcm') && !peer.sendAudio(Buffer.from(part.inlineData.data, 'base64'))) {
              end(`${peer.device === 'desktop' ? 'Playback' : 'Phone playback'} fell behind. Please call again.`); return;
            }
          }
          if (content.turnComplete) { peer.sendEvent({ type: 'turn_complete' }); mind?.turnComplete?.(); }
        } catch { end('Invalid response from Gemini Live.'); }
      });
      if (upstream.readyState === WebSocket.OPEN) setup(); else upstream.once('open', setup);
    } catch (error) {
      end(error instanceof Error && error.message === MISSING_LIVE_KEY ? MISSING_LIVE_KEY : 'Gemini Live could not connect. Check Google credentials and project access.');
    }
  })();

  return {
    audio: pcm => {
      if (!live()) return;
      if (pcm.length > MAX_AUDIO_CHUNK) { end('Unsupported call input.'); return; }
      if (upstream!.bufferedAmount > AUDIO_BACKLOG) { end('Call connection fell behind. Please call again.'); return; }
      upstream!.send(JSON.stringify({ realtimeInput: { audio: { data: pcm.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } }));
    },
    image: jpeg => {
      if (!live() || jpeg.length > MAX_IMAGE || upstream!.bufferedAmount > 512_000) return;
      if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return; // JPEG only
      upstream!.send(JSON.stringify({ realtimeInput: { video: { data: jpeg.toString('base64'), mimeType: 'image/jpeg' } } }));
    },
    text: value => {
      const line = value.trim();
      if (!live() || !line || line.length > MAX_TEXT || upstream!.bufferedAmount > 512_000) return;
      upstream!.send(JSON.stringify({ realtimeInput: { text: line } }));
      mind?.transcript?.('user', line, 'text');
    },
    end: error => end(error),
  };
}

/** The paired phone/watch: binary frames are PCM; text frames may carry a shared video frame. */
export function attachLiveCallSocket(server: Server, authorize: (header?: string) => boolean,
  open?: () => Promise<Upstream>): () => void {
  const calls = new WebSocketServer({ noServer: true, maxPayload: 600_000 });
  // One call per device: a device that reconnects (app killed, network swap) replaces its own stale call
  // instead of filling the slots until the half-open socket times out.
  const byDevice = new Map<'phone' | 'watch', WebSocket>();
  const alive = new WeakSet<WebSocket>();
  const heartbeat = setInterval(() => calls.clients.forEach(client => {
    if (!alive.has(client)) { client.terminate(); return; }
    alive.delete(client); try { client.ping(); } catch { client.terminate(); }
  }), 20_000);
  heartbeat.unref?.();
  const onUpgrade = (request: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    const url = new URL(request.url ?? '/', 'http://ally');
    if (url.pathname !== '/v1/calls/live') return;
    if (request.headers.origin || !authorize(request.headers.authorization)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return;
    }
    const device = url.searchParams.get('device') === 'watch' ? 'watch' : 'phone';
    const stale = byDevice.get(device);
    stale?.terminate(); byDevice.delete(device);
    if ([...calls.clients].filter(client => client !== stale && client.readyState === WebSocket.OPEN).length >= 2) { socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n'); return; }
    calls.handleUpgrade(request, socket, head, client => calls.emit('connection', client, device));
  };
  server.on('upgrade', onUpgrade);
  calls.on('connection', (phone: WebSocket, device: 'phone' | 'watch') => {
    byDevice.set(device, phone); alive.add(phone);
    phone.on('pong', () => alive.add(phone));
    phone.on('close', () => { if (byDevice.get(device) === phone) byDevice.delete(device); });
    const call = startLiveCall({
      device,
      sendEvent: event => { if (phone.readyState === WebSocket.OPEN) phone.send(JSON.stringify(event)); },
      sendAudio: pcm => { if (phone.bufferedAmount > 512_000) return false; if (phone.readyState === WebSocket.OPEN) phone.send(pcm); return true; },
      close: () => phone.close(1000, 'Call ended'),
    }, open);
    phone.on('close', () => call.end());
    phone.on('error', () => call.end());
    phone.on('message', (data, binary) => {
      if (binary) { call.audio(Buffer.from(data as Buffer)); return; }
      try {
        const message = JSON.parse(data.toString());
        if (message?.type === 'image' && typeof message.data === 'string') call.image(Buffer.from(message.data, 'base64'));
        else if (message?.type === 'text' && typeof message.text === 'string') call.text(message.text);
        else if (message?.type === 'end') call.end();
        else call.end('Unsupported call input.');
      } catch { call.end('Unsupported call input.'); }
    });
  });
  return () => { clearInterval(heartbeat); server.off('upgrade', onUpgrade); calls.clients.forEach(call => call.terminate()); calls.close(); };
}

/** Closes an upstream socket in any state. Closing one that is still connecting makes `ws` emit an
 *  error ("closed before the connection was established"); with no listener that crashes the main process. */
function closeQuietly(socket: Pick<WebSocket, 'on' | 'close' | 'terminate' | 'readyState'>): void {
  socket.on('error', () => {});
  try { if (socket.readyState === WebSocket.CONNECTING) socket.terminate(); else socket.close(); } catch { /* already gone */ }
}
