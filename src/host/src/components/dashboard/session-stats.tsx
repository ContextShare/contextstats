'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp, List, Maximize2, RefreshCw, RotateCcw, Search, Timer, X, ZoomIn, ZoomOut } from 'lucide-react';
import { ContextHelp } from '@/components/context-help';
import { buildActivity, inRange, type ActivityEvent, type DecisionWait, type Range, type TimedEvent } from '@/lib/stats/activity.mjs';
import type { Timeline, TimelineRow } from '@/lib/stats/timeline.mjs';
import { clock, countReports, duration, matchesEvent, responseTiming, type Entry, type Spotlight } from './stats-display';
import { TokenBreakdown } from './stats-detail';
import { ActivityChart } from './activity-chart';
import { ActivityInspector } from './activity-inspector';
import { ContextUsagePanel } from '../stats/context-usage';
import { waiting } from './activity-labels';
import { clipDuration, intervalEvents, intervalLabel, sameRange, zoomAt } from './stats-window';
import styles from './session-stats.module.css';

const action = 'inline-flex min-h-9 min-w-9 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800';
const initialSize = 62;
const empty: Entry[] = [];
const none: ActivityEvent[] = [];
const timed = (ms: number | null) => ms === null ? 'Unmeasured' : duration(ms);

function Summary({timeline:t, activity, turn}: {timeline:Timeline;activity:ReturnType<typeof buildActivity>;turn?:TimelineRow}) {
  const totals=turn??t;
  const timing=useMemo(()=>responseTiming(activity.events),[activity]);
  const counts=useMemo(()=>countReports(t.rows,turn?.round),[t,turn]);
  const partial=counts.total>0 && counts.total<totals.measured;
  return <details className={styles.summary}>
    <summary>
      <span>Elapsed <strong>{timed(activity.elapsedMs)}</strong></span>
      <span>Timed <strong>{timed(activity.timedMs)}</strong></span>
      <span>Unmeasured <strong>{activity.unmeasuredMs===null?'—':duration(activity.unmeasuredMs)}</strong></span>
      <span>Tokens <strong>{totals.usage.total?.toLocaleString()??'Unmeasured'}</strong>{partial?' (partial)':''}</span>
      <span>{turn?'Turn '+turn.round:t.rounds.toLocaleString()+(t.rounds===1?' turn':' turns')}</span>
      <ChevronDown size={14} aria-hidden />
    </summary>
    <p>Turn time <strong>{timed(turn?turn.durationMs:t.activeMs)}</strong>
      <ContextHelp label="Turn time" help="Turn time includes waits. Elapsed spans recorded events. Timed actions count overlaps once. Unmeasured gaps have no timed action. Totals stay fixed while zooming." />
    </p>
    {(timing.waits!==null||timing.elapsed!==null)&&<p className={styles.metrics}>
      {timing.elapsed!==null&&<span>Response time <strong>{duration(timing.elapsed)}</strong>
        <ContextHelp label="Response time" help="Response time may include streaming and tools. Model wait measures time to the first token and is included in recorded waits." />
      </span>}
      {timing.firstToken!==null&&<span>Model wait <strong>{duration(timing.firstToken)}</strong></span>}
      {timing.waits!==null&&<span>All recorded waits <strong>{duration(timing.waits)}</strong></span>}
    </p>}
    {timing.elapsed!==null&&timing.firstToken===null&&<p>No first-token interval recorded.</p>}
    {activity.range&&<p>Start {clock(activity.range[0],true)} · End {clock(activity.range[1],true)} (local time)</p>}
    <p>{totals.measured.toLocaleString()} token {totals.measured===1?'report':'reports'}
      <ContextHelp label="Token reports" help="Filter by Token reports to inspect each event. A dash means the counter was absent. Cached input and reasoning output are already included." />
    </p>
    <TokenBreakdown usage={totals.usage} counts={counts} reports={totals.measured}/>
  </details>;
}

type Props = {
  sessionId: string;
  open: boolean;
  contextFirst?: boolean;
  onOpenChange: (value: boolean) => void;
  busy: boolean;
  timeline?: Timeline;
  entries?: Entry[];
  decisionWaits: DecisionWait[];
  progress: number;
  spotlight: Spotlight | null;
  notice: string;
  error: string;
  refresh: () => void;
  choose: (key: string | null) => void;
};

