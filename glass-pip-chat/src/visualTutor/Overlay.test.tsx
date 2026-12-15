import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Overlay from './Overlay';
import Marks from './Marks';
import type { TutorBoard } from '../../electron/visualTutor/types';
const board: TutorBoard = { id: 'test-session', chatId: 'chat', displayId: 1, capturedAt: 1000, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, steps: [{ id: 'one', title: 'A visual explanation', explanation: 'These squares represent area.', marks: [{ id: 'box', kind: 'rect', color: 'mint', points: [{ x: 100, y: 200 }, { x: 300, y: 400 }], text: 'a²' }] }], sketches: [], selected: 0, following: true, sketching: false, frozen: false, revision: 1 };
beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function mount(initial = board) {
  let changed: (board: TutorBoard | null) => void = () => {};
  const api = { overlay: vi.fn().mockResolvedValue({ board: initial, screenshot: 'data:image/png;base64,test' }), action: vi.fn().mockResolvedValue(undefined), sketch: vi.fn().mockResolvedValue(undefined), interactive: vi.fn(), onChanged: vi.fn(callback => { changed = callback; return () => {}; }) };
  window.tutor = api;
  await act(async () => { render(<Overlay />); });
  return { api, changed };
}
describe('visual teaching overlay', () => {
  it('themes the accent, sketch pen and cursor from the shared palette, keeping agent mark colors', async () => {
    let accent: (value: string) => void = () => {};
    window.tutor = { overlay: vi.fn().mockResolvedValue({ board: { ...board, sketching: true, sketches: [{ id: 'sketch-1', kind: 'polyline', color: 'amber', points: [{ x: 1, y: 1 }, { x: 9, y: 9 }] }] }, screenshot: '', accent: '#F72585' }), action: vi.fn(), sketch: vi.fn(), interactive: vi.fn(), onChanged: vi.fn(() => () => {}), onAccent: vi.fn(callback => { accent = callback; return () => {}; }) };
    const { container } = await act(async () => render(<Overlay />));
    expect(document.documentElement.style.getPropertyValue('--tutor-accent')).toBe('#F72585');
    expect(container.querySelector('polyline')?.closest('g')?.getAttribute('stroke')).toBe('#F72585');
    expect(container.querySelector('rect')?.closest('g')?.getAttribute('stroke')).toBe('#70f0c0');
    expect((screen.getByLabelText('Sketch on screen') as HTMLElement).style.cursor).toContain(encodeURIComponent('#F72585'));
    act(() => accent('not-a-color'));
    expect(document.documentElement.style.getPropertyValue('--tutor-accent')).toBe('#F72585');
    act(() => accent('#FFB347'));
    expect(container.querySelector('polyline')?.closest('g')?.getAttribute('stroke')).toBe('#FFB347');
  });
  it('rejects a late older board snapshot after a newer lesson update',async()=>{
    const {changed}=await mount(board);
    const newer={...board,revision:20,steps:[{...board.steps[0],title:'Current explanation'}]};
    act(()=>changed(newer));expect(screen.getByRole('heading',{name:'Current explanation'})).toBeInTheDocument();
    act(()=>changed({...board,revision:19}));expect(screen.getByRole('heading',{name:'Current explanation'})).toBeInTheDocument();
    act(()=>changed({...board,id:'different-board',revision:0,steps:[{...board.steps[0],title:'New board'}]}));
    expect(screen.getByRole('heading',{name:'New board'})).toBeInTheDocument();
  });
  it('keeps anchored width stable when native and viewport widths differ',async()=>{
    vi.stubGlobal('innerWidth',1601);vi.stubGlobal('innerHeight',903);
    let measure:()=>void=()=>{};
    vi.stubGlobal('ResizeObserver',class {constructor(callback:()=>void){measure=callback;}observe(){}disconnect(){}});
    await mount({...board,presentation:'study',bounds:{x:0,y:0,width:1600,height:900},panelAnchor:{x:580,y:730,sequence:1},steps:[{...board.steps[0],diagram:{html:'<svg/>',height:500}}]});
    const panel=screen.getByRole('region',{name:'Visual tutor controls'});
    Object.defineProperties(panel,{offsetWidth:{get:()=>Math.round(parseFloat(panel.style.width))},offsetHeight:{value:700}});
    for(let i=0;i<25;i++){act(()=>measure());expect(parseFloat(panel.style.width)).toBeCloseTo(760,5);}
  });
  it('gives Study media a large fill area and expands/restores without changing the lesson', async () => {
    vi.stubGlobal('innerWidth', 1280); vi.stubGlobal('innerHeight', 800);
    const { api } = await mount({ ...board, presentation: 'study', steps: [{ ...board.steps[0], diagram: { html: '<svg><circle r="10"/></svg>', height: 900 } }] });
    const panel = screen.getByRole('region', { name: 'Visual tutor controls' });
    expect(panel.classList.contains('is-rich-study')).toBe(true);
    expect(screen.getByTitle('Diagram: A visual explanation')).toHaveStyle({ height: '100%' });
    fireEvent.click(screen.getByRole('button', { name: 'Expand card' }));
    expect(panel).toHaveStyle({ left: '12px', top: '12px', width: '1256px', height: '776px' });
    fireEvent.click(screen.getByRole('button', { name: 'Restore card size' }));
    expect(panel.style.width).toBe(''); expect(panel.style.height).toBe('');
    expect(api.action).not.toHaveBeenCalled();
  });
  it('resizes from borders with capture across diagrams, and retains size through live updates', async () => {
    vi.stubGlobal('PointerEvent', class extends MouseEvent { pointerId = 1; });
    vi.stubGlobal('innerWidth', 1000); vi.stubGlobal('innerHeight', 800);
    const withDiagram = { ...board, steps: [{ ...board.steps[0], diagram: { html: '<svg viewBox="0 0 100 100"/>', height: 200 } }] };
    const { api, changed } = await mount(withDiagram);
    const panel = screen.getByRole('region', { name: 'Visual tutor controls' });
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 100, right: 500, bottom: 400, width: 400, height: 300 } as DOMRect);
    expect(screen.getAllByRole('button', { name: /^Resize drawing/ })).toHaveLength(8);
    const handle = screen.getByRole('button', { name: 'Resize drawing bottom right' });
    Object.assign(handle, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: vi.fn().mockReturnValue(true) });
    fireEvent.pointerDown(handle, { button: 0, clientX: 500, clientY: 400 });
    fireEvent.pointerLeave(panel);
    expect(api.interactive).toHaveBeenLastCalledWith(true);
    fireEvent.pointerMove(handle, { clientX: 750, clientY: 600 });
    expect(panel).toHaveStyle({ left: '100px', top: '100px', width: '650px', height: '500px' });
    expect(screen.getByTitle('Diagram: A visual explanation')).toHaveStyle({ height: '100%' });
    act(() => changed({ ...withDiagram, revision: 2 }));
    expect(panel).toHaveStyle({ width: '650px', height: '500px' });
    fireEvent.pointerCancel(handle);
    expect(panel).not.toHaveClass('is-resizing');
    expect(api.interactive).toHaveBeenLastCalledWith(false);
    expect(api.action).not.toHaveBeenCalled(); expect(api.sketch).not.toHaveBeenCalled();
  });
  it('resizes with keyboard without navigating the lesson', async () => {
    const { api } = await mount();
    const panel = screen.getByRole('region', { name: 'Visual tutor controls' });
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 100, width: 400, height: 300 } as DOMRect);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Resize drawing right' }), { key: 'ArrowRight', shiftKey: true });
    expect(panel).toHaveStyle({ width: '440px', height: '300px' });
    expect(api.action).not.toHaveBeenCalled();
  });
  it('drags only the card, keeps mouse capture until release, and clamps it inside the screen', async () => {
    vi.stubGlobal('PointerEvent', class extends MouseEvent { pointerId = 1; });
    vi.stubGlobal('innerWidth', 1000); vi.stubGlobal('innerHeight', 700);
    const { api } = await mount({ ...board, frozen: true });
    const panel = screen.getByRole('region', { name: 'Visual tutor controls' });
    Object.defineProperties(panel, { offsetWidth: { value: 520 }, offsetHeight: { value: 220 } });
    vi.spyOn(panel, 'getBoundingClientRect').mockImplementation(() => {
      const left = parseFloat(panel.style.left) || 200, top = parseFloat(panel.style.top) || 400;
      return { left, top, right: left + 520, bottom: top + 220, width: 520, height: 220 } as DOMRect;
    });
    const handle = screen.getByRole('button', { name: 'Move explanation panel' });
    Object.assign(handle, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn() });
    fireEvent.pointerDown(handle, { button: 0, clientX: 300, clientY: 420 });
    fireEvent.pointerLeave(panel);
    expect(api.interactive).toHaveBeenLastCalledWith(true);
    fireEvent.pointerMove(handle, { clientX: 500, clientY: 120 });
    expect(panel).toHaveStyle({ left: '400px', top: '100px', transform: 'none' });
    fireEvent.pointerMove(handle, { clientX: 2000, clientY: 2000 });
    expect(panel).toHaveStyle({ left: '470px', top: '470px' });
    fireEvent.pointerUp(handle, { clientX: 2000, clientY: 2000 });
    expect(handle.releasePointerCapture).toHaveBeenCalledWith(1);
    expect(api.interactive).toHaveBeenLastCalledWith(false);
    expect(api.action).not.toHaveBeenCalled(); expect(api.sketch).not.toHaveBeenCalled();
    expect(document.querySelector('.tutor-drawings')).toHaveStyle({ width: '1920px', height: '1080px' });
    expect(screen.getByAltText('Screen snapshot shared with Ally')).toHaveStyle({ width: '1920px', height: '1080px' });
    vi.stubGlobal('innerWidth', 800); vi.stubGlobal('innerHeight', 600);
    fireEvent(window, new Event('resize'));
    expect(panel).toHaveStyle({ left: '270px', top: '370px' });
  });
  it('moves with keyboard arrows without navigating the lesson', async () => {
    const { api } = await mount();
    const handle = screen.getByRole('button', { name: 'Move explanation panel' });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(screen.getByRole('region', { name: 'Visual tutor controls' })).toHaveStyle({ left: '10px', top: '10px' });
    expect(api.action).not.toHaveBeenCalled();
  });
  it('renders real scene geometry with display scaling and escaped labels', () => {
    const { container } = render(<Marks marks={board.steps[0].marks} width={1920} height={1080} />);
    const rectangle = container.querySelector('rect')!;
    expect(rectangle.getAttribute('x')).toBe('192'); expect(rectangle.getAttribute('y')).toBe('216'); expect(rectangle.getAttribute('width')).toBe('384');
    expect(screen.getByText('a²')).toBeInTheDocument();
  });
  it('keeps screen interaction available and only enables toolbar mouse handling on hover', async () => {
    const { api } = await mount();
    expect(screen.getByText(/Apps remain clickable/)).toBeInTheDocument();
    expect(screen.queryByAltText('Screen snapshot shared with Ally')).not.toBeInTheDocument();
    expect(document.querySelector('.tutor-drawings')).toHaveStyle({ width: '1920px', height: '1080px' });
    const toolbar = screen.getByRole('region', { name: 'Visual tutor controls' });
    fireEvent.pointerEnter(toolbar); expect(api.interactive).toHaveBeenLastCalledWith(true);
    fireEvent.pointerLeave(toolbar); expect(api.interactive).toHaveBeenLastCalledWith(false);
  });
  it('offers explicit freeze, sketch, chat and end controls without opening audio capture', async () => {
    const { api } = await mount();
    for (const [label, action] of [['Freeze snapshot for stable drawings', 'freeze'], ['Sketch a question', 'sketch'], ['Minimise drawing', 'chat']]) {
      fireEvent.click(screen.getByRole('button', { name: label })); expect(api.action).toHaveBeenLastCalledWith('test-session', action);
    }
    expect(screen.getByRole('button', { name: 'Previous step' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next step' })).toBeDisabled();
    fireEvent.keyDown(window, { key: 'Escape' }); expect(api.action).toHaveBeenLastCalledWith('test-session', 'chat');
    expect(screen.queryByText(board.steps[0].explanation)).not.toBeInTheDocument();
  });
  it('applies optional transparent agent placement without discarding manual drag controls', async () => {
    const { changed } = await mount();
    act(() => changed({ ...board, steps: [{ ...board.steps[0], panel: { x: 50, y: 100, width: 300, transparent: true } }] }));
    const panel = screen.getByRole('region', { name: 'Visual tutor controls' });
    expect(panel).toHaveStyle({ background: 'transparent' });
    expect(panel.style.backdropFilter).toBe('none');
    expect(screen.getByRole('button', { name: 'Move explanation panel' })).toBeEnabled();
  });
  it('shows snapshot mode and reader-controlled navigation as state changes', async () => {
    const { changed, api } = await mount();
    act(() => changed({ ...board, frozen: true, following: false, steps: [...board.steps, { ...board.steps[0], id: 'two' }] }));
    expect(screen.getByAltText('Screen snapshot shared with Ally')).toBeInTheDocument();
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Latest/ })); expect(api.action).toHaveBeenCalledWith('test-session', 'latest');
  });
  it('does not inject executable label markup', () => {
    const { container } = render(<Marks marks={[{ ...board.steps[0].marks[0], kind: 'text', points: [{ x: 10, y: 10 }], text: '<script>alert(1)</script>' }]} width={800} height={600} />);
    expect(container.querySelector('script')).toBeNull(); expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument();
  });
});
