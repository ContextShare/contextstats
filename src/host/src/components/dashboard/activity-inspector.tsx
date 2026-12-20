'use client';

import { useEffect, useRef, useState } from 'react';
import { Pager } from '@cdk/pager';
import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ActivityEvent, Range } from '@/lib/stats/activity.mjs';
import { laneInfo } from './activity-labels';
import { clock, duration, sources, tokensReported, type Entry } from './stats-display';
import { clipDuration, intervalLabel } from './stats-window';
import { ReportedUsage, SourceLinks } from './stats-detail';
import styles from './session-stats.module.css';

type Props = {
  items: ActivityEvent[];
  selected: ActivityEvent | null;
  entries: Map<string, Entry>;
  selection: Range | null;
  origin: number;
  grouped: boolean;
  open: (event: ActivityEvent) => void;
  back: () => void;
  returnToChart: () => void;
  reports?: (round: number) => void;
  jump: (key: string | null) => void;
};

const pageSize = 50;

export function ActivityInspector({items,selected,entries,selection,origin,grouped,open,back,returnToChart,reports,jump}: Props) {
  const list=useRef<HTMLOListElement>(null);
  const panel=useRef<HTMLElement>(null);
  const last=useRef<{key:string;scroll:number} | null>(null);
  const [requested,setRequested]=useState(1);
  const pages=Math.max(1,Math.ceil(items.length/pageSize));
  const page=Math.min(requested,pages);
  const offset=(page-1)*pageSize;
  const position=selected ? items.indexOf(selected) : -1;
  const row=selected?.row;
  const entry=selected ? entries.get(selected.key) : undefined;
  const info=selected ? laneInfo[selected.lane] : null;
  const measured=selected?clipDuration(selected,selection):null;
  const inList=items.length>0 && !selected;
  const hasList=items.length>0 && (!grouped || items.length>1);
  const header=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(panel.current)panel.current.scrollTop=0;
    if(inList&&list.current&&last.current) {
      const idx=items.findIndex(e=>e.key===last.current?.key);
      if(idx>=0) {
        if(idx<offset || idx>=offset+pageSize){setRequested(Math.floor(idx/pageSize)+1);return}
        const target=list.current.querySelectorAll('button')[idx-offset];
        if(panel.current)panel.current.scrollTop=last.current.scroll;
        target?.focus({preventScroll:true});
      }
      last.current=null;
    }
  },[inList,selected?.key,offset]);
  function pageTo(next:number){
    setRequested(next);
    panel.current?.querySelector('h3')?.scrollIntoView({block:'nearest'});
  }
  function inspect(e:ActivityEvent) {
    last.current={key:e.key,scroll:panel.current?.scrollTop??0};
    open(e);
    requestAnimationFrame(()=>header.current?.focus({preventScroll:true}));
  }
  const times=(e:ActivityEvent)=>{
    if(e.startMs===null)return 'No timestamp';
    const start=intervalLabel(e.startMs-origin);
    return e.endMs===null||e.endMs===e.startMs?start:start+' – '+intervalLabel(e.endMs-origin);
  };
  return <aside className={styles.inspector} aria-label="Event inspector" ref={panel}>
    <div className={styles.inspectorHead}>
      {selected&&hasList&&<button type="button" ref={header} onClick={back}>
        <ArrowLeft size={14} aria-hidden />{grouped?'Back to selection':'Back to list'}
      </button>}
      <button type="button" onClick={returnToChart} className={styles.mobileReturn}>
        <ArrowLeft size={14} aria-hidden />Timeline
      </button>
    </div>
    {inList?<section aria-label={grouped?'Selected events':'Events in view'}>
      <h3 tabIndex={-1}>{items.length.toLocaleString()} {items.length===1?'event':'events'} {grouped?'selected':'in view'}</h3>
      {selection&&<p>{intervalLabel(selection[0]-origin)} – {intervalLabel(selection[1]-origin)}<br/>
        Durations cover the selection. Token counts cover each whole report.</p>}
      {pages>1&&<div className={styles.pages}>
        <Pager label="event list" page={page} total={items.length} limit={pageSize} change={pageTo}/>
        <button type="button" onClick={()=>pageTo(page===pages?1:pages)}>{page===pages?'First':'Last'}</button>
      </div>}
      <ol ref={list} className={styles.eventList} start={offset+1}>
        {items.slice(offset,offset+pageSize).map(item=>{
          const detail=laneInfo[item.lane],ms=clipDuration(item,selection);
          const step=entries.get(item.key);
          const tokens=item.row?tokensReported(item.row):'';
          return <li key={item.key}>
            <button type="button" onClick={()=>inspect(item)}>
              <i aria-hidden style={{backgroundColor:detail.color}}/>
              <span><strong>{step?.label??detail.label}</strong>
                <small>{times(item)}{item.row?.state==='failed'?' · Failed':''}</small>
                {tokens&&<small className={styles.tokens}>{tokens}</small>}
              </span>
              <span>{ms!==null?duration(ms):item.startMs===null?'—':'Point'}</span>
              <ChevronRight size={14} aria-hidden />
            </button>
            {step?.sources && <SourceLinks entry={step} compact/>}
          </li>;
        })}
      </ol>
      {page<pages&&<button type="button" onClick={()=>pageTo(page+1)}>Next page</button>}
    </section>:selected&&info?<section aria-label="Event details" aria-live="polite">
      {position>=0&&items.length>1&&<div className={styles.pager}>
        <span>{position+1} of {items.length.toLocaleString()}</span>
        <button type="button" disabled={!position} aria-label="Previous event" onClick={()=>open(items[position-1])}>
          <ChevronLeft size={16} aria-hidden/>
        </button>
        <button type="button" disabled={position+1===items.length} aria-label="Next event" onClick={()=>open(items[position+1])}>
          <ChevronRight size={16} aria-hidden/>
        </button>
      </div>}
      <h3>{info.label}</h3>
      {selected.durationMs!==null&&<div className={styles.duration}>{duration(selected.durationMs)}</div>}
      {entry&&<><p className={styles.operation}>{entry.detail}</p><SourceLinks entry={entry}/></>}
      <dl>
        {selection&&measured!==null&&<div><dt>In selection</dt><dd>{duration(measured)}</dd></div>}
        {row&&<div><dt>State</dt><dd className="capitalize">{row.state}</dd></div>}
        <div><dt>Timing</dt><dd>{row?row.timeSource==='unavailable'?'No timestamp':sources[row.timeSource]:
          selected.lane==='decision'?'Approval timestamps':'Gap in recording'}</dd></div>
        {selected.startMs!==null&&(selected.durationMs===null
          ? <div><dt>Timestamp only</dt><dd>{clock(selected.startMs,true)}</dd></div>
          : <><div><dt>Start</dt><dd>{clock(selected.startMs,true)}</dd></div>
            <div><dt>End</dt><dd>{clock(selected.endMs,true)}</dd></div></>)}
      </dl>
      {row&&<div className={styles.usage}><ReportedUsage row={row}/></div>}
      {row&&reports&&!row.measured&&<button type="button" onClick={()=>reports(row.round)}>
        Token reports for turn {row.round}
      </button>}
      <p>{info.hint}</p>
      {entry&&<button type="button" className={styles.jump} onClick={()=>jump(entry.row.key)}>
        Go to message <ArrowUpRight size={14} aria-hidden/>
      </button>}
    </section>:<section aria-label="Inspect activity">
      <h3>{grouped?'No matching events':'Inspect activity'}</h3>
      <p>{grouped?'Adjust the selected range or reset the filters.':'Select a bar or timestamp for details. Drag across any row to see the events in an interval.'}</p>
      <p>Scroll over the chart to zoom. Shift-scroll to pan. Use the ruler’s arrow keys for 1 ms steps and hold Shift to select.</p>
    </section>}
  </aside>;
}
