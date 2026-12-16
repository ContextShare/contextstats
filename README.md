# @contextshare/contextstats

Version 0.3.0 builds task forests and session timelines. It runs offline as
JavaScript ESM with no dependencies.

## Session timeline

```js
import { buildTimeline } from '@contextshare/contextstats/timeline';

const timeline = buildTimeline(
  [{id:'m1', ordinal:1, role:'user', providerTimestamp:'2026-01-01T12:00:00Z'}],
  [{key:'a', kind:'model', message_id:'m1', sequence:2, state:'complete',
    start_ms:1767268800100, end_ms:1767268800950, usage:{input:120,cached:60,output:14}}]
);
// The model row points to m1. The request used 134 tokens, including 60 cached.
```

Supply a single authorized session and its visible, deduplicated events.
The [types](src/timeline.d.mts) specify every field. Each event points to a
message for navigation. A tool or model row linked to a user message does
not add its tokens to that message. Round totals count each reported leaf
once. Cached input and reasoning output are already included in their parent
counts. Missing measurements stay `null`, including durations of point events.

`elapsedMs` spans the earliest and latest measurements. `activeMs` counts the
union of measured turn intervals, so overlap and time between turns are never
added twice. Earlier records without explicit turn boundaries group by user
prompt for display only. The projection does not retain prompts, tool
arguments, outputs, paths or URLs. It ignores events with missing anchors.

## Activity by action

Pass a timeline to `buildActivity(timeline, {round, decisionWaits})`.
Omit `round` for the whole session. Pass only authorized decision intervals,
with numeric `start_ms` and `end_ms` and no identifying fields. These
intervals have no message association. A turn view only shows the portion
inside its measured boundaries.

`coverageMs(events, range)` counts overlapping intervals once within the
millisecond range `[start, end]`. `inRange(event, range)` selects intersecting
spans and includes point markers on the boundaries. The session and turn
summaries keep token totals intact when the visible range changes.
Turn envelopes and usage timestamps do not explain how the time was spent.
Gaps are unmeasured unless the source explicitly marked idle time.
Events without timestamps remain available for inspection outside the time axis.

## Task forest

```js
import { layoutForest } from '@contextshare/contextstats';

const forest = layoutForest([
  { id: 'a', title: 'Record sessions', completed: true },
  { id: 'b', title: 'Review choices', parent_id: 'a', status: 'active' },
  { id: 'c', title: 'Export reports', status: 'planned' },
], [
  { from: 'b', to: 'c', type: 'cited_decision', revision: 2 },
]);

console.log(forest.roots); // ['a', 'c']
console.log(forest.counts.total); // 3
```

## API

`layoutForest(tasks, references = [])` takes two arrays. Supply a fresh,
server-authorized snapshot for one scope. The caller must filter every task,
title, relationship and revision before passing it here. The function cannot
determine who can see a task. It never reads a database or changes tasks.

- A task has a nonblank string `id`, optional string `title` (default empty)
  and optional `parent_id` (string or null). An absent parent yields a root.
  Each ID counts once. Conflicting visible rows for one ID fail.
- Optional `completed: true` takes priority over `status`. Status can be
  `completed`, `active`, `blocked`, `planned` or `unclassified`. Missing or
  null status defaults to `unclassified`. A reopened task needs an explicit
  current status. `completed: false` conflicts with `status: 'completed'`.
- Each reference connects a source task `from` to a consumer task `to` and
  has a `type` of `inherited_brief`, `cited_decision`, `source_session` or
  `dependency`. Optional `revision` is a positive safe integer or null.
  References to absent endpoints disappear. Identical edges collapse.
  Different types and revisions remain distinct. Reference cycles are safe.

The result has root IDs in `roots`, a flat preorder `nodes` array,
parent-to-child `hierarchy` edges with type `parent`, sorted `references`,
and `counts` by status plus `total`. Each node contains only `id`, `title`,
`parent_id`, `status`, `depth`, `x` and `y`. Roots and siblings use string
ID order. Depth starts at zero. In grid units, x increases rightward with
parents centered over leaves. Y increases downward through planned, current
(active and blocked), completed and unclassified bands. Scale the points
for your labels. Render titles as plain text.

Malformed tasks, parent cycles and invalid visible edges throw `TypeError`.
Traversal is iterative. For N tasks and E edges, allow O(N log N + E log E)
time and O(N + E) memory. Bound the snapshot upstream. Recompute on access
changes. Forest counts describe only this input and cannot replace personal
profile statistics.

## Offline checks

With Node.js 22, run `node --test` from this directory. No installation,
account or network connection is needed.

The design follows the pinned [Stats proposal](https://github.com/ContextShare/contextshare/blob/9b1037404875e1553bf2bfd9dd07302c06ead25f/docs/components/stats.md),
[task fields](https://github.com/ContextShare/contextshare/blob/9b1037404875e1553bf2bfd9dd07302c06ead25f/src/lib/task-types.ts)
and [profile scope](https://github.com/ContextShare/contextshare/blob/9b1037404875e1553bf2bfd9dd07302c06ead25f/src/app/api/v1/profile/route.ts).
