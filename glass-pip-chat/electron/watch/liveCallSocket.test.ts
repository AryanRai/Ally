import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../speech/settings.js', () => ({ speechSettings: () => ({}) }));
import { activeCallDevice, onCallState, startLiveCall, type CallPeer } from './liveCallSocket';

class FakeUpstream extends EventEmitter {
  readyState = 1; sent: any[] = [];
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; }
}
function peer(device: CallPeer['device']) {
  const events: any[] = []; const audio: Buffer[] = [];
  return { events, audio, closed: false, device, sendEvent(e: any) { events.push(e); }, sendAudio(b: Buffer) { audio.push(b); return true; }, close() { (this as any).closed = true; } };
}
const flush = () => new Promise(r => setTimeout(r, 0));

describe('live calls', () => {
  it('reports a missing Gemini API key without falling back to Vertex', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GOOGLE_API_KEY', '');
    try {
      const phone = peer('phone');
      startLiveCall(phone);
      await flush();
      expect(phone.events).toContainEqual({ type: 'error', error: expect.stringContaining('Gemini 4 Live requires a Gemini API key') });
      expect(phone.closed).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('explains the AI Studio billing error when the Gemini wallet is depleted', async () => {
    const upstream = new FakeUpstream();
    const phone = peer('phone');
    startLiveCall(phone, async () => ({ socket: upstream as any, model: 'models/gemini-4-live' }));
    await flush();
    upstream.emit('close', 1011, Buffer.from('Your prepayment credits are depleted.'));
    expect(phone.events).toContainEqual({ type: 'error', error: expect.stringContaining('AI Studio prepaid balance is depleted') });
    expect(phone.closed).toBe(true);
  });


  it('sets up Gemini Live, relays transcripts and audio, and sends valid JPEG frames only', async () => {
    const up = new FakeUpstream(); const p = peer('phone');
    const call = startLiveCall(p as any, async () => ({ socket: up as any, model: 'models/gemini-4-live', voice: 'Kore' }));
    await flush();
    expect(up.sent[0].setup.model).toBe('models/gemini-4-live');
    expect(up.sent[0].setup.sessionResumption).toBeDefined();
    up.emit('message', Buffer.from(JSON.stringify({ setupComplete: {} })));
    expect(p.events[0]).toMatchObject({ type: 'ready', sampleRate: 24000 });
    up.emit('message', Buffer.from(JSON.stringify({ serverContent: { outputTranscription: { text: 'On it.' }, modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: Buffer.from([1, 2]).toString('base64') } }] } } })));
    expect(p.events).toContainEqual({ type: 'transcript', role: 'assistant', text: 'On it.' });
    expect(p.audio.length).toBe(1);
    call.audio(Buffer.alloc(320));
    expect(up.sent.at(-1).realtimeInput.audio.mimeType).toMatch(/pcm;rate=16000/);
    const before = up.sent.length;
    call.image(Buffer.from('not a jpeg'));
    expect(up.sent.length).toBe(before);
    call.image(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]));
    expect(up.sent.at(-1).realtimeInput.video.mimeType).toBe('image/jpeg');
    call.text('  remind me at five  ');
    expect(up.sent.at(-1)).toEqual({ realtimeInput: { text: 'remind me at five' } });
    const typed = up.sent.length;
    call.text('   '); call.text('x'.repeat(4001));
    expect(up.sent.length).toBe(typed);
    call.end();
    expect(activeCallDevice()).toBeUndefined();
  });

  it('keeps the call when a shared screen frame is still queued as the mic starts', async () => {
    const up = new FakeUpstream(); const p = peer('phone');
    const call = startLiveCall(p as any, async () => ({ socket: up as any, model: 'm', voice: 'Kore' }));
    await flush();
    up.emit('message', Buffer.from(JSON.stringify({ setupComplete: {} })));
    (up as any).bufferedAmount = 540_000; // a ~400 KB JPEG frame, base64 in JSON
    call.audio(Buffer.alloc(320));
    expect(p.closed).toBe(false);
    expect(up.sent.at(-1).realtimeInput.audio).toBeDefined();
    (up as any).bufferedAmount = 2_000_000; // a real stall still ends it
    call.audio(Buffer.alloc(320));
    expect(p.events.at(-1)).toEqual({ type: 'error', error: 'Call connection fell behind. Please call again.' });
  });

  it('hands one call between devices: the old device hears where it went', async () => {
    const states: any[] = []; const stop = onCallState(s => states.push(s));
    const open = async () => ({ socket: new FakeUpstream() as any, model: 'm', voice: 'Kore' });
    const desk = peer('desktop'); startLiveCall(desk as any, open);
    expect(activeCallDevice()).toBe('desktop');
    const phone = peer('phone'); const call = startLiveCall(phone as any, open);
    expect(desk.events).toContainEqual({ type: 'handoff', to: 'phone' });
    expect(desk.closed).toBe(true);
    expect(activeCallDevice()).toBe('phone');
    call.end();
    expect(states.at(-1)).toEqual({ active: false, device: undefined });
    stop();
  });
});

describe('call socket', () => {
  it('ends a call whose Gemini socket is still connecting without an unhandled error', async () => {
    const { WebSocket, WebSocketServer } = await import('ws');
    const hang = new WebSocketServer({ port: 0, verifyClient: (_i, done) => { setTimeout(() => done(true), 2000); } });
    await new Promise(r => hang.on('listening', r));
    const up = new WebSocket(`ws://127.0.0.1:${(hang.address() as any).port}`);
    const call = startLiveCall(peer('phone') as any, async () => ({ socket: up as any, model: 'm', voice: 'v' }));
    await flush();
    expect(() => call.end()).not.toThrow();
    await new Promise(r => setTimeout(r, 50));
    hang.close();
  });

  it('lets a device that reconnects replace its own stale call instead of being refused', async () => {
    const { createServer } = await import('node:http');
    const { WebSocket } = await import('ws');
    const { attachLiveCallSocket } = await import('./liveCallSocket');
    const server = createServer(); await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const opened: string[] = [];
    const stop = attachLiveCallSocket(server, h => h === 'Bearer t', async () => { opened.push('up'); return new Promise(() => {}); });
    // The speech socket shares the server; it must leave call upgrades (with their ?device query) alone.
    const { attachSpeechSocket } = await import('./speechSocket');
    attachSpeechSocket(server, h => h === 'Bearer t');
    const port = (server.address() as any).port;
    const dial = (device: string, auth = 'Bearer t') => new Promise<{ ws: InstanceType<typeof WebSocket>; status?: number }>(resolve => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/calls/live?device=${device}`, { headers: { Authorization: auth } });
      ws.on('open', () => resolve({ ws })); ws.on('unexpected-response', (_q, r) => resolve({ ws, status: r.statusCode })); ws.on('error', () => {});
    });
    expect((await dial('phone', 'Bearer nope')).status).toBe(401);
    const first = await dial('phone');
    const firstClosed = new Promise(r => first.ws.on('close', r));
    await dial('watch');
    const second = await dial('phone');
    expect(second.status).toBeUndefined();
    await firstClosed;
    // The upgraded call socket stays clean: no stray HTTP bytes corrupt the frames.
    const frameError = await new Promise(resolve => { second.ws.on('error', resolve); setTimeout(() => resolve(undefined), 150); });
    expect(frameError).toBeUndefined();
    expect(second.ws.readyState).toBe(WebSocket.OPEN);
    [second.ws].forEach(ws => ws.close());
    stop(); server.close();
  });
});
