import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { listAgentModels } from '../agent/sessions.js';
import { childEnv, launcherFor, resolveAgentBinary } from '../agent/binaries.js';
import { CodexRpc } from '../agent/codexRpc.js';
import { codexAccounts } from '../agent/codexAccounts.js';
import { detectAntigravityHub, listAntigravityLsModels } from '../agent/antigravityLs.js';
import type { AgentConfig, AgentProvider } from '../agent/types.js';

type Model = {id:string; name:string; efforts?:string[]};
async function claudeModels(bin:string):Promise<Model[]> {
  const cmd=launcherFor(bin);
  if (cmd.shell) throw Error('Direct Claude launcher required');
  // The SDK handshake returns the signed-in model selector without creating a user turn.
  const child=spawn(cmd.command,[...cmd.prefixArgs,'-p','--input-format','stream-json','--output-format','stream-json','--verbose','--no-session-persistence'],{windowsHide:true,env:childEnv(),stdio:['pipe','pipe','ignore']});
  const lines=createInterface({input:child.stdout});
  try {
    return await new Promise<Model[]>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Claude initialization timed out')),12000);
      child.on('error',reject);
      child.stdin.on('error',reject);
      child.on('close',()=>{clearTimeout(timer); reject(Error('Claude unavailable'));});
      lines.on('line',line=>{
        try {
          const response=JSON.parse(line).response;
          if (response?.request_id==='catalog') resolve((response.response?.models??[]).map((m:any)=>({id:m.value||'default',name:m.displayName,efforts:m.supportedEffortLevels})));
        } catch { /* diagnostics */ }
      });
      child.stdin.write(JSON.stringify({type:'control_request',request_id:'catalog',request:{subtype:'initialize'}})+'\n');
    });
  } finally { lines.close();child.stdin.end();child.kill(); }
}

export async function providerModels(provider:AgentProvider,cfg:AgentConfig) {
  const catalog=(models:Model[],source:string)=>({provider,models,source});
  try {
    if (provider==='codex') {
      const rpc=await CodexRpc.connect(cfg.codexPath,codexAccounts.home(codexAccounts.route()));
      try {
        const models:Model[]=[];
        let cursor:string|undefined;
        do {
          const page=await rpc.request('model/list',{cursor,limit:100,includeHidden:false});
          for (const m of page.data) if (!m.hidden) models.push({id:m.model||m.id,name:m.displayName||m.id,efforts:m.supportedReasoningEfforts?.map((e:any)=>e.reasoningEffort)});
          cursor=page.nextCursor;
        } while(cursor && models.length<1000);
        if (models.length) return catalog(models,'codex app-server');
      } finally {rpc.close();}
    } else if (provider==='antigravity') {
      const hub=await detectAntigravityHub();
      if (hub) {
        const {models}=await listAntigravityLsModels(hub);
        if (models.length) return catalog(models,'Antigravity desktop');
      }
    }
    if (provider!=='codex') {
      const bin=await resolveAgentBinary(provider,provider==='claude'?cfg.claudePath:undefined);
      if (bin && provider==='claude') {
        const models=await claudeModels(bin);
        if (models.length) return catalog(models,'Claude Code');
      } else if (bin) {
        const cmd=launcherFor(bin);
        if (!cmd.shell) {
          const {stdout,stderr}=await promisify(execFile)(cmd.command,[...cmd.prefixArgs,'models'],{windowsHide:true,env:childEnv(),timeout:12000});
          if (/not authenticated|invalid_grant|re-authentication required/i.test(stderr+stdout)) return {...catalog([],'unavailable'),error:'Sign in to '+provider+' again.'};
          const models:Model[]=[];
          for (const line of stdout.split(/\r?\n/)) {
            const match=/^\s*(?:[-*]\s+)?((?:gemini|claude|grok|gpt)[\w.+:/-]*)(?:\s+(.+))?$/i.exec(line);
            if (match) models.push({id:match[1],name:match[2]||match[1]});
          }
          if (models.length) return catalog(models,'CLI');
        }
      }
    }
  } catch { /* Don't include raw authentication diagnostics in model-facing responses. */ }
  return {...catalog(listAgentModels(provider),'fallback'),warning:'Live catalog unavailable. Cached choices and aliases are not verified for this account.'};
}
