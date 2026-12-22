import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import FreefallBar from './FreefallBar';

const original=window.pip;
afterEach(()=>{cleanup();window.pip=original;});
it('uses the dictated draft only when launched and stops the matching task',async()=>{
  const status=vi.fn(async()=>({issue:'',models:['gemini-3.8-flash']}));
  const start=vi.fn(async()=>({id:'one',mode:'preview',phase:'running',lines:[]}));
  const stop=vi.fn();
  window.pip={freefall:{status,start,stop}} as any;
  render(<FreefallBar draft="Find the export menu"/>);
  fireEvent.click(screen.getByText('Freefall'));
  const preview=await screen.findByText('Preview steps');
  await waitFor(()=>expect(preview).toBeEnabled());
  expect(start).not.toHaveBeenCalled();
  fireEvent.click(preview);
  expect(start).toHaveBeenCalledWith({text:'Find the export menu',mode:'preview',model:'gemini-3.8-flash'});
  fireEvent.click(await screen.findByText('Stop'));
  expect(stop).toHaveBeenCalledWith('one');
});
