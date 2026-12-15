import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ChatInput from './ChatInput';

const look = vi.hoisted(() => ({ liquidGlass: false }));
vi.mock('@/lib/look', () => ({ useLook: () => ({ colors: ['#00bfff', '#52e0bb'], look }) }));
vi.mock('@/components/glow/AuroraGlow', () => ({ default: () => null }));
vi.mock('@/components/glow/AgentPresence', () => ({ default: () => null }));
vi.mock('./AgentSelectors', () => ({ default: () => null }));
afterEach(cleanup);

it('expanded composer delivers distinct Queue and Steer intents without stopping the active response', async () => {
  const send = vi.fn(), stop = vi.fn();
  render(<ChatInput input="Change the next step" setInput={vi.fn()} onSend={send} isTyping onStop={stop}
    contextData={{ clipboard: '' } as any} onExplainClipboard={vi.fn()}
    voice={{ enabled: false, listening: false, onToggle: vi.fn() }}
    agent={{ label: 'Codex', provider: 'codex', model: 'test', folder: '/work', recentFolders: [], permission: 'full', onPickFolder: vi.fn(), onCyclePermission: vi.fn(), onModel: vi.fn(), onFolder: vi.fn(), onPermission: vi.fn() }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Steer now' }));
  expect(send.mock.calls).toEqual([['steer']]);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Queue' })); });
  expect(send.mock.calls).toEqual([['steer'], ['queue']]);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', shiftKey: true });
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(send.mock.calls).toEqual([['steer'], ['queue'], ['steer'], ['queue']]);
  expect(stop).not.toHaveBeenCalled();
});

it('sends picked attachments with the message and keeps images for the next turn mid-response', async () => {
  const files = [
    { path: 'C:/a.png', name: 'a.png', size: 10, kind: 'image', thumbnail: 'data:image/jpeg;base64,AA' },
    { path: 'C:/notes.txt', name: 'notes.txt', size: 2048, kind: 'file' },
  ];
  (window as any).pip = { attachments: { pick: vi.fn(async () => files), fromFile: vi.fn(), save: vi.fn() }, circle: { start: vi.fn() } };
  const send = vi.fn();
  const props = {
    setInput: vi.fn(), onSend: send, onStop: vi.fn(), contextData: { clipboard: '' } as any, onExplainClipboard: vi.fn(),
    voice: { enabled: false, listening: false, onToggle: vi.fn() },
    agent: { label: 'Claude', provider: 'claude' as const, model: 'm', folder: '/w', recentFolders: [], permission: 'edit' as const, onPickFolder: vi.fn(), onCyclePermission: vi.fn(), onModel: vi.fn(), onFolder: vi.fn(), onPermission: vi.fn() },
  };
  const { rerender } = render(<ChatInput {...props} input="" isTyping />);
  // Radix menus open on pointerdown; drive the picker through the menu item
  const plus = screen.getByRole('button', { name: 'Add files and more' });
  plus.focus();
  fireEvent.keyDown(plus, { key: 'Enter' });
  await act(async () => { fireEvent.click(await screen.findByRole('menuitem', { name: 'Add photos & files' })); });
  expect(screen.getByRole('img', { name: 'a.png' })).toBeInTheDocument();
  expect(screen.getByText('notes.txt')).toBeInTheDocument();
  expect(screen.getByText('Images send with your next message after this response.')).toBeInTheDocument();

  rerender(<ChatInput {...props} input="also this" isTyping />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Queue' })); });
  expect(send).toHaveBeenLastCalledWith('queue', [files[1]]);
  expect(screen.queryByText('notes.txt')).not.toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'a.png' })).toBeInTheDocument();

  rerender(<ChatInput {...props} input="" isTyping={false} />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send message' })); });
  expect(send).toHaveBeenLastCalledWith(undefined, [files[0]]);
  delete (window as any).pip;
});

it('opt-in Liquid Glass swaps the bar and send button but keeps send and stop working', async () => {
  look.liquidGlass = true;
  try {
    const send = vi.fn(), stop = vi.fn();
    const props = {
      setInput: vi.fn(), onSend: send, onStop: stop, contextData: { clipboard: '' } as any, onExplainClipboard: vi.fn(),
      voice: { enabled: false, listening: false, onToggle: vi.fn() },
      agent: { label: 'Claude', provider: 'claude' as const, model: 'm', folder: '/w', recentFolders: [], permission: 'edit' as const, onPickFolder: vi.fn(), onCyclePermission: vi.fn(), onModel: vi.fn(), onFolder: vi.fn(), onPermission: vi.fn() },
    };
    const { container, rerender } = render(<ChatInput {...props} input="hi" isTyping={false} />);
    expect(container.querySelectorAll('[data-glass-host]').length).toBeGreaterThanOrEqual(2);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send message' })); });
    expect(send).toHaveBeenCalledTimes(1);

    rerender(<ChatInput {...props} input="" isTyping />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop response' }));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    look.liquidGlass = false;
  }
});
