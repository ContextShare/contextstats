import { uiAuthHeaders } from '@/lib/client-auth';
import type { ForestTask } from '@/lib/stats-forest';
import type { BindingCandidate } from '@/lib/stats-binding';

export type Preview = {title:string; direct:boolean; candidates:BindingCandidate[]; more:boolean};
export type Action = 'claim' | 'restore';
type Task = Pick<ForestTask,'id'|'title'>;
export type ReviewRow = {key:string; task:Task; item?:BindingCandidate; note?:string; error?:boolean};
export type Progress = {done:number; total:number};
type Batch = {
  signal:AbortSignal;
  progress:(value:Progress)=>void;
  stopped?:()=>boolean;
};

export function bindingUrl(id:string) {
  return '/api/v1/stats/forest/'+encodeURIComponent(id)+'/bindings';
}

export function changesFor(item:BindingCandidate) {
  return {action:item.action,session_id:item.id,source_id:item.source_id,revision:item.revision,confirmed:true};
}

// Pin previews and changes to one signed-in browser session. The server still
// authorizes and revision-checks every request under its own transaction.
export function recordingRequests() {
  const initial = uiAuthHeaders()['X-PCP-CSRF'];
  let expired = false;
  function check() {
    const current = uiAuthHeaders();
    if (expired || !initial || current.Authorization || current['X-PCP-CSRF']!==initial) {
      expired = true;
      throw new Error('Session changed');
    }
  }
  return async (task:string, body:{action:'preview'} | ReturnType<typeof changesFor>, signal:AbortSignal) => {
    check();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const timer = setTimeout(cancel,20000);
    signal.addEventListener('abort',cancel,{once:true});
    try {
      if (signal.aborted) throw new Error('Stopped');
      const res = await fetch(bindingUrl(task),{method:'POST',cache:'no-store',redirect:'error',
        signal:controller.signal,headers:{'X-PCP-CSRF':initial,'Content-Type':'application/json'},
        body:JSON.stringify(body)});
      if (res.status===401 || res.status===403) expired=true;
      if (!res.ok) throw new Error('Request failed');
      const value = await res.json();
      check();
      return value;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
    }
  };
}

type Request = ReturnType<typeof recordingRequests>;

async function batch<T,U>(rows:readonly T[], {signal,progress,stopped}:Batch, work:(row:T)=>Promise<U>) {
  const results = new Array<U | undefined>(rows.length).fill(undefined);
  let next=0,done=0;
  progress({done,total:rows.length});
  async function worker() {
    while (!signal.aborted && !stopped?.() && next<rows.length) {
      const index=next++;
      results[index] = await work(rows[index]);
      if (!signal.aborted) progress({done:++done,total:rows.length});
    }
  }
  await Promise.all(Array.from({length:Math.min(rows.length,4)},worker));
  return results;
}

function checkedPreview(value:Preview):boolean {
  return typeof value?.title==='string' && typeof value.direct==='boolean' && typeof value.more==='boolean' &&
    Array.isArray(value.candidates) && value.candidates.length<=50 && value.candidates.every(s =>
      typeof s?.id==='string' && s.id.length>0 && typeof s.title==='string' &&
      typeof s.revision==='string' && typeof s.mirror==='boolean' && typeof s.unowned==='boolean' &&
      typeof s.archived==='boolean' && Number.isSafeInteger(s.messages) && s.messages>=0 &&
      (s.action===null || s.action==='claim' || s.action==='restore' || s.action==='move') &&
      (s.provider===null || typeof s.provider==='string') && (s.reason===null || typeof s.reason==='string') &&
      (s.source_id===null || typeof s.source_id==='string') && (s.source_title===null || typeof s.source_title==='string'));
}

export async function previewRecordings(tasks:readonly Task[], request:Request, options:Batch) {
  const previews = await batch(tasks,options,async task => {
    try {
      const reply:Preview = await request(task.id,{action:'preview'},options.signal);
      if (checkedPreview(reply)) return reply;
    } catch { /* Mark just this task as unverified. */ }
  });
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const p of previews) for (const item of p?.candidates ?? []) {
    if (seen.has(item.id)) duplicates.add(item.id);
    seen.add(item.id);
  }
  return tasks.flatMap((original,index):ReviewRow[] => {
    const preview=previews[index], key=original.id;
    if (!preview) return [{key,task:original,error:true,note:'Could not load recordings. Check access and reload.'}];
    const task={id:original.id,title:preview.title};
    if (!preview.direct) return [{key,task,note:'Bindings changed. Review this task separately.'}];
    if (!preview.candidates.length) return [{key,task,note:'No eligible recordings found.'}];
    const rows:ReviewRow[] = preview.candidates.map((item,i)=>{
      const note = duplicates.has(item.id) || item.source_id!==task.id ? 'Binding changed. Review the task separately.'
        : item.mirror ? 'Consolidated mirror. Check the original recording.' : item.reason ?? undefined;
      return {key:JSON.stringify([key,i]),task,item,note};
    });
    if (preview.more) rows.push({key,task,note:'First 50 shown. Use the task’s individual review to search the rest.'});
    return rows;
  });
}

// Only direct, original sessions with the exact action explicitly offered by
// the preview are eligible. A link or move always needs the individual dialog.
export function eligibleAction(row:ReviewRow) {
  const s=row.item;
  if (row.note || row.error || !s || s.reason!==null || s.mirror || s.source_id!==row.task.id || !s.revision.trim()) return;
  if (s.action==='claim' && s.unowned && !s.archived) return 'claim';
  if (s.action==='restore' && !s.unowned && s.archived) return 'restore';
}

export async function updateRecordings(action:Action, rows:readonly ReviewRow[], request:Request, options:Batch) {
  const unique = new Set(rows.map(r=>r.item?.id));
  if (unique.size!==rows.length || rows.some(row=>eligibleAction(row)!==action)) throw new Error('Selection changed');
  const results=await batch(rows,options,async row=>{
    try {
      const result=await request(row.task.id,changesFor(row.item!),options.signal);
      return result?.success===true;
    } catch { return false; }
  });
  const outcomes=new Map<string,string>();
  const failedIds:string[]=[];
  let unverified=0,skipped=0;
  rows.forEach((row,index)=>{
    if (results[index]===true) outcomes.set(row.key,action==='claim' ? 'Claimed' : 'Restored');
    else {
      failedIds.push(row.key);
      if (results[index]===undefined) skipped++;
      else {
        unverified++;
        outcomes.set(row.key,'Could not verify the change. Reload before trying again.');
      }
    }
  });
  return {outcomes,failedIds,unverified,skipped,completed:rows.length-failedIds.length};
}
