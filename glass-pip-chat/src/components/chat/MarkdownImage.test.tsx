import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import CompactMarkdown from './CompactMarkdown';
import { MessageResponse } from '../ai-elements/message';
// Pre-warm the lazily loaded markdown chunk so the expanded test isn't
// racing its (heavy) module load.
beforeAll(() => import('../ai-elements/streamdown-response'));
const source = 'C:/Users/buzza/AppData/Local/Temp/portfolio-refresh/portfolio-live.jpg';
describe('local Markdown previews', () => {
  it('keeps native chat usable when its partial bridge has no localImage function', async () => {
    window.pip = { agent: { readStates: vi.fn() } } as any;
    render(<><p>Conversation remains visible</p><CompactMarkdown>{`![Phone screen](${source})`}</CompactMarkdown></>);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Preview unavailable'));
    expect(screen.getByText('Conversation remains visible')).toBeVisible();
  });
  it('contains synchronous bridge failures within the image fallback', async () => {
    window.pip = { agent: { localImage: () => { throw Error('Bridge disconnected'); } } } as any;
    render(<CompactMarkdown>{`![Phone screen](${source})`}</CompactMarkdown>);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Preview unavailable'));
  });
  for (const [name, Component] of [['compact', CompactMarkdown], ['expanded', MessageResponse]] as const) {
    it(`loads a Windows image through validated IPC in ${name} chat`, async () => {
      const load = vi.fn().mockResolvedValue('data:image/jpeg;base64,aGVsbG8=');
      window.pip = { agent: { localImage: load } } as any;
      render(<Component>{`![Portfolio preview](${source})`}</Component>);
      await waitFor(() => expect(load).toHaveBeenCalledWith(source));
      expect(await screen.findByAltText('Portfolio preview')).toHaveAttribute('src', 'data:image/jpeg;base64,aGVsbG8=');
      const image = screen.getByAltText('Portfolio preview');
      expect(image).toHaveClass('max-h-40');
      fireEvent.click(screen.getByRole('button', { name: 'Expand image' }));
      expect(image).toHaveClass('max-h-[32rem]');
      fireEvent.click(screen.getByRole('button', { name: 'Shrink image' }));
      expect(image).toHaveClass('max-h-40');
    });
  }
  it('shows a useful unavailable state for missing previews', async () => {
    window.pip = { agent: { localImage: vi.fn().mockRejectedValue(Error('missing')) } } as any;
    render(<CompactMarkdown>{`![Portfolio preview](${source})`}</CompactMarkdown>);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Preview unavailable'));
  });
});
