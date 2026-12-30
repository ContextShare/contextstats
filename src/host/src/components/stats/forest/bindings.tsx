import { useState } from 'react';
import { BulkTable, type BulkOperation } from '@cdk/bulk-table';
import type { ForestTask } from '@/lib/stats-forest';
import { control, count, field, quiet } from '../display';
import { BulkRecordings } from './bulk-recordings';
import type { Model } from './model';

export function bindingLabel(task: ForestTask, nested: boolean) {
  const b = task.binding;
  if (!b) return task.session_count ? null : 'No personal sessions';
  if (b.direct) return 'Bound outside personal Stats';
  if (b.key_elsewhere) return 'Matching session elsewhere';
  return nested ? 'Sessions in descendants only' : 'No session found';
}

type Actions = {model: Model; jump:(id:string)=>void; review:(id:string)=>void};
const total = 'Without direct sessions';
const advice: Record<string,string> = {
  [total]:'Check the recording location first. Parent tasks can stay empty.',
  'Sessions in descendants only':'Keep the parent for planning. Open a recorded descendant to see the work without moving it.',
  'Bound outside personal Stats':'Review the recordings. Claim only your own imports, restore archived work or leave shared sessions as they are.',
  'Matching session elsewhere':'Compare both tasks. Keep an intentional move or move the recording back if it was misplaced.',
  'No session found':'Find an existing recording by title or ID. A planning task can stay empty.',
  'No personal sessions':'Check the task’s Sessions section for recordings you can access or link.',
};

function Action({task,model,jump,review,locked}: Actions & {task:ForestTask; locked?:boolean}) {
  const child = model.recordedBelow.get(task.id);
  const b = task.binding;
  const style = control+' px-2 text-center text-xs text-sky-800 dark:text-sky-200';
  if (!b) return <a className={style} href={'/tasks/'+encodeURIComponent(task.id)+'#sessions'}>Open task sessions</a>;
  if (!b.direct && !b.key_elsewhere && child) {
    return <button type="button" className={style} disabled={locked} onClick={()=>jump(child)}>View recorded work</button>;
  }
  return <button type="button" className={style} disabled={locked} onClick={()=>review(task.id)}>
    {b.direct ? 'Review recordings' : b.key_elsewhere ? 'Compare tasks' : 'Find a session'}
  </button>;
}

export function BindingNote({task,...actions}: Actions & {task: ForestTask}) {
  const nested = actions.model.recordedBelow.has(task.id);
  const label = bindingLabel(task,nested);
  if (!label) return null;
  const b = task.binding;
  const detail = !b ? 'Only your non-archived, non-group recordings count here. Other bindings may exist.'
    : b.direct ? [
      count(b.direct)+' directly bound',
      b.unowned && count(b.unowned)+' unowned',
      b.archived && count(b.archived)+' archived',
      b.group && count(b.group)+' group',
    ].filter(Boolean).join(' · ') + '. Only your non-archived, non-group sessions count here.'
    : null;
  return <div className={'rounded-lg border-l-4 px-3 py-2 text-xs leading-5 ' +
    (b?.direct===0 ? 'border-amber-500 bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100'
      : 'border-slate-400 bg-slate-100 dark:bg-slate-800')}>
    <strong>{label}</strong>{detail && <p>{detail}</p>}
    <p className="mb-2">{advice[label]}</p>
    <Action task={task} {...actions} />
  </div>;
}

