import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { AGENT_PROVIDERS, isAgentProvider, CHAT_KEY_RE } from '../agent/providers.js';
import type { AgentEvent, AgentProvider, AgentRunOptions } from '../agent/types.js';
import { text, type CallContext, type ToolDef } from './protocol.js';
import { forwarding } from './registry.js';

type State = 'running' | 'idle' | 'needs_approval' | 'needs_user' | 'error';
type Prompt = { state: 'needs_approval' | 'needs_user'; prompt: string };
type Run = {
  id: string; provider: AgentProvider; owner: string; chat: string; session?: string;
  started: number; activity: number; ended?: number; model: string; reply: string; error?: string;
  pending: Set<Prompt>; handle?: string; cancelled?: boolean; parent?: string; hidden: boolean;
};
export type Overrides = Pick<AgentRunOptions,'model'|'reasoningEffort'>;
export interface WorkerDeps {
  start(opts: AgentRunOptions, event: (e: AgentEvent) => void, pause: (p: Prompt) => () => void): Promise<string>;
  stop(id: string): boolean;
  models(provider: AgentProvider): Promise<Record<string, unknown>>;
  hide(key: string, parent?: string): void;
  permission(): AgentRunOptions['permission'];
}
type Args = Record<string, unknown>;
const string = (s: unknown, field: string, max = 200) => {
  if (typeof s !== 'string' || !s.trim() || s.length > max || s.includes('\0')) throw Error('Invalid '+field);
  return s.trim();
};
function providerOf(p: unknown) {
  if (!isAgentProvider(p)) throw Error('Unknown provider');
  return p;
}
function timeout(value: unknown) {
  if (value === undefined) return 180000;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 600) throw Error('timeout_seconds must be 0–600');
  return value * 1000;
}
export function overrides(args: Args, provider: AgentProvider): Overrides {
  const model = args.model === undefined ? undefined : string(args.model, 'model');
  if (model && !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]*$/.test(model)) throw Error('Invalid model identifier');
  const effort = args.effort;
  if (effort !== undefined && effort !== 'low' && effort !== 'medium' && effort !== 'high') throw Error('Invalid effort');
  if (effort && provider === 'antigravity') throw Error(provider+' does not expose an independent effort control. Select a model variant instead.');
  return { model, reasoningEffort: effort as Overrides['reasoningEffort'] };
}
const owner = (ctx: CallContext) => ctx.caller ?? (ctx.external ? '@external' : '@local');
const state = (r: Run): State => r.ended !== undefined ? r.error ? 'error' : 'idle' : [...r.pending][0]?.state ?? 'running';
function snapshot(r: Run) {
  const status = state(r);
  return { chat_id: r.session ?? r.chat, run_id: r.id, provider: r.provider, status, state: status, model: r.model,
    elapsed_s: Math.floor(((r.ended ?? Date.now()) - r.started)/1000), last_activity: new Date(r.activity).toISOString(),
    parent_chat_id: r.parent, prompt: [...r.pending][0]?.prompt, reply: r.reply || undefined, error: r.error };
}
const result = (data: Record<string, unknown>) => text(JSON.stringify(data), data);
const provider = { type: 'string', enum: AGENT_PROVIDERS };
const str = { type: 'string' }, bool = { type: 'boolean' };
const seconds = { type: 'number', minimum: 0, maximum: 600 };
export const overrideSchema = { model: str, effort: { type: 'string', enum: ['low','medium','high'] } };