type Group = {kind:'keys';keys:string[]} | {kind:'range'} | {kind:'untimed'} | null;
export function SessionStats({ sessionId, open, contextFirst = false, onOpenChange, busy, timeline, entries = empty, decisionWaits, progress, spotlight, notice, error, refresh, choose }: Props) {
  const body=useId();
  const toggle=useRef<HTMLButtonElement>(null);
  const scroller=useRef<HTMLDivElement>(null);
  const [contextOnly,setContextOnly]=useState(contextFirst);
  useEffect(()=>{ setContextOnly(contextFirst); },[contextFirst,sessionId,open]);
  useEffect(()=>{ if(scroller.current)scroller.current.scrollTop=0; },[contextOnly]);
  useEffect(()=>{
    const pane=scroller.current;
    if(!pane)return;
    const observer=new ResizeObserver(()=>pane.style.setProperty('--body-height',pane.clientHeight+'px'));
    observer.observe(pane);
    return ()=>observer.disconnect();
  },[open]);
  const [size,setSize]=useState(initialSize);
  const [query,setQuery]=useState('');
  const [kind,setKind]=useState('all');
  const [turn,setTurn]=useState(0);
  const [windowRange,setWindow]=useState<Range|null>(null);
  const [range,setRange]=useState<Range|null>(null);
  const [key,setKey]=useState<string|null>(null);
  const [group,setGroup]=useState<Group>(null);
  const [inspecting,setInspecting]=useState(false);
  const round=turn&&timeline&&turn<=timeline.rounds?turn:null;
  const turnRow=useMemo(()=>round?timeline?.rows.find(e=>e.kind==='round'&&e.round===round):undefined,[round,timeline]);
  const activity=useMemo(()=>timeline?buildActivity(timeline,{round,decisionWaits}):null,[timeline,round,decisionWaits]);
  const reportedTurns=useMemo(()=>new Set(timeline?.rows.filter(r=>r.kind==='round'&&r.measured).map(r=>r.round)),[timeline]);
  const metadata=useMemo(()=>new Map(entries.map(e=>[e.row.key,e])),[entries]);
  const term=query.trim().toLowerCase();
  const matches=useCallback((e:ActivityEvent)=>matchesEvent(e,metadata.get(e.key),kind,term),[term,kind,metadata]);
  const lanes=useMemo(()=>activity?.lanes.map(lane=>({...lane,events:lane.events.filter(matches)})).filter(l=>l.events.length)??[],[activity,matches]);
  const unplaced=useMemo(()=>activity?.unplaced.filter(matches)??none,[activity,matches]);
  const domain=activity?.range??null;
  const valid=(a:Range|null,d:Range|null)=>a&&d&&a[0]>=d[0]&&a[1]<=d[1]&&a[0]<a[1]?a:null;
  const view=valid(windowRange,domain)??domain;
  const selection=valid(range,view);
  const visible=useMemo(()=>activity&&view?activity.events.filter(e=>matches(e)&&inRange(e,view)):[],[activity,view,matches]);
  const items=useMemo(()=>{
    if(group?.kind==='untimed')return unplaced;
    if(group?.kind==='keys') {
      const keys=new Set(group.keys);
      return visible.filter(e=>keys.has(e.key));
    }
    if(group?.kind==='range'&&selection)return intervalEvents(visible,selection);
    // Keep derived gaps out of the step list. A chart click can still inspect a gap.
    const steps=visible.filter(e=>e.lane!=='unmeasured'&&(kind==='round'||e.lane!=='turns'));
    if (!sameRange(view,domain)) return steps;
    return [...steps,...unplaced.filter(e=>kind==='round'||e.lane!=='turns')];
  },[visible,group,selection,unplaced,view,domain,kind]);
  const selected=useMemo(()=>{
    const match=items.find(e=>e.key===key);
    if(match)return match;
    // A turn or gap is omitted from a range list when it contains actions.
    // Clicking that bar still opens the exact item, with the range preserved.
    if(key&&group?.kind==='range'&&selection) {
      const context=visible.find(e=>e.key===key&&inRange(e,selection));
      if(context)return context;
    }
    if(group&&items.length===1)return items[0];
    return !group&&key?visible.find(e=>e.key===key)??unplaced.find(e=>e.key===key)??null:null;
  },[key,items,group,unplaced,visible,selection]);
  const longest=useMemo(()=>{
    const measured=selection??view;
    let pick:TimedEvent|null=null, ms=-1;
    for(const e of visible) {
      if(!waiting(e.lane)||!measured||!inRange(e,measured))continue;
      const n=clipDuration(e,measured);
      if(n!==null&&n>ms){ms=n;pick=e}
    }
    return pick;
  },[visible,selection,view]);
  function clear(){
    setRange(null);setGroup(null);setKey(null);setInspecting(false);
  }
  function reset(){
    setKind('all');setQuery('');setTurn(0);setWindow(null);clear();choose(null);
    scroller.current?.scrollTo(0,0);
  }
  function close() {
    reset();
    onOpenChange(false);
    toggle.current?.focus({ preventScroll: true });
  }
  function resize(percent:number){setSize(Math.min(78,Math.max(30,Math.round(percent))))}
  function fit(){setWindow(null);clear()}
  function back(){setKey(null);setInspecting(true)}
  function inspect(e:ActivityEvent){setKey(e.key);setInspecting(true)}
  function turnReports(n:number){
    setTurn(n);setKind('tokens');setQuery('');setWindow(null);setRange(null);setGroup(null);setKey(null);
    setInspecting(true);
    requestAnimationFrame(()=>scroller.current?.querySelector<HTMLElement>('aside h3')?.focus());
  }
  function returnToChart(){
    setInspecting(false);
    requestAnimationFrame(()=>{
      const pane=scroller.current;
      const chosen=pane?.querySelector<HTMLElement>('[data-stats-kind][aria-pressed=true]');
      const focus=chosen??pane?.querySelector<HTMLElement>('input[type=range]');
      focus?.focus({preventScroll:true});
      if(chosen)chosen.scrollIntoView({block:'nearest'});
    });
  }
  function escape(){
    if(group&&selected&&items.length>1)back();
    else if(selection||group)clear();
    else if(windowRange)fit();
    else close();
  }
  function onRange(next:Range|null){
    setKey(null);setRange(next);setGroup(next?{kind:'range'}:null);setInspecting(!!next);
  }
  const onView=useCallback((next:Range)=>{
    setWindow(sameRange(domain,next)?null:next);
    if((selection&&(selection[0]<next[0]||selection[1]>next[1]))||(!selection&&group?.kind==='keys'))clear();
  },[domain,selection,group]);
  const onChoose=useCallback((events:TimedEvent[])=>{
    const inside=selection&&events.filter(e=>inRange(e,selection));
    const target=inside?.length?inside:events;
    if(!inside?.length)setRange(null);
    if(target.length===1){
      setGroup(inside?.length?{kind:'range'}:null);
      setKey(target[0].key);
    }else{
      setGroup({kind:'keys',keys:target.map(e=>e.key)});
      setKey(null);
    }
    setInspecting(true);
  },[selection]);

  // A transcript link has an exact anchor. Resolve it after data arrives.
  // Keep inspection separate from Go to message to avoid moving the transcript.
  const source=spotlight?.fromMessage?spotlight.entry.row.key:null;
  useEffect(()=>{
    if(!source)return;
    setContextOnly(false);
    setKind('all');setQuery('');setTurn(0);setWindow(null);setRange(null);setGroup(null);
    setKey(source);setInspecting(true);
  },[source]);
  useEffect(()=>{
    if(!inspecting||busy)return;
    const frame=requestAnimationFrame(()=>{
      const pane=scroller.current;
      const detail=pane?.querySelector('aside');
      if(pane&&detail&&detail.parentElement&&getComputedStyle(detail.parentElement).getPropertyValue('--compact').trim()==='1'){
        pane.scrollTop=Math.max(0,pane.scrollTop+detail.getBoundingClientRect().top-pane.getBoundingClientRect().top);
      }
    });
    return ()=>cancelAnimationFrame(frame);
  },[inspecting,busy]);
  return <section aria-label={open ? 'Session stats panel' : undefined}
    style={open ? { height: `clamp(9rem, ${size}%, max(9rem, 100% - 7rem))` } : undefined}
    className="flex min-w-0 shrink-0 flex-col border-t border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
    onKeyDown={event => {
        if (open && event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          if (contextOnly) setContextOnly(false); else escape();
        }
    }}>
    {open && <div role="separator" tabIndex={0} aria-orientation="horizontal" aria-label="Resize session stats"
      aria-valuemin={30} aria-valuemax={78} aria-valuenow={size} aria-valuetext={`${size}%`}
      title="Drag or press ↑ and ↓ to resize. Double-click to reset."
      className="group flex h-2.5 shrink-0 touch-none cursor-row-resize items-center justify-center bg-slate-50 hover:bg-sky-100 dark:bg-slate-900 dark:hover:bg-sky-950"
      onDoubleClick={() => setSize(initialSize)}
      onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const parent = event.currentTarget.parentElement?.parentElement?.getBoundingClientRect();
        if (parent?.height) resize(100 * (parent.bottom - event.clientY) / parent.height);
      }}
      onKeyDown={event => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        resize(event.key === 'Home' ? 30 : event.key === 'End' ? 78 : size + (event.key === 'ArrowUp' ? 4 : -4));
      }}>
      <span className="h-0.5 w-12 rounded bg-slate-400 group-hover:bg-sky-600" />
    </div>}
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-1 border-b border-slate-100 px-2 dark:border-slate-800">
      <button type="button" ref={toggle} aria-expanded={open} aria-controls={open ? body : undefined} aria-label="Session stats"
        className="inline-flex min-h-10 items-center gap-2 rounded px-1 text-sm font-semibold text-sky-800 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-slate-900"
        onClick={() => open ? close() : onOpenChange(true)}>
        <BarChart3 size={17} aria-hidden /> Session stats
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronUp size={14} aria-hidden />}
      </button>
      {open && <div className="flex items-center gap-0.5">
        <button type="button" className={action+' px-1 text-xs font-medium'} aria-controls={body}
          onClick={()=>setContextOnly(value=>!value)}>
          {contextOnly ? 'Timeline' : 'Context retrieval'}
        </button>
        {!contextOnly && <button type="button" className={action} onClick={reset} aria-label="Reset stats filters" title="Reset stats filters">
          <RotateCcw size={15} aria-hidden />
        </button>}
        <button type="button" className={action} disabled={busy} onClick={refresh} aria-label="Refresh session stats" title="Refresh session stats">
          <RefreshCw size={15} aria-hidden className={busy ? 'animate-spin' : ''} />
        </button>
        <button type="button" className={action} onClick={close} aria-label="Close session stats" title="Close session stats (Escape)">
          <X size={16} aria-hidden />
        </button>
      </div>}
    </div>
    {open && <div id={body} ref={scroller} className={styles.dock}>
      {contextOnly ? null : error ? <p role="alert" className={styles.notice}>{error}</p>
        : busy || !timeline || !activity ? <p role="status" className={styles.notice}>
          Loading session stats… {progress?progress.toLocaleString()+' records loaded':''}
        </p>
        : <>
          <Summary timeline={timeline} activity={activity} turn={turnRow}/>
          {notice&&<p className={styles.notice} role="status">{notice}</p>}
          <div className={styles.filters}>
            <label className={styles.search}><Search size={14} aria-hidden />
              <input type="search" value={query} maxLength={150} placeholder="Command, tool or URL" aria-label="Filter session stats"
                onChange={e=>{setQuery(e.target.value);clear()}} />
            </label>
            <select aria-label="Event kind" value={kind} onChange={e=>{setKind(e.target.value);clear()}}>
              <option value="all">All actions</option><option value="tokens">Token reports</option>
              <option value="wait">Waits</option><option value="tool">Tools</option>
              <option value="command">Commands</option><option value="web">Web search</option>
              <option value="tool_to_response">After tool result</option><option value="runner">Code runners</option>
              <option value="model">Model</option><option value="message">Messages</option><option value="round">Turns</option>
            </select>
            {timeline.rounds<=250?<select aria-label="Turn" value={round??0} onChange={e=>{setTurn(Number(e.target.value));fit()}}>
              <option value={0}>Full session</option>
              {Array.from({length:timeline.rounds},(_,i)=><option key={i} value={i+1}>Turn {i+1}</option>)}
            </select>:<input type="number" aria-label="Turn" className={styles.turnNumber} min={1} max={timeline.rounds}
              placeholder="All turns" value={turn||''} onChange={e=>{setTurn(clampTurn(Number(e.target.value),timeline.rounds));fit()}}/>}
            <button type="button" disabled={!items.length&&!group} aria-label="Event list" title="Event list"
              onClick={()=>{setRange(null);setGroup(null);setKey(null);setInspecting(true)}}><List size={16} aria-hidden /></button>
            {longest&&<button type="button" aria-label="Longest wait" title="Longest wait"
              onClick={()=>{if(group?.kind!=='range')setGroup(null);inspect(longest)}}><Timer size={16} aria-hidden /></button>}
            {!!unplaced.length&&<button type="button" onClick={()=>{setRange(null);setGroup({kind:'untimed'});setKey(null);setInspecting(true)}}>
              No timestamp · {unplaced.length}
            </button>}
          </div>
          {view&&domain&&lanes.length>0&&<div className={styles.zoom} data-detail={inspecting&&!selection}>
            <span aria-live="polite">{selection
              ? <><strong>{duration(selection[1]-selection[0])}</strong> · {intervalLabel(selection[0]-domain[0])} – {intervalLabel(selection[1]-domain[0])}</>
              : intervalLabel(view[0]-domain[0])+' – '+intervalLabel(view[1]-domain[0])}</span>
            <ContextHelp label="timeline" help="Bars show duration, diamonds mark timestamps, stripes show unmeasured gaps and numbers group events. Drag to select, scroll to zoom or Shift-scroll to pan. Shift and arrow keys select milliseconds on the ruler." />
            <button type="button" disabled={view[0]===view[1]||view[1]-view[0]<=1}
              onClick={()=>onView(zoomAt(domain,view,.5,.5))} aria-label="Zoom in" title="Zoom in"><ZoomIn size={15} aria-hidden /></button>
            <button type="button" disabled={sameRange(domain,view)}
              onClick={()=>onView(zoomAt(domain,view,.5,2))} aria-label="Zoom out" title="Zoom out"><ZoomOut size={15} aria-hidden /></button>
            {selection&&!sameRange(view,selection)&&<button type="button" onClick={()=>onView(selection)}
              aria-label="Zoom to selection" title="Zoom to selection"><Search size={15} aria-hidden /></button>}
            {selection&&<button type="button" onClick={clear} aria-label="Clear" title="Clear selection"><X size={15} aria-hidden /></button>}
            {windowRange&&<button type="button" onClick={fit} aria-label={round?'Fit turn':'Fit session'} title={round?'Fit turn':'Fit session'}>
              <Maximize2 size={15} aria-hidden /></button>}
            {!inspecting&&(selected||group)&&<button type="button" onClick={()=>setInspecting(true)}>Inspect</button>}
          </div>}
          <div className={styles.workspace} data-inspecting={inspecting}>
            <div className={styles.plot}>
              {view&&domain&&lanes.length
                ? <ActivityChart lanes={lanes} current={selected?.key??null} {...{view,domain,selection,onView,onRange,onChoose}}/>
                : <p role="status" className={styles.notice}>{unplaced.length?'These events have no timestamps. Open the event list to inspect them.'
                  :entries.length?'No events match the current filters.':'Unmeasured. There are no recorded events for this session.'}</p>}
            </div>
            <ActivityInspector key={[sessionId,kind,term,round,group?.kind].join('|')} items={items} selected={selected} entries={metadata} selection={selection}
              reports={selected?.row&&reportedTurns.has(selected.row.round)?turnReports:undefined}
              origin={domain?.[0]??0} grouped={!!group} open={inspect} back={back} returnToChart={returnToChart} jump={choose}/>
          </div>
        </>}
      <div className="px-3 pb-2"><ContextUsagePanel sessionId={sessionId} showUnavailable={contextOnly} /></div>
    </div>}
  </section>;
}

function clampTurn(n:number,max:number){
  return Number.isSafeInteger(n)&&n>=1&&n<=max?n:0;
}
