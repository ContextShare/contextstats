import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildActivity } from '../src/lib/stats/activity.mjs';
import { ActivityInspector } from '../src/components/dashboard/activity-inspector';
import { SessionStats } from '../src/components/dashboard/session-stats';
import { StatsDetail, TokenBreakdown } from '../src/components/dashboard/stats-detail';
import { buildTimeline } from '../src/lib/stats/timeline.mjs';
import { clock, countReports, describeRows, duration, matchesEvent, position, responseTiming, tokensReported } from '../src/components/dashboard/stats-display';

const start = Date.UTC(2026, 5, 14);
const message = { id: 'private-anchor', ordinal: 47, role: 'user' };

describe('Session stats display', () => {
  it('keeps subsecond precision and changes duration units at whole minutes and hours', () => {
    expect(duration(999)).toBe((999).toLocaleString() + ' ms');
    expect(duration(1234)).toBe((1.234).toLocaleString() + ' s');
    expect(duration(60000)).toBe('1m 0s');
    expect(duration(3599999)).toBe('59m 59s');
    expect(duration(3600000)).toBe((1).toLocaleString() + 'h 0m');
  });

  it('anchors ChatGPT Web tool calls and partial usage to the original assistant message and provider time', () => {
    const assistant = {id:'chatgpt-anchor',ordinal:2,role:'assistant',providerTimestamp:new Date(start).toISOString(),
      observedAt:new Date(start+86_400_000).toISOString()};
    const timeline = buildTimeline([assistant], [
      {message_id:assistant.id,key:'message-usage',sequence:65,kind:'message',state:'complete',start_ms:start,
        usage:{input:35,cached:0}},
      {message_id:assistant.id,key:'web-tool',sequence:66,kind:'tool',state:'complete',tool:'web',
        start_ms:start+20,end_ms:start+270,detail:{name:'web.search'}},
      {message_id:assistant.id,key:'no-time',sequence:67,kind:'tool',state:'unknown',tool:'other'},
    ]);
    expect(timeline.startMs).toBe(start);
    expect(timeline.usage).toEqual({input:35,cached:0,output:null,reasoning:null,total:null});
    expect(timeline.measured).toBe(1);
    const operations = describeRows(timeline.rows).filter(item => item.row.kind === 'tool');
    expect(operations.map(item => item.row.messageId)).toEqual([assistant.id,assistant.id]);
    expect(operations[0].detail).toContain('web.search · Message #2');
    expect(operations.map(item => item.row.durationMs)).toEqual([250,null]);
    expect(buildTimeline([assistant]).rows.find(row=>row.kind==='message')).toMatchObject({
      startMs:start,timeSource:'provider',durationMs:null,
    });
  });

  it('distinguishes repeated operations at a single message without exposing event or message IDs', () => {
    const base = { message_id: message.id, state: 'complete' as const, round_key: 'a'.repeat(64) };
    const timeline = buildTimeline([message], [
      { ...base, key: base.round_key, kind: 'round', sequence: 0, start_ms: start, end_ms: start + 100 },
      { ...base, key: 'b'.repeat(64), kind: 'tool', tool: 'read_file', sequence: 3, start_ms: start + 50, end_ms: start + 90 },
      { ...base, key: 'c'.repeat(64), kind: 'model', sequence: 2, start_ms: start + 25, usage: { total: 0 } },
      { ...base, key: 'd'.repeat(64), kind: 'tool', tool: 'read_file', sequence: 1, start_ms: start + 10, end_ms: start + 60 },
    ]);
    const entries = describeRows(timeline.rows);
    const tools = entries.filter(({ row }) => row.kind === 'tool');
    expect(tools.map(item => item.detail)).toEqual([
      'Turn 1 · Operation 1 · read_file · Message #47',
      'Turn 1 · Operation 3 · read_file · Message #47',
    ]);
    expect(tools.map(({ row }) => position(row, timeline))).toEqual([
      { left: 10, width: 50 }, { left: 50, width: 40 },
    ]);
    const request = entries.find(({ row }) => row.kind === 'model')!;
    expect(position(request.row, timeline)).toEqual({ left: 25, width: 0 });
    expect(request.row.usage.total).toBe(0);
    expect(tools[0].row.usage.total).toBeNull();
    for (const { label, detail, row } of entries) {
      expect(label + detail).not.toContain(message.id);
      expect(label + detail).not.toContain(row.key);
    }
  });

  it('centers a lone timestamp and distinguishes unmeasured times from a real zero', () => {
    const timeline = buildTimeline([{ ...message, observedAt: new Date(start).toISOString() }]);
    const row = timeline.rows.find(item => item.kind === 'message')!;
    expect(position(row, timeline)).toEqual({ left: 50, width: 0 });
    expect(duration(row.durationMs)).toBe('Unmeasured');
    expect(duration(0)).toBe('0 ms');
    expect(clock(row.endMs)).toBe('Unmeasured');
    expect(timeline.usage.total).toBeNull();
    const unknown = buildTimeline([message]);
    expect(position(unknown.rows[0], unknown)).toBeNull();
  });
});

