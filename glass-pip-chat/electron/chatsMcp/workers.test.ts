import { describe,expect,it,vi } from 'vitest';
import { handleRpc } from './protocol.js';
import { Workers,type WorkerDeps } from './workers.js';
import { chatTools } from './tools.js';
import { forwarding } from './registry.js';

function fixture() {
  const jobs:Parameters<WorkerDeps['start']>[]=[];
  const deps:WorkerDeps={
    start:async(...args: Parameters<WorkerDeps['start']>)=>'handle'+jobs.push(args),
    stop:vi.fn(id=>{jobs[Number(id.slice(6))-1][1]({kind:'done',stopped:true});return true;}),
    models:async provider=>({provider,models:[{id:'gpt-6.3-astra'}]}),hide:vi.fn(),permission:()=> 'edit'
  };
  const workers=new Workers(deps);
  const tools=()=>[...workers.tools(),...chatTools({
    index:{refresh:async()=>{},get:()=>({title:'Map',cwd:process.cwd()})} as any,load:async()=>({messages:[]}),open:()=>{},
    send:async(target,prompt,opts)=>({status:'still_running',reply:'',worker:await workers.launch({provider:target.provider,cwd:process.cwd(),sessionId:target.id,prompt,model:opts.model,reasoningEffort:opts.reasoningEffort},opts,opts.wait,opts.timeoutMs)})
  })];
  const call=async(name:string,args:any,caller='codex:parent')=>{
    const msg:any=await handleRpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}},tools,{caller});
    if(msg.result.isError)throw Error(msg.result.content[0].text);
    return msg.result.structuredContent;
  };
  const create=(extra={},wait=false)=>call('ally_create_chat',{folder:process.cwd(),provider:'codex',message:'hello',wait_for_reply:wait,...extra});
  return {deps,jobs,call,create,workers};
}
describe('worker MCP protocol',()=>{
  it('lists connected models and overrides an existing turn',async()=>{
    const {jobs,call}=fixture();
    const model=(await call('ally_list_models',{provider:'codex'})).models[0].id;
    const r=await call('ally_send_to_chat',{provider:'codex',chat_id:'saved',message:'hello',wait_for_reply:false,model,effort:'high'});
    expect(r).toMatchObject({chat_id:'saved',status:'running'});
    expect(jobs[0][0]).toMatchObject({model:'gpt-6.3-astra',reasoningEffort:'high',sessionId:'saved'});
    jobs[0][1]({kind:'done'});
    expect(forwarding.has('codex:saved')).toBe(false);
  });
  it('fans out to four providers, handles aliases, any/all, cancellation, and rejects cross-caller access',async()=>{
    const {jobs,deps,call,create,workers}=fixture();
    const runs=await Promise.all(['codex','claude','antigravity','grok'].map(provider=>create({provider,parent_chat_id:'codex:parent'})));
    const run_ids=runs.map(r=>r.run_id);
    expect(new Set(run_ids).size).toBe(4);
    expect(runs.every(r=>r.status==='running')).toBe(true);
    jobs.forEach(([,emit],i)=>emit({kind:'session',sessionId:'s'+i}));
    expect(deps.hide).toHaveBeenCalledTimes(4);
    expect(workers.resolve(runs[0].chat_id,{caller:'codex:parent'},'codex')).toBe('s0');
    const any=call('ally_wait_chats',{run_ids,mode:'any',timeout_seconds:2});
    jobs[1][1]({kind:'text',text:'reply'});jobs[1][1]({kind:'done'});
    expect((await any).runs[1]).toMatchObject({state:'idle',reply:'reply'});
    expect((await call('ally_wait_chats',{run_ids,mode:'all',timeout_seconds:0})).timed_out).toBe(true);
    await expect(call('ally_cancel_chat',{chat_id:'s0',run_id:run_ids[1]})).rejects.toThrow();
    await expect(call('ally_cancel_chat',{chat_id:'s0'},'claude:other')).rejects.toThrow();
    await call('ally_cancel_chat',{chat_id:runs[0].chat_id,run_id:run_ids[0]});
    expect(deps.stop).toHaveBeenCalledWith('handle1');
    expect((await call('ally_chat_status',{run_id:run_ids[0]})).state).toBe('error');
    jobs[2][1]({kind:'done'});jobs[3][1]({kind:'done'});
    expect((await call('ally_wait_chats',{run_ids,mode:'all'})).timed_out).toBe(false);
  });
  it.each(['needs_user','needs_approval'] as const)('wakes at %s and continues only after resolution',async state=>{
    const {jobs,call,create,deps}=fixture();
    const waiting=create({ephemeral:true},true);
    await Promise.resolve();
    jobs[0][1]({kind:'session',sessionId:'early'});
    const resume=jobs[0][2]({state,prompt:'Confirm?'});
    const r=await waiting;
    expect(r).toMatchObject({state,prompt:'Confirm?'});
    expect(deps.hide).toHaveBeenCalledWith('codex:early',undefined);
    resume();
    expect((await call('ally_chat_status',{chat_id:'early'})).state).toBe('running');
    jobs[0][1]({kind:'done'});
  });
  it('rejects bad overrides and startup failures are observable',async()=>{
    const {create,deps}=fixture();
    await expect(create({model:'--flag'})).rejects.toThrow();
    await expect(create({folder:'relative'})).rejects.toThrow();
    await expect(create({provider:'antigravity',effort:'high'})).rejects.toThrow();
    deps.start=async()=>{throw Error('offline')};
    expect(await create({},true)).toMatchObject({state:'error',error:'Error: offline'});
  });
});
