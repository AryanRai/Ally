import { randomUUID } from 'node:crypto';

export const models = ['gemini-3.8-flash','gemini-3.5-flash','gemini-3.1-flash-lite'] as const;
export type Task = {text:string; mode:'preview'|'live'; model:string};
export type State = {id:string; mode:Task['mode']; model:string; phase:'approving'|'running'|'stopping'|'finished'|'error'|'stopped'; lines:string[]; summary?:string};
export function parseTask(input:unknown):Task {
  const a=input as Partial<Task>;
  if (typeof a?.text!=='string' || !a.text.trim() || a.text.length>4000 || a.text.includes('\0')) throw Error('Type or dictate a task of up to 4,000 characters.');
  const {mode='preview',model=models[0]}=a;
  if (mode!=='preview' && mode!=='live') throw Error('Invalid Freefall mode');
  if (!models.some(name=>name===model)) throw Error('Invalid Freefall model');
  return {text:a.text.trim(),mode,model};
}

export interface Client {
  send(data:Record<string,unknown>):void;
  terminate():void;
}
interface Hooks {
  confirm(title:string,detail:string,button:string):Promise<boolean>;
  spawn(receive:(event:any)=>void,closed:()=>void):Client;
}
export class Session {
  state: State;
  private child?:Client;
  private timer?:ReturnType<typeof setTimeout>;
  private result=false;
  private pending=false;
  constructor(private task:Task,private hooks:Hooks,readonly owner:string) {
    this.state={id:randomUUID(),phase:'approving',mode:task.mode,model:task.model,lines:[]};
  }
  get active(){return ['approving','running','stopping'].includes(this.state.phase);}
  async start(){
    const {mode,text,model}=this.task;
    const live=mode==='live';
    try {
      const approved=await this.hooks.confirm(live?'Let Freefall control this PC?':'Share your display for a Freefall preview?',
        [text,'The display under the pointer will be shared with Google ('+model+') for up to two minutes.',
         live?'Freefall can click and type. Close sensitive windows. Press Esc twice to stop.':'No mouse or keyboard input will be sent.',
         'Freefall saves a local task history.'].join('\n\n'),live?'Allow live control':'Share for preview');
      if (!this.active) return;
      if (!approved) {this.state.phase='stopped';this.state.summary='Request declined.';return;}
      this.state.phase='running';
      this.child=this.hooks.spawn(e=>this.receive(e),()=>this.closed());
      this.timer=setTimeout(()=>this.stop(),120000);
      this.child.send(this.task);
    } catch {this.state.phase='error';this.state.summary='Could not start Freefall. Check the local installation.';this.child?.terminate();clearTimeout(this.timer);}
  }
  private receive(e:any){
    if (this.state.phase!=='running'||this.result||!e) return;
    if (e.kind==='progress' && typeof e.text==='string') this.state.lines=[...this.state.lines,e.text.slice(0,500)].slice(-18);
    if (e.kind==='confirm' && typeof e.id==='string') {
      if (this.task.mode!=='live'||this.pending) {this.child?.send({id:e.id,allow:false});return;}
      this.pending=true;
      void this.hooks.confirm('Allow this Freefall action?',String(e.text)+'\n\n'+String(e.reason),'Allow once')
        .catch(()=>false).then(allow=>{
          this.pending=false;
          if (this.state.phase==='running'&&!this.result) this.child?.send({id:e.id,allow:allow===true});
        });
    }
    if (e.kind==='result'||e.kind==='error') {
      this.result=true;
      const status=e.status || 'error';
      const summary=[this.task.mode==='preview'?'Preview only, no input sent':'Live',status,e.summary,e.error,e.text].filter(Boolean).join(' · ').slice(0,3600);
      this.state.summary=summary;
      this.state.phase=status==='done' || status==='asked' || status==='unverified' || status==='max_turns' ? 'finished' : status==='stopped'?'stopped':'error';
      clearTimeout(this.timer);
    }
  }
  private closed(){
    clearTimeout(this.timer);
    if(this.result)return;
    if(this.state.phase==='stopping'){this.state.phase='stopped';return;}
    this.state.phase='error';
    this.state.summary=this.state.lines.at(-1) || 'Freefall exited before reporting a result.';
  }
  stop(){
    if (!this.active || this.state.phase==='stopping') return;
    if (!this.child) {this.state.phase='stopped';return;}
    this.state.phase='stopping';
    clearTimeout(this.timer);
    this.child.send({stop:true});
    this.timer=setTimeout(()=>this.child?.terminate(),5000);
  }
}
