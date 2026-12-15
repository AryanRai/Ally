import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const look = vi.hoisted(() => ({ liquidGlass: false }));
vi.mock('@/lib/look', () => ({ useLook: () => ({ look }) }));

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './dropdown-menu';

function Menu({ onSelect }: { onSelect: () => void }) {
  return (
    <DropdownMenu open>
      <DropdownMenuTrigger>Open</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={onSelect}>Copy chat</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

describe('dropdown menu Liquid Glass (opt-in)', () => {
  afterEach(() => { look.liquidGlass = false; });

  it('stays a plain menu by default', () => {
    render(<Menu onSelect={() => {}} />);
    expect(screen.getByRole('menu').hasAttribute('data-glass-host')).toBe(false);
  });

  it('hosts glass when the Look flag is on and items still work', () => {
    look.liquidGlass = true;
    const onSelect = vi.fn();
    render(<Menu onSelect={onSelect} />);
    const menu = screen.getByRole('menu');
    expect(menu.hasAttribute('data-glass-host')).toBe(true);
    screen.getByRole('menuitem', { name: 'Copy chat' }).click();
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
