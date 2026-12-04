import { describe, expect, it, vi } from 'vitest';
import { deliverForwardInput } from './forwardInput.js';
import type { SendResult } from './tools.js';

const setup = (args: Partial<Parameters<typeof deliverForwardInput>[0]> = {}) => {
  const steer = vi.fn(async () => true);
  const queue = vi.fn(() => ({}));
  const start = vi.fn(async (): Promise<SendResult> => ({ status: 'replied', reply: 'done' }));
  return { steer, queue, start, deliver: () => deliverForwardInput({
    intent: 'auto', external: true, forwardedTarget: false, busy: true, receiptId: 'receipt',
    steer, queue, start, ...args,
  }) };
};

describe('bridge follow-up routing', () => {
  it.each(['auto', 'queue'] as const)('starts an idle chat with %s', async intent => {
    const d = setup({ busy: false, intent });
    expect(await d.deliver()).toMatchObject({ status: 'replied' });
    expect(d.start).toHaveBeenCalledOnce();
    expect(d.queue).not.toHaveBeenCalled();
    expect(d.steer).not.toHaveBeenCalled();
  });

  it.each(['auto', 'steer'] as const)('applies one native steer for an active chat with %s', async intent => {
    const d = setup({ intent });
    expect(await d.deliver()).toMatchObject({ status: 'steered', receiptId: 'receipt' });
    expect(d.steer).toHaveBeenCalledOnce();
    expect(d.queue).not.toHaveBeenCalled();
    expect(d.start).not.toHaveBeenCalled();
  });

  it('keeps explicit queue out of the live turn', async () => {
    const d = setup({ intent: 'queue' });
    expect(await d.deliver()).toMatchObject({ status: 'queued' });
    expect(d.queue).toHaveBeenCalledOnce();
    expect(d.steer).not.toHaveBeenCalled();
    expect(d.start).not.toHaveBeenCalled();
  });

  it('queues in auto only after a known unsupported steer', async () => {
    const d = setup();
    d.steer.mockResolvedValue(false);
    expect(await d.deliver()).toMatchObject({ status: 'queued' });
    expect(d.queue).toHaveBeenCalledOnce();
    expect(d.start).not.toHaveBeenCalled();
  });

  it('never queues or starts on explicit unsupported or idle steer', async () => {
    for (const busy of [true, false]) {
      const d = setup({ busy, intent: 'steer' });
      d.steer.mockResolvedValue(false);
      expect(await d.deliver()).toMatchObject({ status: 'unsupported' });
      expect(d.queue).not.toHaveBeenCalled();
      expect(d.start).not.toHaveBeenCalled();
    }
  });

  it.each(['auto', 'steer'] as const)('never replays uncertain steering with %s', async intent => {
    const d = setup({ intent });
    d.steer.mockRejectedValue(new Error('RPC lost after dispatch'));
    expect(await d.deliver()).toMatchObject({ status: 'unconfirmed' });
    expect(d.queue).not.toHaveBeenCalled();
    expect(d.start).not.toHaveBeenCalled();
  });

  it('keeps the inbound forward guard; a desktop user can queue but not steer there', async () => {
    const inbound = setup({ external: false, forwardedTarget: true });
    const desktop = setup({ forwardedTarget: true });
    expect(await inbound.deliver()).toMatchObject({ status: 'error' });
    expect(inbound.queue).not.toHaveBeenCalled();
    expect(await desktop.deliver()).toMatchObject({ status: 'queued' });
    expect(desktop.steer).not.toHaveBeenCalled();
    expect(desktop.queue).toHaveBeenCalledOnce();
  });

  it('retains queue behavior for regular cross-chat agent forwards', async () => {
    const d = setup({ external: false });
    expect(await d.deliver()).toMatchObject({ status: 'queued' });
    expect(d.steer).not.toHaveBeenCalled();
  });
});
