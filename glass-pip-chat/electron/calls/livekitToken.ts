// LiveKit access tokens for Ally devices, issued only through the paired, authenticated bridge.
// Configure LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET on the PC; the secret never leaves it.
import { createHmac } from 'node:crypto';

export interface LiveKitConfig { url: string; apiKey: string; apiSecret: string }
export function liveKitConfig(env: NodeJS.ProcessEnv = process.env): LiveKitConfig | undefined {
  const url = env.LIVEKIT_URL?.trim(), apiKey = env.LIVEKIT_API_KEY?.trim(), apiSecret = env.LIVEKIT_API_SECRET?.trim();
  return url && apiKey && apiSecret && /^wss?:\/\//.test(url) ? { url, apiKey, apiSecret } : undefined;
}

const b64url = (data: string | Buffer) => Buffer.from(data).toString('base64url');
export const CALL_ROOM = 'ally-chief';
const DEVICES = new Set(['phone', 'watch', 'desktop']);

/** HS256 JWT with a LiveKit video grant for the one Ally call room; valid for 10 minutes. */
export function liveKitToken(config: LiveKitConfig, device: string, now = Math.floor(Date.now() / 1000)) {
  if (!DEVICES.has(device)) throw Error('Unknown device');
  const payload = {
    iss: config.apiKey, sub: `ally-${device}`, name: `Ally ${device}`, nbf: now - 10, exp: now + 600,
    video: { room: CALL_ROOM, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true },
  };
  const body = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify(payload))}`;
  return { url: config.url, room: CALL_ROOM, token: `${body}.${createHmac('sha256', config.apiSecret).update(body).digest('base64url')}`, expiresAt: payload.exp * 1000 };
}
