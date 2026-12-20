import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline } from '../src/index.mjs';
import { buildTimeline as direct } from '../src/timeline.mjs';

const t = Date.parse('2026-01-01T12:00:00.000Z');
const msg = (n,role = 'user') => ({id:'m'+n,ordinal:n,role,
  providerTimestamp:new Date(t+n*100).toISOString(),content:'SECRET transcript'});
const op = (key,kind,n,fields={}) => ({
  key,kind,message_id:'m'+n,sequence:n,state:'complete',...fields,
});
const round = (n,start,end) => op('r'+n,'round',n,{round_key:'r'+n,start_ms:t+start,end_ms:t+end});
const blanks = {input:null,output:null,cached:null,reasoning:null,total:null};

test('empty sessions and a single point are different from a measured zero', () => {
  assert.equal(buildTimeline,direct);
  const empty = buildTimeline([],[]);
  assert.deepEqual(empty.rows,[]);
  assert.deepEqual(empty.usage,blanks);
  assert.equal(empty.elapsedMs,null);
  assert.equal(buildTimeline([msg(1)]).elapsedMs,null);
  const zero = buildTimeline([msg(1)],[round(1,100,100)]);
  assert.equal(zero.activeMs,0);
  assert.equal(zero.elapsedMs,0);
});

test('sorts legacy messages without assuming a duration or inferring token counts', () => {
  const previous = {id:'m1',ordinal:1,role:'user',observed_at:new Date(t).toISOString()};
  const transcript = [msg(3),msg(2,'assistant'),previous];
  const before = structuredClone(transcript);
  const out = buildTimeline(transcript);
  assert.deepEqual(out.rows.map(r=>[r.kind,r.round,r.ordinal]),[
    ['round',1,1],['message',1,1],['message',1,2],['round',2,3],['message',2,3],
  ]);
  assert.deepEqual(transcript,before);
  assert.equal(out.rows[1].timeSource,'observed');
  assert.equal(out.rows[2].timeSource,'provider');
  assert.equal(out.elapsedMs,300);
  assert.equal(out.activeMs,null);
  assert.ok(out.rows.every(r => r.durationMs===null && r.usage.total===null));
});

test('the sum of measured rounds excludes gaps and overlapping spans', () => {
  const out = buildTimeline([msg(1),msg(2),msg(3)],[
    round(1,0,500),round(2,300,600), round(3,800,1000),
    op('a','tool',1,{tool:'exec_command',start_ms:t+12,end_ms:t+202}),
    op('b','tool',1,{tool:'apply_patch',start_ms:t+22,end_ms:t+205}),
  ]);
  assert.equal(out.activeMs,800);
  assert.equal(out.elapsedMs,1000);
  assert.equal(out.rounds,3);
  assert.equal(out.tools,2);
  assert.equal(out.rows.find(r=>r.tool==='apply_patch').durationMs,183);
});

test('attributes usage to messages or requests exactly once without double-counting cached or reasoning tokens', () => {
  const first = op('usage','model',1,{round_key:'r1',start_ms:t+105,usage:{input:100,output:20,cached:80,reasoning:4}});
  const second = op('response','message',2,{round_key:'r1',end_ms:t+200,duration_ms:75,usage:{input:15,output:5,total:20}});
  const out = buildTimeline([msg(1),msg(2,'assistant')],[first,round(1,0,500),second,structuredClone(first)]);
  assert.equal(out.models,1);
  assert.deepEqual(out.usage,{input:115,output:25,total:140,cached:80,reasoning:4});
  assert.equal(out.measured,2);
  assert.equal(out.rows[0].usage.total,140);
  assert.equal(out.rows.find(r=>r.kind==='message' && r.messageId==='m1').usage.total,null);
  const answer = out.rows.find(r=>r.kind==='message' && r.messageId==='m2');
  assert.equal(answer.startMs,t+125);
  assert.equal(answer.durationMs,75);
  assert.equal(answer.usage.total,20);
});

