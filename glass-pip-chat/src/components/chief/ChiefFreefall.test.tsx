import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ChiefFreefall, { FreefallRunning } from './ChiefFreefall';

const original = window.pip;
afterEach(() => { cleanup(); window.pip = original; });
const task = { id: 'one', mode: 'live', phase: 'running', lines: ['Opening the File menu'] };

it('starts only when asked, in the chosen mode, and stops the matching task', async () => {
  let current: any;
  const start = vi.fn(async () => current = task), stop = vi.fn();
  window.pip = { freefall: { status: async () => ({ issue: '', models: ['gemini-3.8-flash'], task: current }), start, stop } } as any;
  render(<ChiefFreefall />);
  fireEvent.change(screen.getByLabelText('Screen task'), { target: { value: ' Find the export menu ' } });
  const preview = screen.getByText('Show me the steps');
  await waitFor(() => expect(preview).toBeEnabled());
  expect(start).not.toHaveBeenCalled();
  fireEvent.click(preview);
  expect(start).toHaveBeenCalledWith({ text: 'Find the export menu', mode: 'preview', model: 'gemini-3.8-flash' });
  fireEvent.click(await screen.findByText('Stop'));
  expect(stop).toHaveBeenCalledWith('one');
});

it('shows in chats only while it works', async () => {
  let current: any = { ...task, phase: 'finished' };
  window.pip = { freefall: { status: async () => ({ issue: '', models: [], task: current }), stop: vi.fn() } } as any;
  const first = render(<FreefallRunning />);
  await waitFor(() => expect(first.container).toBeEmptyDOMElement());
  first.unmount();
  current = task;
  render(<FreefallRunning />);
  expect(await screen.findByText(/Opening the File menu/)).toBeInTheDocument();
  expect(screen.getByText('Stop')).toBeInTheDocument();
});
