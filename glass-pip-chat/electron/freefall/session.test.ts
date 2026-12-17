import {afterEach,describe,expect,it,vi} from 'vitest';
import {parseTask,Session} from './session';

function fixture(mode='preview',approved=true){
  const send=vi.fn(),terminate=vi.fn(),confirm=vi.fn(async()=>approved);
  let receive!:(e:unknown)=>void, close!:()=>void;
  const spawn=vi.fn((event:typeof receive,done:typeof close)=>{
    receive=event;close=done;return {send,terminate};
  });
  const session=new Session(parseTask({text:'test',mode}),{spawn,confirm},'desktop');
  return {session,send,terminate,confirm,spawn,event:(e:unknown)=>receive(e),closed:()=>close()};
}
afterEach(()=>vi.useRealTimers());
describe('Freefall consent and lifecycle',()=>{
  it('validates input and never upgrades the default preview',()=>{
    expect(parseTask({text:'  test '})).toEqual({text:'test',mode:'preview',model:'gemini-3.8-flash'});
    for(const a of [{text:''},{text:'x',mode:'drive'},{text:'x',model:'other'},{text:'x'.repeat(4001)}])expect(()=>parseTask(a)).toThrow();
  });
  it('does not launch capture before a decision or after denial',async()=>{
    const f=fixture('live',false);
    const pending=f.session.start();
    expect(f.spawn).not.toHaveBeenCalled();
    await pending;
    expect(f.spawn).not.toHaveBeenCalled();
    expect(f.session.state.phase).toBe('stopped');
  });
  it('rejects action prompts in preview and reports the dry run',async()=>{
    const f=fixture();
    await f.session.start();
    f.event({kind:'confirm',id:'1'});
    expect(f.send).toHaveBeenLastCalledWith({id:'1',allow:false});
    f.event({kind:'progress',text:'cmd 1'});
    f.event({kind:'result',status:'unverified',summary:'Preview'});
    f.closed();
    expect(f.session.state.lines).toEqual(['cmd 1']);
    expect(f.session.state.summary).toContain('unverified');
    expect(f.session.active).toBe(false);
  });
  it('honors a second live decision and refuses to grant it implicitly',async()=>{
    const f=fixture('live');await f.session.start();
    f.confirm.mockResolvedValueOnce(false);
    f.event({kind:'confirm',id:'sensitive',text:'Send',reason:'check'});
    await vi.waitFor(()=>expect(f.send).toHaveBeenCalledWith({id:'sensitive',allow:false}));
    expect(f.confirm).toHaveBeenCalledTimes(2);
    f.closed();
    expect(f.session.state.phase).toBe('error');
  });
  it('a late decision cannot start a stopped job',async()=>{
    const f=fixture('live');
    const waiting=f.session.start();f.session.stop();await waiting;
    expect(f.spawn).not.toHaveBeenCalled();
  });
  it('asks for graceful release first and bounds a stuck child',async()=>{
    vi.useFakeTimers();
    const f=fixture('live');await f.session.start();
    vi.advanceTimersByTime(120000);
    expect(f.send).toHaveBeenLastCalledWith({stop:true});
    expect(f.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(f.terminate).toHaveBeenCalledOnce();
    f.closed();
    expect(f.session.state.phase).toBe('stopped');
  });
});