export class Workers {
  private runs = new Map<string,Run>();
  private changes = new Set<() => void>();
  constructor(private deps: WorkerDeps) {}
  private changed() { for (const notify of [...this.changes]) notify(); }
  private get(args: Args, ctx: CallContext) {
    const id = args.run_id === undefined ? undefined : string(args.run_id,'run_id');
    const chat = args.chat_id === undefined ? undefined : string(args.chat_id,'chat_id',220);
    if (!id && !chat) throw Error('Specify run_id or chat_id');
    const rows = id ? [this.runs.get(id)] : [...this.runs.values()].reverse();
    const run = rows.find(r => r && r.owner === owner(ctx) && (!chat || (r.chat===chat || !!r.session && (r.session===chat || r.provider+':'+r.session===chat))));
    if (!run) throw Error('Unknown worker for this caller');
    return run;
  }
  resolve(id: string, ctx: CallContext, p: AgentProvider) {
    if (!id.startsWith('worker-')) return id;
    const r = this.get({chat_id:id},ctx);
    if (!r.session || r.provider !== p) throw Error('Worker has no matching native session yet. Check ally_chat_status.');
    return r.session;
  }
  private async wait(runs: Run[], any: boolean, ms: number, signal?: AbortSignal) {
    const ready = () => any ? runs.some(r=>state(r)!=='running') : runs.every(r=>state(r)!=='running');
    if (ready() || !ms || signal?.aborted) return ready();
    return new Promise<boolean>(resolve => {
      const finish = () => { clearTimeout(timer); this.changes.delete(check); signal?.removeEventListener('abort',finish); resolve(ready()); };
      const check = () => { if (ready()) finish(); };
      const timer = setTimeout(finish,ms);
      this.changes.add(check);
      signal?.addEventListener('abort',finish,{once:true});
    });
  }
  async launch(opts: AgentRunOptions, ctx: CallContext, wait: boolean, ms: number, parent?: string, hidden=false) {
    if (ctx.signal?.aborted) throw Error('Request cancelled before worker launch');
    if (ctx.caller && forwarding.has(ctx.caller)) throw Error('A forwarded turn cannot delegate again');
    for (const [id,r] of this.runs) if (r.ended && (Date.now()-r.ended > 86400000 || this.runs.size >= 512)) this.runs.delete(id);
    if (this.runs.size >= 512) throw Error('Worker limit reached');
    const now = Date.now();
    const r: Run = { id:randomUUID(), provider:opts.provider, owner:owner(ctx), chat:opts.sessionId ?? 'worker-'+randomUUID(),
      session:opts.sessionId, started:now, activity:now, reply:'', pending:new Set(), model:opts.model || 'default', parent, hidden };
    this.runs.set(r.id,r);
    const key = () => r.provider+':'+r.session;
    if (r.session) forwarding.add(key());
    const end = (error?: string) => {
      if (r.ended !== undefined) return;
      r.ended = r.activity = Date.now(); r.error=error; r.pending.clear();
      if (r.session) forwarding.delete(key());
      this.changed();
    };
    const event = (e: AgentEvent) => {
      if (r.ended !== undefined) return;
      r.activity=Date.now();
      if ('sessionId' in e && e.sessionId && e.sessionId !== r.session) {
        if (r.session) forwarding.delete(key());
        r.session=e.sessionId;
        forwarding.add(key());
        if (r.hidden) this.deps.hide(key(),parent);
      }
      if (e.kind === 'text' && e.phase !== 'commentary') r.reply=(r.reply+e.text).slice(-64000);
      if (e.kind === 'done') end(r.cancelled || e.stopped ? 'Cancelled' : e.isError ? e.error || 'Worker failed' : undefined);
    };
    const pause = (p: Prompt) => {
      r.pending.add(p); r.activity=Date.now(); this.changed();
      return () => { r.pending.delete(p); r.activity=Date.now(); this.changed(); };
    };
    void Promise.resolve().then(()=>this.deps.start(opts,event,pause)).then(handle=>{
      r.handle=handle;
      if (r.cancelled && !r.ended) this.deps.stop(handle);
    }).catch(err=>end(String(err)));
    if (wait) await this.wait([r],false,ms,ctx.signal);
    return snapshot(r);
  }
  tools(): ToolDef[] {
    const tool = (name:string, description:string, properties:Args, required:string[], handler:ToolDef['handler'], readOnlyHint=false):ToolDef =>
      ({name,description,inputSchema:{type:'object',additionalProperties:false,properties,required},annotations:{readOnlyHint},handler});
    return [
      tool('ally_list_models','List provider models and the source of the catalog. Check before overriding a model.',{provider},['provider'],
        async a=>result(await this.deps.models(providerOf(a.provider))),true),
      tool('ally_create_chat','Start a user-requested worker in an absolute folder. With wait_for_reply=false, poll the run_id for delivery and native chat_id. Ephemeral and parented workers are hidden from normal lists, not erased.',
        {provider,folder:str,message:str,...overrideSchema,title:str,ephemeral:bool,parent_chat_id:str,wait_for_reply:bool,timeout_seconds:seconds},['provider','folder','message'],async(a,c)=>{
          const p=providerOf(a.provider), cwd=string(a.folder,'folder',4096), prompt=string(a.message,'message',100000);
          if (a.ephemeral !== undefined && typeof a.ephemeral !== 'boolean' || a.wait_for_reply !== undefined && typeof a.wait_for_reply !== 'boolean') throw Error('Invalid boolean option');
          if (!isAbsolute(cwd) || !statSync(cwd).isDirectory()) throw Error('Expected an absolute directory');
          const parent=a.parent_chat_id===undefined ? undefined : string(a.parent_chat_id,'parent_chat_id',220);
          if (parent && !CHAT_KEY_RE.test(parent) && !/^[\w.-]+$/.test(parent)) throw Error('Invalid parent chat');
          const title=a.title===undefined ? prompt.slice(0,80) : string(a.title,'title');
          return result(await this.launch({provider:p,cwd,prompt,title,...overrides(a,p),permission:c.external?'readonly':this.deps.permission()},
            c,a.wait_for_reply!==false,timeout(a.timeout_seconds),parent,!!parent || a.ephemeral===true));
        }),
      tool('ally_chat_status','Inspect a worker launched by this caller. Use the run ID for an exact turn.',{run_id:str,chat_id:str},[],async(a,c)=>result(snapshot(this.get(a,c))),true),
      tool('ally_wait_chats','Wait until any or all workers finish or need input. A timeout leaves workers running.',
        {run_ids:{type:'array',items:str,minItems:1,maxItems:128},mode:{type:'string',enum:['any','all']},timeout_seconds:seconds},['run_ids'],async(a,c)=>{
          if (!Array.isArray(a.run_ids)||!a.run_ids.length||a.run_ids.length>128||!['all','any'].includes(String(a.mode??'all'))) throw Error('Invalid run_ids or mode');
          const runs=a.run_ids.map(run_id=>this.get({run_id},c));
          const done=await this.wait(runs,a.mode==='any',timeout(a.timeout_seconds),c.signal);
          return result({timed_out:!done,runs:runs.map(snapshot)});
        },true),
      tool('ally_cancel_chat','Request cancellation of your matching worker only. Check status for confirmation.',{chat_id:str,run_id:str},['chat_id'],async(a,c)=>{
        string(a.chat_id,'chat_id',220);
        const r=this.get(a,c);
        if (!r.ended && !r.cancelled) {
          r.cancelled=true;
          if (r.handle && !this.deps.stop(r.handle) && !r.ended) {r.cancelled=false;throw Error('Worker did not accept cancellation');}
        }
        return result({...snapshot(r),cancel_requested:!!r.cancelled});
      }),
    ];
  }
}
