# @contextshare/contextstats

Version 0.1.0 provides a deterministic task forest for a diagram and its
text outline. It runs offline as JavaScript ESM with no dependencies.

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
