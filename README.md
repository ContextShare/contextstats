# @contextshare/contextstats

Stats owns the task forest, timelines, session charts, reports and measurement API.

## ContextShare integration

The full application imports the reviewed [host sources](src/host) and their
tests from the versioned package. The core build verifies every destination
and checksum before compiling. Host modules run inside the authenticated
application with its existing database, authorization and audit boundaries.
The plain build excludes these modules. Host integration requires core
`>=0.4.98 <0.5.0` for the shared CDK touch cards and table controls.

The original implementation and history through
[core 0.4.51](https://github.com/ContextShare/contextshare/tree/2b4b28f)
remain available for comparison. Make feature changes in this repository.
Jenkins checks the library after a push. The core integration suite runs
the packaged host tests against a disposable database.

## Library entry point

The library builds task forests, branch layouts and session timelines. It runs offline as
JavaScript ESM with no dependencies.

## Session analytics

Stats uses the available window width. Under **Session analytics**, choose
the last 7, 30 or 90 days. Select **Compare sessions** to jump directly
to the table or cards.

Hover, focus or tap an information icon to see the definition of a measurement.
Escape, a second tap or a click outside dismisses it. The session activity
labels and timeline lane names also explain their measurements. The timeline
help beside the zoom controls explains the marks and keyboard controls.

On desktop, drag a column separator in **Compare sessions** or focus the
separator and use the left and right arrow keys. Double-click it or press
Home to reset that column. This uses the same controls as Projects. The
browser retains widths by column so changing the sort or page keeps them.
Choose a measurement heading to rank sessions. The arrow marks the current
ranking. The information button explains the measurement without sorting.

On narrow screens each session appears as a card. Tap a measurement to
read its definition and see any reported breakdown. A recorded zero stays
visible. Missing measurements stay off the card. Tap **Remote context**
to reveal the link to retrieval history. The timeline icon opens the
session timeline and the chevron expands **Details**. Paging buttons and the
daily chart arrows use the same 44-pixel minimum on narrow screens.

Session totals, search, the task forest and recording checks all verify
which message a measurement describes. An imported key can supply a
missing message key only when the session and message both match.
An existing message key takes precedence.

## Context retrieval

**Compare sessions** opens with the largest reported model input first.
Sessions missing input counts follow by remote response size, then total
tokens and recent activity. **Only measured** hides sessions missing the
selected value and keeps recorded zeros. Sorting by **Remote context**
enables this filter and ranks response bytes over the selected dates.
On desktop, open a size to see retrieval history. The separate **Remote context**
report also ranks receiving sessions with no recent messages. The report respects current
ownership, including the owner of the task at the time of each request.
Open **Details** for timing, tools, retries and recording checks. Sorting
by one of these measurements brings it into the table. The failure column
appears when the page has a failure or when sorting by failures.

The host uses the private receipt table when available. A read, a rendered
prompt and a usefulness rating represent different evidence. An automatic
read counts toward rendered prompts only if the plugin included some task
definition, history or rule text. Expand a request to see which sections
were included. Older measurements retain their recorded sizes. Missing receipts
and ratings remain unknown.

## Task forest and connected channels

The forest starts at the most recently active task. A working session
takes priority, followed by the latest recording activity and then edits
to the task. The recordings table uses the shared CDK to select tasks,
review eligible recordings, claim or restore them, and report each result.
The operation adapter checks each task again before it changes a link.

An enabled direct OpenClaw conversation can submit tool timings and token
usage together with new messages. The server verifies the linked account,
consent and message indices before saving measurements. Missing counters
remain unknown. Enabling Stats never imports older turns.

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
prompt for display only. The projection excludes prompts, raw tool inputs, command arguments,
outputs and file paths. It ignores events with missing anchors.

The host verifies a fixed vocabulary of names and command labels and shows
up to four sanitized public source links per web operation. URLs come from
structured tool metadata. Stored sources survive a replay without live
metadata. The event list offers command, web, response and token filters.
A tool can run inside a measured response. Timing totals use the union
of intervals. The interval from a tool result to the next response signal
includes any scheduling delay and is distinct from measured first-token
latency. A timestamp without a second boundary stays a point.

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

## Task branches

```js
import { layoutBranches } from '@contextshare/contextstats/branches';

const tree = layoutBranches([
  { id: 'main', title: 'Publish the report' },
  { id: 'draft', parent_id: 'main', completed: true },
  { id: 'edit', parent_id: 'draft', completed: false },
  { id: 'review', parent_id: 'main', status: 'active' },
], [
  { from: 'review', to: 'edit', type: 'linked_session' },
]);

console.log(tree.nodes.map(({ id, x, y }) => [id, x, y]));
// [['main', 0, 0], ['draft', 0, 1], ['edit', 0, -2], ['review', 0, -1]]
```

`layoutBranches` is also available from the package root. It accepts the
same task and reference arrays as `layoutForest` and an optional third
argument for compact branches. Both return the same [fields](src/branches.d.mts).
The default branch layout keeps whole rows for each generation.

- Every root sits on `y = 0`, regardless of its status. Each other node
  uses `y = depth` when complete and `y = -depth` otherwise. A reopened
  child therefore appears above the baseline even under a finished parent.
- Within each tree, each row follows preorder and neighboring positions are
  at least one grid cell apart. Upper and lower rows share columns. Each
  tree uses exactly the width of its busiest row, with the root centered
  over that span and an empty column before the next tree.
- Positions can use half columns to center siblings. Scale the coordinates
  by the card size plus a gap, and offset the vertical origin to allow for
  negative rows. Use `hierarchy` for ancestry. A link can cross the baseline
  and pass multiple rows, so route lines around occupied cells.

### Compact branches

```js
const compact = layoutBranches([
  { id: 'root' },
  { id: 'a', parent_id: 'root', round_count: 90 },
  { id: 'b', parent_id: 'root', round_count: 10 },
  { id: 'c', parent_id: 'a', round_count: 0 },
], [], { compact: true });
// Signed heights in preorder are 0, -1.9, -3 and -1.1.
```

Each depth `d` uses distances from `2d - 1` through `2d` on its side of
the baseline. A recorded round adds 0.01 units up to 100 rounds. Equal
heights stagger by up to 0.12 units while preserving the order of distinct
heights. The next generation starts at least one full unit farther out.

Supply a nonnegative safe integer for `round_count`, or omit it or use
`null` for unmeasured tasks. These tasks alternate positions in stable
preorder. Keep the source measurement for display. The output carries
coordinates only and adds no measurement fields.

Scale each cell to 56 × 104 pixels for 24px points and 196px root cards.
Roots stay at least four columns apart. Neighbors with enough vertical
clearance use half a column, keeping room for 48px touch targets at 100%
zoom. Leave extra space for any expanded labels in the renderer.

## Task layout API

Both `layoutForest(tasks, references = [])` and
`layoutBranches(tasks, references = [])` take two arrays. Supply a fresh,
server-authorized snapshot for one scope. The caller must filter every task,
title, relationship and revision before passing it here. The function cannot
determine who can see a task. It never reads a database or changes tasks.

- A task has a nonblank string `id`, optional string `title` (default empty)
  and optional `parent_id` (string or null). An absent parent yields a root.
  Each ID counts once. Conflicting visible rows for one ID fail.
- Optional `completed: true` takes priority over `status`. Status can be
  `completed`, `active`, `blocked`, `planned` or `unclassified`. Missing or
  null status defaults to `unclassified`. Supply the current status for a
  reopened task or leave it unclassified. `completed: false` conflicts with
  `status: 'completed'`.
- Directed references connect a source task `from` to a consumer task `to`.
  Their `type` is `inherited_brief`, `cited_decision`, `source_session`,
  `dependency` or `task_bridge`. Core supplies only current, approved bridges
  from the source to the reader. A bridge indicates permission to request
  history. It provides no evidence of a read and changes no parentage.
  Use `linked_session` for an explicit undirected relationship
  between two visible tasks via their sessions. Supply task IDs only. The
  smaller string ID comes first in the result, so reversed copies collapse.
  The layout never infers links from source content or task names.
- Optional `revision` is a positive safe integer or null.
  References to absent endpoints disappear. Identical edges collapse.
  Different types and revisions remain distinct. Reference cycles are safe.

The result has root IDs in `roots`, a flat preorder `nodes` array,
parent-to-child `hierarchy` edges with type `parent`, sorted `references`,
and `counts` by status plus `total`. Each node contains only `id`, `title`,
`parent_id`, `status`, `depth`, `x` and `y`. Roots and siblings use string
ID order. Depth starts at zero. For `layoutForest`, x increases rightward with
parents centered over leaves. Y increases downward through planned, current
(active and blocked), completed and unclassified bands. Scale the points
for your labels. Render titles as plain text.

Malformed tasks, parent cycles and invalid visible edges throw `TypeError`.
Traversal is iterative. Branch packing adds a linear pass over the projected
nodes. For N tasks and E edges, allow O(N log N + E log E)
time and O(N + E) memory. Bound the snapshot upstream. Recompute on access
changes. Forest counts describe only this input and cannot replace personal
profile statistics.

## Offline checks

Jenkins runs the offline tests on Node.js 22 after a push.

The design follows the pinned [Stats proposal](https://github.com/ContextShare/contextshare/blob/9b1037404875e1553bf2bfd9dd07302c06ead25f/docs/components/stats.md),
[task fields](https://github.com/ContextShare/contextshare/blob/9b1037404875e1553bf2bfd9dd07302c06ead25f/src/lib/task-types.ts)
and [profile scope](https://github.com/ContextShare/contextshare/blob/9b1037404875e1553bf2bfd9dd07302c06ead25f/src/app/api/v1/profile/route.ts).

### Delivery

Jenkins runs the package tests offline and publishes the verified npm archive,
source and SHA-256 manifest to the private Linux worker registry keyed by full
Git commit. A successful job triggers the core integration pipeline through
its Jenkins upstream subscription. The application checks the current main
revision again before deployment. Package publication alone never deploys.

### Shared components

Initialize the pinned [ContextShare CDK](https://github.com/ContextShare/contextsharecdk)
with `git submodule update --init --checkout -- lib` before packaging.
Jenkins runs `ci/verify.sh` on push. The host supplies React and the shared
controls at build time. Standalone library checks need no submodule.
