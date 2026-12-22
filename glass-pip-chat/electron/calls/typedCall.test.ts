import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CallPeer } from '../watch/liveCallSocket';
import { TypedCall } from './typedCall';

let peer: CallPeer;
const text = vi.fn(), emit = vi.fn();
const start = vi.fn((next: CallPeer) => { peer = next; return { text, audio: vi.fn(), image: vi.fn(), end: () => next.close() }; });
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => vi.useRealTimers());

it('opens one silent session, holds lines until it is ready, and closes when idle', () => {
  const typed = new TypedCall(start, emit);
  typed.send(' What is running? '); typed.send('And the robot?');
  expect(start).toHaveBeenCalledTimes(1);
  expect(peer.quiet).toBe(true);
  expect(text).not.toHaveBeenCalled();
  peer.sendEvent({ type: 'ready' });
  expect(text.mock.calls).toEqual([['What is running?'], ['And the robot?']]);
  vi.advanceTimersByTime(50_000);
  peer.sendEvent({ type: 'transcript', role: 'assistant', text: 'Two chats.' });
  vi.advanceTimersByTime(50_000);
  expect(emit).not.toHaveBeenCalledWith({ type: 'ended' });
  vi.advanceTimersByTime(11_000);
  expect(emit).toHaveBeenLastCalledWith({ type: 'ended' });
  typed.send('Hello again');
  expect(start).toHaveBeenCalledTimes(2);
});
it('gives back what could not be sent', () => {
  const typed = new TypedCall(start, emit);
  typed.send('Hello');
  peer.sendEvent({ type: 'error', error: 'No credit' });
  peer.close();
  expect(emit).toHaveBeenLastCalledWith({ type: 'ended', unsent: 'Hello' });
  expect(() => typed.send(' ')).toThrow('Type a message');
});
