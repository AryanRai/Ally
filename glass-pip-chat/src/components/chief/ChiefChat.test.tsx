import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChiefChat from './ChiefChat';

const original = window.pip;
let thread: any[], typed: (event: any) => void, text: ReturnType<typeof vi.fn>;
const talk = { on: false, listening: false, toggle: vi.fn() };
beforeEach(() => {
  thread = [{ id: '1', at: 1, kind: 'message', role: 'chief', text: 'Morning.', via: 'text', callId: 'a' }, { id: '2', at: 2, kind: 'task', chatId: 'codex:abc', title: 'Fix the build', state: 'done' }];
  text = vi.fn(async () => {});
  window.pip = { chief: { thread: async () => thread }, call: { text, onTyped: (cb: any) => { typed = cb; return () => {}; } } } as any;
});
afterEach(() => { cleanup(); window.pip = original; });
const box = () => screen.getByLabelText('Message Ally, Chief of Staff');
const write = async (value: string) => { fireEvent.change(box(), { target: { value } }); await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }); }); };

it('sends a message, shows the answer as it comes, and keeps each line once', async () => {
  const open = vi.fn();
  render(<ChiefChat talk={talk} onOpenChat={open} />);
  fireEvent.click(await screen.findByText('Fix the build'));
  expect(open).toHaveBeenCalledWith('codex:abc');
  await write('What is the robot doing?');
  expect(text).toHaveBeenCalledWith('What is the robot doing?');
  expect(box()).toHaveValue('');
  expect(screen.getByText('Ally is thinking…')).toBeInTheDocument();
  await act(async () => { typed({ type: 'transcript', role: 'assistant', text: 'It is ' }); typed({ type: 'transcript', role: 'assistant', text: 'walking.' }); });
  expect(screen.getByText('It is walking.')).toBeInTheDocument();
  thread = [...thread, { id: '3', at: Date.now(), kind: 'message', role: 'user', text: 'What is the robot doing?', via: 'text', callId: 'b' }, { id: '4', at: Date.now(), kind: 'message', role: 'chief', text: 'It is walking.', via: 'text', callId: 'b' }];
  await act(async () => { typed({ type: 'turn_complete' }); });
  expect(screen.getAllByText('What is the robot doing?')).toHaveLength(1);
  expect(screen.getAllByText('It is walking.')).toHaveLength(1);
});
it('gives the message back when it could not be sent', async () => {
  text.mockRejectedValueOnce(Error("Error invoking remote method 'call:text': Error: You are on a call with Ally on your phone."));
  render(<ChiefChat talk={talk} onOpenChat={vi.fn()} />);
  await write('Hello');
  expect(screen.getByRole('alert')).toHaveTextContent(/^You are on a call/);
  expect(box()).toHaveValue('Hello');
  await write('Hello');
  await act(async () => { typed({ type: 'error', error: 'No credit' }); typed({ type: 'ended', unsent: 'Hello' }); });
  expect(screen.getByRole('alert')).toHaveTextContent('No credit');
  expect(box()).toHaveValue('Hello');
  expect(screen.queryByText('Ally is thinking…')).toBeNull();
});
it('says why it is off instead of taking a message', async () => {
  render(<ChiefChat off="Turned off in Settings" talk={talk} onOpenChat={vi.fn()} />);
  await write('Hello');
  expect(text).not.toHaveBeenCalled();
  expect(screen.getByText('Turned off in Settings')).toBeInTheDocument();
});