describe('recorded action details', () => {
  beforeAll(() => { vi.stubGlobal('React', React); });
  afterAll(() => { vi.unstubAllGlobals(); });
  const url = 'https://docs.example.org/guide';
  const base = {message_id:message.id,state:'complete' as const};
  const timeline = buildTimeline([message], [
    {...base,key:'model',sequence:1,kind:'model',action:'response_elapsed',start_ms:start,end_ms:start+3000,
      usage:{input:23,cached:19,output:13,reasoning:2,total:36}},
    {...base,key:'wait',sequence:2,kind:'model',action:'model_wait',start_ms:start,end_ms:start+500},
    {...base,key:'command',sequence:3,kind:'tool',tool:'exec_command',start_ms:start+1000,end_ms:start+2000,
      detail:{name:'bash',commands:['cd','ls','python -m pytest','npm run dev']}},
    {...base,key:'page',sequence:4,kind:'tool',tool:'web',end_ms:start+3010,
      detail:{name:'web.open_page',sources:[url]}},
    {...base,key:'search',sequence:5,kind:'tool',tool:'web',end_ms:start+3030, detail:{name:'web.search'}},
    {...base,key:'partial',sequence:6,kind:'model',usage:{input:0}},
  ]);
  const entries = new Map(describeRows(timeline.rows).map(e => [e.row.key,e]));
  const activity = buildActivity(timeline);
  const items = [...activity.events, ...activity.unplaced];
  it('provides timeline and measurement help without a permanent legend or interaction guide', () => {
    const html = renderToStaticMarkup(React.createElement(SessionStats, {
      sessionId:'timeline-example',open:true,onOpenChange:vi.fn(),busy:false,timeline,entries:[...entries.values()],
      decisionWaits:[],progress:0,spotlight:null,notice:'',error:'',refresh:vi.fn(),choose:vi.fn(),
    }));
    expect(html).not.toMatch(/Grouped events|Drag across any row|role="tooltip"/);
    for (const action of ['About timeline','About Turn time','About Response time','About Token reports',
      'Event list','Longest wait','Zoom in','Zoom out']) {
      expect(html).toContain('aria-label="' + action + '"');
    }
    expect(html).toContain('data-lane="command"');
    expect(html).toContain('>Commands</button>');
  });
  function render(key?:string) {
    return renderToStaticMarkup(React.createElement(ActivityInspector, {
      items,selected:items.find(e=>e.key===key)??null,entries,selection:null,origin:start,grouped:false,reports:vi.fn(),
      open:vi.fn(),back:vi.fn(),returnToChart:vi.fn(),jump:vi.fn(),
    }));
  }

  it('filters by command or domain, preserves tool names and separates response elapsed from waits', () => {
    const find = (kind:string,q='') => items.filter(e=>matchesEvent(e,entries.get(e.key),kind,q)).map(e=>e.key);
    expect(find('command','npm run dev')).toEqual(['tool:command']);
    expect(find('all','exec_command')).toEqual(['tool:command']);
    expect(find('web','docs.example.org')).toEqual(['tool:page']);
    expect(find('tokens')).toEqual(['model:model','model:partial']);
    expect(find('wait')).toEqual(['model:wait']);
    const list=render();
    expect(list).toContain('bash · cd → ls → python -m pytest → npm run dev');
    expect(list).toContain('36 tokens');
    expect(list).toContain('0 input');
    expect(list).toContain('web.open_page');
    expect(list).toContain('href="'+url+'"');
    expect(render('tool:command')).toContain('no separate token count');
    expect(render('tool:command')).toContain('Token reports for turn 1');
    expect(render('model:model')).toContain('Response time');
    expect(render('model:model')).toMatch(/Cached <strong>19/);
    expect(render('model:model')).toMatch(/Reasoning <strong>2/);
    expect(tokensReported(timeline.rows[0])).toBe('');
    expect(tokensReported({...timeline.rows[0],kind:'model',usage:{...timeline.usage,total:0}})).toBe('0 tokens');
  });

  it('renders validated public links in the inspector and transcript without leaking a referrer', () => {
    const page=entries.get('tool:page')!;
    for (const html of [render('tool:page'),renderToStaticMarkup(React.createElement(StatsDetail,{entry:page}))]) {
      expect(html).toContain('href="'+url+'"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain('no-referrer');
      expect(html).not.toContain('Unmeasured');
    }
    expect(render('tool:page')).toContain('Timestamp only');
    expect(render('tool:search')).toContain('No public source URL');
    for (const invalid of ['javascript:alert(1)','http://localhost/','https://secret.internal/path',url+'?key=hidden']) {
      const html=renderToStaticMarkup(React.createElement(StatsDetail,{entry:{...page,sources:[invalid]}}));
      expect(html).not.toContain('href=');
      expect(html).not.toContain(invalid);
    }
  });

  it('keeps nested response intervals distinct from overlapping model and user waits', () => {
    const response=items.find(e=>e.lane==='response_elapsed')!;
    const wait=items.find(e=>e.lane==='model_wait')!;
    const times=responseTiming([...items,
      {...response,startMs:start+250,endMs:start+1250,durationMs:1000},
      {...wait,lane:'user_wait',startMs:start+200,endMs:start+700,durationMs:500}]);
    expect(times).toEqual({elapsed:3000,firstToken:500,waits:700});
    expect(responseTiming([response])).toEqual({elapsed:3000,firstToken:null,waits:null});
    expect(responseTiming([])).toEqual({elapsed:null,firstToken:null,waits:null});
  });

  it('marks partial aggregate counters and reports explicit zeros', () => {
    const counts=countReports(timeline.rows);
    expect(counts).toEqual({total:1,input:2,output:1,cached:1,reasoning:1});
    const html=renderToStaticMarkup(React.createElement(TokenBreakdown,{
      usage:timeline.usage,counts,reports:timeline.measured,
    }));
    expect(html).toContain('Total <strong>36</strong> (1 of 2 reports)');
    expect(html).toContain('Input <strong>23</strong></span>');
    expect(countReports(timeline.rows,2)).toEqual({total:0,input:0,output:0,cached:0,reasoning:0});
  });

  it('uses only known tool labels and command names from the shared contract', () => {
    const command=entries.get('tool:command')!.row;
    for (const detail of [{name:'privateTool'},{name:'bash',commands:['npm run privateScript']}]) {
      const entry=describeRows([{...command,detail}])[0];
      expect(entry.label).toContain('exec_command');
      expect(entry.detail).not.toContain('private');
    }
  });

  it('uses bounded pages for a persistent session with thousands of events', () => {
    const html=renderToStaticMarkup(React.createElement(ActivityInspector, {
      items:Array.from({length:5000},(_,i)=>({...items[0],key:String(i)})),selected:null,
      entries,selection:null,origin:start,grouped:false,open:vi.fn(),back:vi.fn(),returnToChart:vi.fn(),jump:vi.fn(),
    }));
    expect(html.match(/<li>/g)).toHaveLength(50);
    expect(html).toContain('1 of 100');
    expect(html).toContain('Next event list');
  });
});
