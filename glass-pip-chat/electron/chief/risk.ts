// What the Chief may settle by voice. Answering a plain question or refusing is fine; anything that
// grants access or acts (tool permissions, passwords, payments, send/pay/delete, purchases) is
// confirmed only by the user's own tap on a device, never by voice.
import type { ChatInteraction } from '../devices/interactions.js';

const REFUSALS = new Set(['decline', 'deny', 'cancel', 'reject', 'abort']);
const SUBMITS = new Set(['submit']);
const SENSITIVE = /\b(password|passcode|pin|otp|verification code|2fa|mfa|api[_ -]?key|token|secret|credential|card|cvv|payment|pay|purchase|buy|checkout|transfer|wire|bank|crypto|wallet|send|post|publish|delete|remove|erase|wipe|drop|format|uninstall|reset|force[- ]push|permission|allow|grant|approve|sudo|admin|install)\b/i;

export type VerbalVerdict = { ok: true; reason?: undefined } | { ok: false; reason: string };

export function verbalAnswerAllowed(request: ChatInteraction, action: string, values?: Record<string, string>): VerbalVerdict {
  if (!request.actions.some(a => a.value === action)) return { ok: false, reason: 'That is not one of the choices for this request.' };
  if (REFUSALS.has(action)) return { ok: true };
  const confirm = { ok: false as const, reason: 'This needs your explicit confirmation on a device. Open the request in Ally on your phone, watch or desktop and tap it there.' };
  if (request.kind !== 'question' || !SUBMITS.has(action) || request.desktopOnly || request.targetDeviceId || request.deviceAction) return confirm;
  if (request.fields.some(f => f.secret)) return confirm;
  const words = [request.title, request.detail, ...request.fields.map(f => f.label), ...Object.values(values ?? {}),
    ...request.fields.flatMap(f => f.options.filter(o => Object.values(values ?? {}).includes(o.value)).map(o => o.label))].join(' ');
  if (SENSITIVE.test(words)) return confirm;
  return { ok: true };
}
