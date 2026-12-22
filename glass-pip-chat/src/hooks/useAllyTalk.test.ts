import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAllyTalk } from './useAllyTalk';

const original = window.pip;
const call = { status: 'idle', muted: false, error: '', start: vi.fn(), end: vi.fn() };
const chatVoice = { on: false, listening: false, set: vi.fn() };
let canTalk = true;
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); canTalk = true; window.pip = { chief: { canTalk: async () => canTalk } } as any; });
afterEach(() => { window.pip = original; });
const talk = (over: { call?: object; chatVoice?: object } = {}) => renderHook(props => useAllyTalk(props), { initialProps: { call: { ...call, ...over.call }, chatVoice: { ...chatVoice, ...over.chatVoice } } });

it('talks to Ally once, however often it is pressed while starting', async () => {
  const { result } = talk();
  await act(async () => { await Promise.all([result.current.toggle(), result.current.toggle()]); });
  expect(call.start).toHaveBeenCalledTimes(1);
  expect(chatVoice.set).not.toHaveBeenCalled();
});
it('stops whichever voice is on', async () => {
  const press = async (hook: ReturnType<typeof talk>) => act(async () => { await hook.result.current.toggle(); });
  await press(talk({ call: { status: 'live' } }));
  expect(call.end).toHaveBeenCalledTimes(1);
  await press(talk({ chatVoice: { on: true } }));
  expect(chatVoice.set).toHaveBeenCalledWith(false);
  expect(call.start).not.toHaveBeenCalled();
});
it('dictates into the chat when calls are not set up or the user chose that', async () => {
  canTalk = false;
  const without = talk();
  await act(async () => { await without.result.current.toggle(); });
  canTalk = true;
  const { result } = talk();
  act(() => result.current.setToChat(true));
  await act(async () => { await result.current.toggle(); });
  expect(chatVoice.set.mock.calls).toEqual([[true], [true]]);
  expect(call.start).not.toHaveBeenCalled();
  expect(talk().result.current.toChat).toBe(true);
});
it('shows why a call failed until it is dismissed, and again if it happens again', () => {
  const { result, rerender } = talk({ call: { status: 'ended', error: 'No credit' } });
  expect(result.current.problem).toBe('No credit');
  act(() => result.current.dismiss());
  expect(result.current.problem).toBe('');
  rerender({ call: { ...call, status: 'connecting' }, chatVoice });
  rerender({ call: { ...call, status: 'ended', error: 'No credit' }, chatVoice });
  expect(result.current.problem).toBe('No credit');
});