test('preserves zeros and rejects inconsistent usage or untrusted tool labels', () => {
  const result = buildTimeline([msg(1)],[
    op('a','message',1,{usage:{input:0,output:0,cached:0}}),
    op('b','model',1,{usage:{input:10,output:4,total:46}}),
    op('c','model',1,{usage:{cached:9,input:7}}),
    op('d','tool',1,{tool:'SECRET arguments',output:'SECRET output',usage:{input:20}}),
    op('e','model',2,{usage:{input:999}}),
  ]);
  assert.equal(result.measured,1);
  assert.equal(result.usage.total,0);
  assert.equal(result.usage.cached,0);
  assert.equal(result.usage.reasoning,null);
  assert.equal(result.rows.find(r=>r.kind==='tool').tool,'other');
  assert.ok(!JSON.stringify(result).includes('SECRET'));
  assert.equal(result.models,2);
});

test('does not substitute the next prompt for a missing stop or assign a clock to an untimed operation', () => {
  const out = buildTimeline([msg(1),msg(2)],[
    op('r1','round',1,{state:'running',start_ms:t}),
    op('a','tool',1,{state:'running',tool:'web',start_ms:t+130}),
    op('b','model',1,{duration_ms:25,usage:{total:3}}),
  ]);
  assert.equal(out.activeMs,null);
  assert.equal(out.rows.find(r=>r.tool==='web').endMs,null);
  assert.equal(out.rows.find(r=>r.kind==='model').startMs,null);
  assert.equal(out.usage.total,3);
  assert.equal(out.usage.input,null);
});

test('explicit user and response events share a turn regardless of incoming order', () => {
  const messages = [msg(1),msg(2),msg(3,'assistant')];
  const events = [round(1,0,1000),
    op('u1','message',1,{round_key:'r1'}),op('u2','message',2,{round_key:'r1'}),
    op('u3','message',3,{round_key:'r1'}),
    op('call','tool',2,{round_key:'r1',tool:'read_file',start_ms:t+240,duration_ms:15}),
  ];
  const timeline=buildTimeline(messages,events);
  assert.equal(timeline.rounds,1);
  assert.equal(timeline.rows.find(r=>r.tool==='read_file').messageId,'m2');
  assert.deepEqual(buildTimeline(messages.reverse(),events.reverse()),timeline);
});

test('large sessions stay navigable with stable keys and no input mutation', () => {
  const messages=Array.from({length:10000},(_,i)=>msg(i,i%2?'assistant':'user'));
  const timeline=buildTimeline(messages);
  assert.equal(timeline.rounds,5000);
  assert.equal(timeline.messages,10000);
  assert.equal(new Set(timeline.rows.map(r=>r.key)).size,15000);
  assert.throws(()=>buildTimeline([msg(1),msg(1)]));
});

test('projects bounded command and web fields without retaining raw arguments, results or query text', () => {
  const detail = {name:'exec_command',commands:['python -m pytest','npm run dev'],output:'SECRET'};
  const url = 'https://docs.example.org/guide';
  const out = buildTimeline([msg(1)],[
    op('run','tool',1,{tool:'exec_command',detail}),
    op('web','tool',1,{tool:'web',detail:{name:'web.open_page',sources:[url],query:'SECRET'}}),
    op('private','tool',1,{tool:'web',detail:{name:'web.search',sources:[url+'?q=SECRET']}}),
    op('raw','tool',1,{tool:'exec_command',detail:{name:'bash',commands:['echo $SECRET']}}),
    op('unrelated','model',1,{detail:{name:'read_file'}}),
  ]);
  detail.commands.length=0;
  const value = key => out.rows.find(r=>r.key===key)?.detail;
  assert.deepEqual(value('tool:run'),{name:'exec_command',commands:['python -m pytest','npm run dev']});
  assert.deepEqual(value('tool:web'),{name:'web.open_page',sources:[url]});
  assert.deepEqual(value('tool:private'),{name:'web.search'});
  assert.deepEqual(value('tool:raw'),{name:'bash'});
  assert.equal(value('model:unrelated'),undefined);
  assert.ok(!JSON.stringify(out).includes('SECRET'));
});
