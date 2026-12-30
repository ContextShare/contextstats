import { useEffect, useRef, useState } from 'react';
import { BulkTable, type BulkOperation } from '@cdk/bulk-table';
import { Modal } from '@/components/modal';
import type { ForestTask } from '@/lib/stats-forest';
import { control, count, quiet } from '../display';
import { Recording } from './binding-dialog';
import { eligibleAction, previewRecordings, recordingRequests, updateRecordings,
  type Action, type Progress, type ReviewRow } from './recording-operations';

type Props = {tasks:readonly ForestTask[]; close:()=>void; refresh:()=>void};

function Confirmation({action,rows}:{action:Action; rows:readonly ReviewRow[]}) {
  return <>
    <p>{action==='claim'
      ? 'Confirm these are your own imports. Your account will own the listed recordings and they will count in personal Stats.'
      : 'These recordings will return to your active sessions and personal Stats.'}</p>
    <p>Each recording stays on its current task.</p>
    <ul className="max-h-40 list-disc overflow-auto pl-5 text-xs">
      {rows.map(({key,item})=><li key={key}>{item!.title} · {item!.id}</li>)}
    </ul>
  </>;
}

export function BulkRecordings({tasks,close,refresh}:Props) {
  const [request]=useState(recordingRequests);
  const [rows,setRows]=useState<ReviewRow[]>();
  const [pending,setPending]=useState<Progress>();
  const [attempt,reload]=useState(0);
  const [stopping,setStopping]=useState(false);
  const stop=useRef(false);
  const saving=useRef(false);

  useEffect(()=>{
    const controller=new AbortController();
    setRows(undefined);
    void previewRecordings(tasks,request,{signal:controller.signal,progress:setPending}).then(result=>{
      if (controller.signal.aborted) return;
      setRows(result);
      setPending(undefined);
    });
    return ()=>controller.abort();
  },[tasks,request,attempt]);

  function operation(action:Action):BulkOperation<ReviewRow> {
    return {
      id:action, label:action==='claim' ? 'Claim as mine' : 'Restore sessions',
      eligible:row=>eligibleAction(row)===action,
      review:selected=><Confirmation action={action} rows={selected}/>,
      async run(selected,signal) {
        saving.current=true;
        stop.current=false;
        try {
          const result=await updateRecordings(action,selected,request,{
            signal,progress:setPending,stopped:()=>stop.current,
          });
          if (signal.aborted) return;
          const {outcomes,failedIds,completed,unverified,skipped}=result;
          setRows(current=>current?.map(row=>outcomes.has(row.key) ? {...row,note:outcomes.get(row.key)} : row));
          if (completed || unverified) refresh();
          return {failedIds,message:[
            count(completed)+(action==='claim' ? ' claimed.' : ' restored.'),
            unverified && count(unverified)+' unverified. Reload before trying again.',
            skipped && count(skipped)+' skipped.',
          ].filter(Boolean).join(' ')};
        } finally {
          saving.current=false;
          if (!signal.aborted) { setPending(undefined); setStopping(false); }
        }
      },
    };
  }

  const errors=rows?.filter(row=>row.error).length;
  const available=rows?.filter(eligibleAction).length ?? 0;
  return <Modal title="Review selected recordings" onClose={()=>{if (!saving.current) close();}} widthClass="max-w-3xl">
    <div className="space-y-3 px-3 py-4 text-sm sm:px-5">
      <p>Open each recording to check it. Select the imports you own or the archived sessions you want to restore.
        Review moves, links and consolidated mirrors individually.</p>
      {pending && <div className="flex flex-wrap items-center gap-2">
        <p role="status">{rows ? 'Processing recordings' : 'Checking tasks'} · {count(pending.done)} of {count(pending.total)}</p>
        {rows && <button type="button" className={control+' px-2'} disabled={stopping}
          onClick={()=>{stop.current=true;setStopping(true);}}>{stopping ? 'Finishing active requests…' : 'Stop after current requests'}</button>}
      </div>}
      {rows && <>
        <p className={quiet}>{count(tasks.length)} {tasks.length===1?'task':'tasks'} · {count(available)} eligible {available===1?'recording':'recordings'}</p>
        {!!errors && <p role="alert">Could not verify recordings for {count(errors)} {errors===1?'task':'tasks'}. Check your access and reload.</p>}
        <BulkTable label="Task recordings" rows={rows} rowId={row=>row.key} storageKey="pcp_stats_recording_columns"
          rowLabel={({item,task})=>item ? item.title+' '+item.id : task.title+' '+task.id}
          selectable={row=>!!eligibleAction(row)}
          className="w-full table-fixed text-left text-sm"
          columns={[{key:'recording',header:'Recording and task',min:132}, {key:'status',header:'Action',min:96,className:'w-24 pr-2 sm:w-48'}]}
          operations={[operation('claim'),operation('restore')]}
          renderCells={row=>{
            const {task,item,note}=row;
            const action=eligibleAction(row);
            return <>
            <th scope="row" className="py-2 pr-2 font-normal">
              {item ? <Recording item={item}/> : <a className="underline" href={'/tasks/'+encodeURIComponent(task.id)+'#sessions'}
                target="_blank" rel="noreferrer">{task.title} · {task.id}</a>}
            </th>
            <td className="py-2 pr-2 text-xs">{note || (action==='claim' ? 'Claim as mine' : action==='restore' ? 'Restore session' : 'Review separately')}</td>
          </>;}}/>
      </>}
      <div className="flex flex-wrap justify-between gap-2">
        <button type="button" className={control+' px-3'} disabled={!!pending || !rows}
          onClick={()=>reload(n=>n+1)}>Reload recordings</button>
        <button type="button" className={control+' px-3'} disabled={!!pending && !!rows}
          onClick={close}>{rows ? 'Done' : 'Cancel'}</button>
      </div>
    </div>
  </Modal>;
}
