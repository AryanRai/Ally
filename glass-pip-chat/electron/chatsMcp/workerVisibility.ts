import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { AgentProvider } from '../agent/types.js';

let hidden: Map<string,string> | undefined;
const file = () => path.join(app.getPath('userData'),'delegated-chats.json');
function workers() {
  if (!hidden) {
    try { hidden = new Map(JSON.parse(fs.readFileSync(file(),'utf8'))); }
    catch { hidden = new Map<string,string>(); }
  }
  return hidden;
}
export function hideWorker(key:string, parent?:string) {
  const list=workers();
  list.set(key,parent ?? '');
  try {
    fs.writeFileSync(file()+'.tmp',JSON.stringify([...list]));
    fs.renameSync(file()+'.tmp',file());
  } catch (error) { console.warn('Could not persist delegated chat visibility',error); }
}
export function visibleWorkerRow(row:{provider:AgentProvider;id:string}) {
  return !workers().has(row.provider+':'+row.id);
}
export function visibleSessions<T extends {id:string}>(provider:AgentProvider, rows:T[]) {
  const list=workers();
  return rows.filter(row=>!list.has(provider+':'+row.id));
}