function BindingTable({tasks,label,open,...actions}:Actions & {
  tasks:ForestTask[]; label:string; open:(tasks:readonly ForestTask[])=>void;
}) {
  const [query,setQuery]=useState('');
  const [status,setStatus]=useState('');
  const term=query.trim().toLowerCase();
  const matches=tasks.filter(t=>(!status || t.completed===(status==='done')) &&
    (!term || t.title.toLowerCase().includes(term) || t.id.toLowerCase().includes(term)));
  const operations:BulkOperation<ForestTask>[]=[{
    id:'copy',label:'Copy task IDs',
    async run(rows) {
      await navigator.clipboard.writeText(rows.map(t=>t.id).join('\n'));
      return {keepSelection:true,message:'Copied '+count(rows.length)+(rows.length===1?' task ID.':' task IDs.')};
    },
  }];
  if (tasks.some(t=>t.binding?.direct)) operations.push({
    id:'preview',label:'Review selected recordings',eligible:t=>!!t.binding?.direct,
    run(rows) { open(rows); return {keepSelection:true,message:'Opened review for '+count(rows.length)+(rows.length===1?' task.':' tasks.')}; },
  });
  return <div className="mt-2 space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <input className={field+' grow sm:max-w-sm'} type="search" aria-label="Search bindings by task title or ID"
        value={query} onChange={e=>setQuery(e.target.value)} placeholder="Task title or ID" />
      <select className={field} value={status} aria-label="Filter bindings by task status" onChange={e=>setStatus(e.target.value)}>
        <option value="">All statuses</option><option value="open">Unfinished</option><option value="done">Completed</option>
      </select>
      <span className={quiet} role="status">{count(matches.length)} of {count(tasks.length)} tasks</span>
    </div>
    <BulkTable key={JSON.stringify([status,term])} label={label} rows={matches} operations={operations}
      storageKey="pcp_stats_binding_columns"
      rowId={t=>t.id} rowLabel={t=>t.title+' '+t.id} empty="No matching tasks. Check the search and status filters."
      className="w-full table-fixed text-left text-xs"
      columns={[{key:'task',header:'Task',min:116}, {key:'action',header:'Action',min:96,className:'w-24 pr-1 sm:w-44'}]}
      renderCells={(task,_,locked)=><>
        <th scope="row" className="py-1 pr-2 font-normal">
          <button type="button" disabled={locked} onClick={()=>actions.jump(task.id)}
            className="block min-h-11 w-full text-left hover:underline">
            <span className="block font-medium">{task.title}</span>
            <span className={quiet+' break-all'}>{task.completed?'Completed':'Unfinished'} · {task.id}</span>
            {label===total && <span className={'block '+quiet}>{bindingLabel(task,actions.model.recordedBelow.has(task.id))}</span>}
          </button>
        </th>
        <td className="py-1 pr-1"><Action task={task} {...actions} locked={locked}/></td>
      </>}/>
  </div>;
}

export function BindingReview({model,jump,review,refresh}: Actions & {refresh:()=>void}) {
  const [selected,setSelected] = useState('');
  const [batch,setBatch]=useState<readonly ForestTask[]>();
  const groups = new Map<string,ForestTask[]>();
  const empty:ForestTask[] = [];
  for (const {task} of model.nodes) {
    const label = bindingLabel(task,model.recordedBelow.has(task.id));
    if (!label) continue;
    if (task.binding?.direct===0) empty.push(task);
    if (!groups.has(label)) groups.set(label,[]);
    groups.get(label)!.push(task);
  }
  if (!groups.size && !batch) return null;
  const options = empty.length ? new Map([[total,empty] as const,...groups]) : groups;
  const matches = options.get(selected);
  return <section aria-label="Session bindings" className="mx-4 mb-2 text-xs">
    <div className="flex flex-wrap items-center gap-1.5">
      {Array.from(options,([label,tasks]) => <button key={label} type="button" aria-expanded={label===selected}
        onClick={()=>setSelected(label===selected ? '' : label)}
        className={'min-h-8 rounded-lg border px-2 aria-expanded:ring-2 aria-expanded:ring-sky-500 ' +
          (label===total ? 'border-slate-400 font-semibold' : tasks[0].binding?.direct===0 ? 'border-amber-500 text-amber-900 dark:text-amber-200' : 'border-slate-400')}>
        {label===total ? count(tasks.length)+' without direct sessions' : label+' · '+count(tasks.length)}
      </button>)}
    </div>
    {matches && <p className={'mt-3 leading-5 '+quiet}>{advice[selected]}</p>}
    {matches && <BindingTable key={selected} label={selected} tasks={matches} model={model}
      jump={jump} review={review} open={setBatch}/>}
    {batch && <BulkRecordings tasks={batch} close={()=>setBatch(undefined)} refresh={refresh}/>}
  </section>;
}
