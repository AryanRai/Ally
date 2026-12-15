import { describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { liveKitConfig, liveKitToken } from './livekitToken';

describe('LiveKit tokens', () => {
  it('needs all three settings and a ws(s) URL', () => {
    expect(liveKitConfig({})).toBeUndefined();
    expect(liveKitConfig({ LIVEKIT_URL: 'https://x', LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' })).toBeUndefined();
    expect(liveKitConfig({ LIVEKIT_URL: 'wss://x.livekit.cloud', LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' })).toEqual({ url: 'wss://x.livekit.cloud', apiKey: 'k', apiSecret: 's' });
  });
  it('signs a short-lived grant for the Ally room only', () => {
    const t = liveKitToken({ url: 'wss://x', apiKey: 'key', apiSecret: 'secret' }, 'phone', 1000);
    const [h, p, sig] = t.token.split('.');
    expect(sig).toBe(createHmac('sha256', 'secret').update(`${h}.${p}`).digest('base64url'));
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(payload).toMatchObject({ iss: 'key', sub: 'ally-phone', exp: 1600, video: { room: 'ally-chief', roomJoin: true } });
    expect(t.token).not.toContain('secret');
    expect(() => liveKitToken({ url: 'wss://x', apiKey: 'k', apiSecret: 's' }, 'laptop')).toThrow();
  });
});
