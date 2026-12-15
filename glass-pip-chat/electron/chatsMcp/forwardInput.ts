import type { FollowupIntent } from '../agent/followups.js';
import type { SendResult } from './tools.js';

interface ForwardInput {
  intent: FollowupIntent;
  external: boolean;
  /** The target is currently handling an inbound forward and must not get a second forward. */
  forwardedTarget: boolean;
  busy: boolean;
  receiptId: string;
  steer: () => Promise<boolean>;
  queue: () => { mayNeedManualSend?: boolean } | void;
  start: () => Promise<SendResult>;
}

const unsupported = (): SendResult => ({
  status: 'unsupported', reply: '',
  error: 'This chat has no supported active turn to steer. Choose Queue to send after the response, or Auto to send to an idle chat.',
});

/** An uncertain steer must not become a second delivery via queue or restart. */
export async function deliverForwardInput(input: ForwardInput): Promise<SendResult> {
  const { intent, external, forwardedTarget, busy, receiptId, steer, queue, start } = input;
  if (forwardedTarget && !external) {
    return { status: 'error', reply: '', error: 'that chat is still answering a forwarded message' };
  }
  if (!busy && !forwardedTarget) return intent === 'steer' ? unsupported() : start();
  if (external && !forwardedTarget && intent !== 'queue') {
    try {
      if (await steer()) return { status: 'steered', reply: '', receiptId };
    } catch {
      return { status: 'unconfirmed', reply: '', error: 'The active turn did not confirm steering. Nothing was queued or retried.' };
    }
  }
  if (intent === 'steer') return unsupported();
  const queued = queue();
  return { status: 'queued', reply: '', receiptId, ...(queued && queued.mayNeedManualSend ? { queueMayNeedManualSend: true } : {}) };
}
