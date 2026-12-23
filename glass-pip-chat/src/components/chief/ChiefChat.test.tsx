import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChiefChat from './ChiefChat';
import { ChiefPillInput, ChiefPillView } from './ChiefPill';
import { ChiefProvider } from './ChiefProvider';

const original = window.pip;
let state: any, thread: any[], typed: (event: any) => void, text: ReturnType<typeof vi.fn>;
const talk = { on: false, listening: false, toggle: vi.fn() };
beforeEach(() => {
  thread = [{ id: '1', at: 1, kind: 'message', role: 'chief', text: 'Morning.', via: 'text', callId: 'a' }, { id: '2', at: 2, kind: 'task', chatId: 'codex:abc', title: 'Fix the build', state: 'done' }];
  text = vi.fn(async () => {});
  state = { settings: { enabled: true }, configured: true, running: [{}, {}], waiting: [{}] };
  window.pip = { chief: { thread: async () => thread, state: async () => state }, call: { text, onTyped: (cb: any) => { typed = cb; return () => {}; } } } as any;
});
afterEach(() => { cleanup(); window.pip = original; });
const box = () => screen.getByLabelText('Message Ally, Chief of Staff');
const Chat = ({ open = vi.fn() }: { open?: (id: string) => void }) => <ChiefProvider active talking={false}><ChiefChat talk={talk} onOpenChat={open} /></ChiefProvider>;
const write = async (value: string) => { fireEvent.change(box(), { target: { value } }); await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }); }); };

it('sends a message, shows the answer as it comes, and keeps each line once', async () => {
  const open = vi.fn();
  render(<Chat open={open} />);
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
  render(<Chat />);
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
  state.settings.enabled = false;
  render(<Chat />);
  const why = await screen.findByText(/switched off as Chief of Staff/);
  await write('Hello');
  expect(text).not.toHaveBeenCalled();
  expect(why).toBeInTheDocument();
});
it('keeps the draft and the answer when the page shrinks to the pill and back', async () => {
  const expand = vi.fn(), back = vi.fn();
  const Window = ({ pill }: { pill: boolean }) => <ChiefProvider active talking={false}>{pill
    ? <><ChiefPillInput /><ChiefPillView talk={talk} onCall={vi.fn()} onExpand={expand} onBack={back} /></> : <ChiefChat talk={talk} onOpenChat={vi.fn()} />}</ChiefProvider>;
  const view = render(<Window pill={false} />);
  await screen.findByText('Morning.');
  fireEvent.change(box(), { target: { value: 'What is running?' } });
  view.rerender(<Window pill />);
  expect(box()).toHaveValue('What is running?');
  expect(screen.getByText('Morning.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /2 running · 1 waiting on you/ })).toBeInTheDocument();
  await act(async () => { fireEvent.submit(box().closest('form')!); });
  expect(text).toHaveBeenCalledWith('What is running?');
  expect(screen.queryByText('Morning.')).toBeNull(); // not the answer to this question
  expect(screen.getByText('Ally is thinking…')).toBeInTheDocument();
  await act(async () => { typed({ type: 'transcript', role: 'assistant', text: 'Two agents.' }); });
  expect(screen.getByText('Two agents.')).toBeInTheDocument();
  view.rerender(<Window pill={false} />);
  expect(screen.getByText('Two agents.')).toBeInTheDocument();
  view.rerender(<Window pill />);
  fireEvent.click(screen.getByLabelText('Back to your chat'));
  fireEvent.click(screen.getByRole('button', { name: /2 running/ }));
  expect(back).toHaveBeenCalledOnce(); expect(expand).toHaveBeenCalledOnce();
});
