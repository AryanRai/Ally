import {useEffect,useState} from 'react';
import {ChevronDown, MousePointer2, Square} from 'lucide-react';
import type {State} from '../../electron/freefall/session';

type Status={issue:string;models:string[];task?:State};

export default function FreefallBar({draft}:{draft:string}){
  const api=window.pip?.freefall;
  const [open,setOpen]=useState(false);
  const [status,setStatus]=useState<Status>();
  const [model,setModel]=useState('');
  const [error,setError]=useState('');
  const [sending,setSending]=useState(false);
  const task=status?.task;
  const busy=task && ['approving','running','stopping'].includes(task.phase);
  useEffect(()=>{
    if(!api)return;
    let mounted=true;
    const check=async()=>{
      try {
        const next=await api.status();
        if(mounted)setStatus(next);
      }catch{if(mounted)setError('Freefall is unavailable. Restart Ally.');}
    };
    void check();
    const timer=setInterval(check,open||busy?1000:5000);
    return ()=>{mounted=false;clearInterval(timer);};
  },[api,open,busy]);
  if(!api)return null;
  async function start(mode:'preview'|'live'){
    if(!api||sending||busy)return;
    setError('');setSending(true);
    try{
      const next=await api.start({text:draft.trim(),mode,model:model||status?.models[0]});
      setStatus(prev=>prev && {...prev,task:next});
    }catch(e){setError(e instanceof Error?e.message:'Could not start Freefall.');}
    finally{setSending(false);}
  }
  const disabled=!status||!!status.issue||!draft.trim()||draft.trim().length>4000||sending;
  return <section aria-label="Freefall" className="border-t border-white/10 px-3 py-1 text-xs" style={{WebkitAppRegion:'no-drag'} as React.CSSProperties}>
    <div className="flex items-center justify-between gap-2">
      <button type="button" aria-expanded={open} onClick={()=>setOpen(!open)} className="flex items-center gap-1.5 py-1 text-foreground/70 hover:text-foreground">
        <MousePointer2 size={14}/>Freefall <ChevronDown size={12} className={open?'rotate-180':''}/>
      </button>
      {busy&&task?<><span role="status" className="truncate text-amber-300">{task.mode} · {task.phase}</span>
        <button className="flex items-center gap-1 text-red-400" onClick={()=>void api.stop(task.id)}><Square size={11}/>Stop</button></>
        :task&&<button className="truncate opacity-70" onClick={()=>setOpen(true)}>{task.mode} · {task.phase}</button>}
    </div>
    {open&&<div className="max-h-48 space-y-2 overflow-auto pb-2 pt-1">
      <p className="text-foreground/70">Type or dictate a task in the chat box. Freefall shares your display with Gemini after you confirm.</p>
      {status?.issue?<p role="alert" className="text-amber-400">{status.issue}</p>:!busy&&<>
        <select aria-label="Freefall model" className="w-full rounded-md border border-white/15 bg-black/20 p-1.5" value={model||status?.models[0]||''} onChange={e=>setModel(e.target.value)}>
          {status?.models.map(m=><option className="bg-zinc-900 text-white" value={m} key={m}>{m.replace('gemini-','Gemini ').replace('-flash',' Flash').replace('-lite',' Lite')}</option>)}
        </select>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded-lg bg-primary px-3 py-2 text-primary-foreground disabled:opacity-40" disabled={disabled} onClick={()=>void start('preview')}>Preview steps</button>
          <button type="button" className="rounded-lg border border-white/20 px-3 py-2 disabled:opacity-40" disabled={disabled} onClick={()=>void start('live')}>Live control…</button>
        </div>
        {draft.trim().length>4000&&<p>Shorten the task to 4,000 characters.</p>}
      </>}
      {busy&&<p>Press Esc twice to stop. Preview never clicks or types.</p>}
      {task?.lines.slice(-6).map((line,i)=><div key={i} className="break-words font-mono text-[11px] opacity-80">{line}</div>)}
      {task?.summary&&<p className="whitespace-pre-wrap break-words" role="status">{task.summary}</p>}
      {error&&<p role="alert" className="text-red-400">{error}</p>}
    </div>}
  </section>;
}
