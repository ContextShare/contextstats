import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BindingCandidate } from '../src/lib/stats-binding';
import { eligibleAction, previewRecordings, recordingRequests, updateRecordings, type ReviewRow }
  from '../src/components/stats/forest/recording-operations';

const options=()=>({signal:new AbortController().signal,progress:vi.fn()});
const task={id:'task',title:'Example'};
const candidate=(id:string,patch:Partial<BindingCandidate>={}):BindingCandidate=>({
  id,title:id,source_id:task.id,source_title:task.title,exact:true,mirror:false,unowned:true,archived:false,
  messages:8,provider:'codex',revision:'1-20-20',action:'claim',reason:null,...patch,
});
const row=(id:string,patch:Partial<BindingCandidate>={}):ReviewRow=>({key:id,task,item:candidate(id,patch)});

afterEach(()=>{vi.unstubAllGlobals();});

describe('Task forest bulk recording review',()=>{
  it('previews at most four tasks at once and reports each result in selection order',async()=>{
    const group=Array.from({length:280},(_,i)=>({id:'task-'+i,title:'Task '+i}));
    const opts=options();
    let active=0,peak=0;
    const request=vi.fn(async (id:string)=>{
      active++;
      peak=Math.max(active,peak);
      await Promise.resolve();
      active--;
      if (id==='task-6') throw new Error('Request failed');
      if (id==='task-7') return {};
      return {title:id,direct:true,candidates:[candidate('s-'+id,{source_id:id})],more:false};
    });
    const entries=await previewRecordings(group,request,opts);
    expect(peak).toBe(4);
    expect(request).toHaveBeenCalledTimes(group.length);
    expect(request).toHaveBeenCalledWith('task-0',{action:'preview'},opts.signal);
    expect(entries.map(r=>r.task.id)).toEqual(group.map(t=>t.id));
    expect(entries.filter(r=>r.error).map(r=>r.task.id)).toEqual(['task-6','task-7']);
    expect(entries.filter(eligibleAction)).toHaveLength(278);
    expect(opts.progress).toHaveBeenLastCalledWith({done:280,total:280});
  });

  it('lists multiple direct sessions and excludes restricted, duplicate and ambiguous matches',async()=>{
    const candidates=[
      candidate('mine'),candidate('old',{action:'restore',unowned:false,archived:true}),
      candidate('copy',{mirror:true}),candidate('shared',{action:null,reason:'Group'}),
      candidate('wrong',{source_id:'another'}),candidate('moved',{action:'move'}),
      candidate('ambiguous'),candidate('ambiguous'),candidate('stale',{revision:''}),
      candidate('inactive',{archived:true}),candidate('untitled',{unowned:false}),
    ];
    const result=await previewRecordings([task,{id:'empty',title:'Empty'},{id:'different',title:'Different'}],async id=>({
      direct:id!=='different',title:id,more:id===task.id,candidates:id===task.id?candidates:[],
    }),options());
    expect(new Set(result.map(r=>r.key)).size).toBe(result.length);
    expect(result.filter(eligibleAction).map(r=>[r.item?.id,eligibleAction(r)])).toEqual([['mine','claim'],['old','restore']]);
    expect(result.filter(r=>!r.item).map(r=>r.note)).toEqual([
      expect.stringContaining('First 50'),expect.stringContaining('No eligible'),expect.stringContaining('Bindings changed'),
    ]);
  });

  it('blocks an entire changed selection before issuing a write',async()=>{
    const request=vi.fn();
    for (const patch of [{mirror:true},{archived:true},{action:'move' as const},{source_id:null},
      {reason:'Busy'},{action:'restore' as const,archived:true,unowned:false}]) {
      await expect(updateRecordings('claim',[row('ok'),row('bad',patch)],request,options())).rejects.toThrow('Selection changed');
    }
    await expect(updateRecordings('claim',[row('same'),row('same')],request,options())).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it('submits only the verified action and revision and distinguishes uncertain changes from successes',async()=>{
    const opts=options();
    const request=vi.fn(async (_id:string,body:object)=>{
      if ('session_id' in body && body.session_id==='stale') throw new Error('Conflict');
      return {success:'session_id' in body && body.session_id==='ok'};
    });
    const result=await updateRecordings('claim',[row('ok'),row('stale'),row('unknown')],request,opts);
    expect(request).toHaveBeenCalledWith(task.id,{action:'claim',session_id:'ok',source_id:task.id,
      revision:'1-20-20',confirmed:true},opts.signal);
    expect(result).toMatchObject({completed:1,skipped:0,unverified:2,failedIds:['stale','unknown']});
    expect(result.outcomes.get('ok')).toBe('Claimed');
    expect(result.outcomes.get('stale')).toContain('Reload');
  });

  it('lets in-flight requests finish while stopping the remainder',async()=>{
    const rows=Array.from({length:10},(_,i)=>row(String(i),{unowned:false,archived:true,action:'restore'}));
    let stop=false;
    const request=vi.fn(async ()=>{await Promise.resolve();stop=true;return {success:true};});
    const result=await updateRecordings('restore',rows,request,{...options(),stopped:()=>stop});
    expect(request).toHaveBeenCalledTimes(4);
    expect(result).toMatchObject({completed:4,skipped:6,unverified:0});
    expect(result.failedIds).toEqual(['4','5','6','7','8','9']);
    expect(result.outcomes.get('0')).toBe('Restored');
    expect(result.outcomes.has('4')).toBe(false);
  });

  it('keeps operations on one browser session and disallows redirects',async()=>{
    const doc={cookie:'__Host-pcp_csrf=initial'};
    vi.stubGlobal('document',doc);
    const fetch=vi.fn(async ()=>new Response(JSON.stringify({success:true})));
    vi.stubGlobal('fetch',fetch);
    const request=recordingRequests();
    const opts=options();
    await request('test/x',{action:'preview'},opts.signal);
    expect(fetch).toHaveBeenCalledWith('/api/v1/stats/forest/test%2Fx/bindings',expect.objectContaining({
      method:'POST',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json','X-PCP-CSRF':'initial'},
    }));
    doc.cookie='__Host-pcp_csrf=changed';
    const result=await updateRecordings('claim',[row('s')],request,opts);
    expect(result.unverified).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('stops sending requests after authorization has expired',async()=>{
    vi.stubGlobal('document',{cookie:'__Host-pcp_csrf=active'});
    const fetch=vi.fn(async ()=>new Response(null,{status:403}));
    vi.stubGlobal('fetch',fetch);
    const request=recordingRequests();
    const result=await previewRecordings(Array.from({length:8},(_,i)=>({id:'task-'+i,title:'Example'})),request,options());
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(result.filter(r=>r.error)).toHaveLength(8);
  });
});
