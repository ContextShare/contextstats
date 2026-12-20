import test from 'node:test';
import assert from 'node:assert/strict';
import {buildActivity, buildTimeline, coverageMs, inRange} from '../src/index.mjs';

const t = Date.parse('2026-01-01T12:00:00Z');
const message = {id:'m',ordinal:1,role:'user'};
const row = (key, kind, start, end, extra={}) => ({
  key, kind, message_id:'m', round_key:'turn', sequence:1, state:'complete',
  ...(start != null && {start_ms:t+start}), ...(end != null && {end_ms:t+end}), ...extra,
});
const turn = row('turn','round',0,100);
const op = (key,tool,start,end,action) => row(key,'tool',start,end,{tool,action});
const timeline = rows => buildTimeline([message],[turn,...rows]);
const times = rows => rows.map(e=>[e.startMs-t,e.endMs-t]);
const lane = (a,id) => a.lanes.find(l=>l.id===id)?.events ?? [];

test('group actions, clip intervals and union concurrent reads, without counting their turn', () => {
  const a = buildActivity(timeline([
    op('a','read_file',10,17), op('b','read_file',12,18),
    op('agent','agent',16,30,'agent_wait'), op('spawn','agent',31,36),
    op('p','write_stdin',40,50,'command_poll'), op('u','approval',50,51,'user_wait'),
    op('io','write_stdin',50,51),
  ]));
  assert.equal(coverageMs(lane(a,'read')),8);
  assert.equal(coverageMs(lane(a,'read'),[t+13,t+16]),3);
  assert.equal(coverageMs(lane(a,'agent_wait')),14);
  assert.equal(coverageMs(lane(a,'agent')),5);
  assert.equal(coverageMs(lane(a,'command_io')),1);
  assert.equal(a.timedMs,36);
  assert.equal(a.unmeasuredMs,64);
  assert.deepEqual(times(lane(a,'unmeasured')),[[0,10],[30,31],[36,40],[51,100]]);
  assert.equal(lane(a,'idle').length,0);
  const selection = lane(a,'read').filter(e=>inRange(e,[t+17,t+30]));
  assert.equal(selection.length,1);
  assert.equal(selection[0].row.key,'tool:b');
});

test('use explicit timing only and never multiply reported token costs by phase count', () => {
  const phases = ['turn_ttft','model_wait','api_retry','streaming','compaction','idle','queue'];
  const input = timeline([
    ...phases.map((action,i)=>row(action,'model',10*i,10*i+8,{action,usage:{total:900}})),
    row('usage','model',null,85,{usage:{input:10,output:2,cached:7,reasoning:1}}),
    op('unknown','read_file',null,null,'agent_wait'),
  ]);
  const a = buildActivity(input);
  assert.equal(input.models,1);
  assert.equal(input.usage.total,12);
  for (const phase of phases) assert.equal(coverageMs(lane(a,phase)),8);
  assert.equal(a.unplaced.find(e=>e.row.tool==='read_file').lane,'read');
  assert.equal(a.unmeasuredMs,44);
  const report = lane(a,'model')[0];
  assert.equal(inRange(report,[t+84,t+85]),true);
  assert.equal(report.durationMs,null);
  assert.equal(coverageMs([report]),null);
});

test('a missing recording is unmeasured, and no time axis is invented for an undated event', () => {
  const empty = buildActivity(buildTimeline([message],[]));
  assert.equal(empty.range,null);
  assert.equal(empty.elapsedMs,null);
  assert.equal(empty.unmeasuredMs,null);
  assert.equal(empty.unplaced.length,2);
  const a = buildActivity(timeline([op('no-end','mcp',20,null),op('timeless','agent',null,null)]));
  assert.equal(a.timedMs,null);
  assert.equal(a.unmeasuredMs,100);
  assert.equal(lane(a,'mcp')[0].durationMs,null);
  assert.equal(a.unplaced.find(e=>e.lane==='agent').durationMs,null);
  assert.equal(inRange(a.unplaced[0],a.range),false);
  const zero = buildActivity(timeline([op('z','search',20,20)]));
  assert.equal(coverageMs(lane(zero,'search')),0);
});

test('decision intervals are unlinked, scoped to turn boundaries and private metadata is ignored', () => {
  const decisionWaits = [
    {start_ms:t-5,end_ms:t+20,question:'PRIVATE'}, {start_ms:t+10,end_ms:t+25},
    {start_ms:t+50,end_ms:t+40}, {start_ms:0,end_ms:t+20},
  ];
  const a = buildActivity(timeline([]),{decisionWaits,round:1});
  assert.deepEqual(times(lane(a,'decision')),[[0,20],[10,25]]);
  assert.equal(a.timedMs,25);
  assert.equal(lane(a,'decision')[0].row,null);
  assert.ok(!JSON.stringify(a).includes('PRIVATE'));
  const noTurn=buildActivity(buildTimeline([message]),{decisionWaits,round:1});
  assert.equal(lane(noTurn,'decision').length,0);
});

test('large workloads preserve distinct calls and bounded union totals', () => {
  const calls=Array.from({length:50000},(_,i)=>op('op'+i,'read_file',i,i+3));
  const a=buildActivity(timeline(calls));
  assert.equal(lane(a,'read').length,50000);
  assert.equal(a.timedMs,50002);
  assert.equal(a.unmeasuredMs,0);
});

test('a timer records elapsed waiting separately from explicit idle time', () => {
  const a=buildActivity(timeline([op('s','other',60,68,'sleep')]));
  assert.equal(coverageMs(lane(a,'sleep')),8);
  assert.equal(lane(a,'idle').length,0);
  assert.equal(a.unmeasuredMs,92);
});

test('elapsed response and embedded work share one clock and one provider report', () => {
  const response = row('response','model',5,95,{action:'response_elapsed',
    usage:{input:72,cached:40,output:20,reasoning:5,total:92}});
  const input = timeline([
    response, structuredClone(response),
    row('waiting','model',5,17,{action:'model_wait',usage:{total:92}}),
    row('stream','model',17,55,{action:'streaming',usage:{total:92}}),
    row('cli','tool',45,80,{tool:'exec_command',detail:{name:'bash',commands:['ls','cd','npm run dev']}}),
  ]);
  const a = buildActivity(input);
  assert.equal(input.models,1);
  assert.equal(input.measured,1);
  assert.deepEqual(input.usage,{input:72,cached:40,output:20,reasoning:5,total:92});
  assert.equal(coverageMs(lane(a,'model_wait')),12);
  assert.equal(coverageMs(lane(a,'response_elapsed')),90);
  assert.equal(lane(a,'command')[0].row.usage.total,null);
  assert.equal(a.timedMs,90);
  assert.equal(a.unmeasuredMs,10);
});

test('shows the code runner and exact handoff separately from its nested command and response',()=>{
  const input=timeline([
    row('wrapper','tool',5,30,{tool:'other',detail:{name:'functions.exec'}}),
    row('native','tool',10,40,{tool:'exec_command',detail:{name:'exec_command',commands:['ls']}}),
    row('next','model',30,50,{action:'tool_to_response',usage:{total:100}}),
    row('response','model',50,90,{action:'response_elapsed',usage:{total:100}}),
  ]);
  const activity=buildActivity(input);
  assert.equal(lane(activity,'runner').length,1);
  assert.equal(lane(activity,'command').length,1);
  assert.equal(coverageMs(lane(activity,'tool_to_response')),20);
  assert.equal(activity.timedMs,85);
  assert.equal(input.measured,1);
  assert.equal(input.usage.total,100);
});
