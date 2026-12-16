import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutBranches as rootExport, layoutForest } from '@contextshare/contextstats';
import { layoutBranches } from '@contextshare/contextstats/branches';

// Check every occupied row in preorder. Its complete tree must take exactly
// as many columns as its widest row, even when the branches change sides.
function checkGrid({ nodes }) {
  let right = -2;
  for (let i = 0; i < nodes.length;) {
    const root = nodes[i];
    assert.equal(root.depth, 0);
    assert.equal(root.y, 0);
    const rows = new Map();
    let min = Infinity, max = -Infinity, width = 0;
    do {
      const { x, y, status, depth } = nodes[i++];
      assert.ok(Number.isInteger(2 * x));
      assert.equal(y, !depth ? 0 : status === 'completed' ? depth : -depth);
      const row = rows.get(y) ?? { x: -Infinity, count: 0 };
      assert.ok(x - row.x >= 1);
      row.x = x;
      width = Math.max(width, ++row.count);
      rows.set(y, row);
      min = Math.min(min, x);
      max = Math.max(max, x);
    } while (i < nodes.length && nodes[i].depth);
    assert.equal(root.x, (min + max) / 2);
    assert.equal(min, right + 2);
    assert.equal(max - min + 1, width);
    right = max;
  }
}

test('root and subpath expose the same stateless layout, including an empty snapshot', () => {
  assert.equal(rootExport, layoutBranches);
  assert.deepEqual(layoutBranches([]), layoutForest([]));
  const tasks = [{ id: 'one' }, { id: 'two', completed: true }];
  const prior = layoutBranches(tasks);
  prior.nodes[0].title = 'edited copy';
  prior.roots.pop();
  const next = layoutBranches(tasks);
  assert.equal(next.nodes[0].title, '');
  assert.deepEqual(next.roots, ['one', 'two']);
  checkGrid(next);
});

test('centers mixed siblings on both sides and follows the current status of each descendant', () => {
  const tasks = Object.freeze([
    { id: 'root', completed: true, status: 'active' },
    { id: 'A', parent_id: 'root', status: 'planned' },
    { id: 'B', parent_id: 'root', completed: true },
    { id: 'B1', parent_id: 'B', completed: false, status: 'active' },
    { id: 'B11', parent_id: 'B1', completed: true },
    { id: 'B111', parent_id: 'B11', completed: false },
    { id: 'C', parent_id: 'root', status: 'blocked' },
    { id: 'D', parent_id: 'root', status: 'completed' },
    { id: 'E', parent_id: 'root' },
    { id: 'z', parent_id: 'not-in-scope' },
  ].map(Object.freeze));
  const result = layoutBranches(tasks);
  assert.deepEqual(result, layoutBranches([...tasks].reverse()));
  assert.deepEqual(result.nodes.map(({ id, x, y }) => [id, x, y]), [
    ['root', 1, 0], ['A', 0, -1], ['B', 0.5, 1], ['B1', 0.5, -2],
    ['B11', 0.5, 3], ['B111', 0.5, -4], ['C', 1, -1], ['D', 1.5, 1],
    ['E', 2, -1], ['z', 4, 0],
  ]);
  const projection = layout => ({ ...layout, nodes: layout.nodes.map(({ x, y, ...fields }) => fields) });
  assert.deepEqual(projection(result), projection(layoutForest(tasks)));
  checkGrid(result);
});

test('keeps sparse descendants aligned and resolves opposing parent positions in preorder', () => {
  const result = layoutBranches([
    { id: 'root' },
    ...['A','B','C','D','E','F'].map(id => ({ id, parent_id: 'root', completed: id >= 'E' })),
    { id: 'C1', parent_id: 'C' }, { id: 'E1', parent_id: 'E' },
    { id: 'A1', parent_id: 'A', completed: true },
  ]);
  const x = new Map(result.nodes.map(node => [node.id, node.x]));
  assert.equal(x.get('A1'), x.get('A'));
  assert.deepEqual(['C','E','C1','E1'].map(id => x.get(id)), [2, 1, 1, 2]);
  checkGrid(result);
});

test('both layouts collapse undirected links, preserve directed types and discard hidden metadata', () => {
  const tasks = [{ id: 'a', parent_id: 'hidden', parent_title: 'hidden' }, { id: 'b' },
    { id: 'a', parent_id: null, preview: 'hidden' }];
  const link = { from: 'b', to: 'a', type: 'linked_session' };
  const references = [
    { ...link, title: 'hidden', session_id: 'hidden' }, { ...link, from: 'a', to: 'b', revision: null },
    { ...link, revision: 2 }, { ...link, revision: 2 }, { ...link, from: 'hidden' },
    { ...link, type: 'dependency' }, { from: 'a', to: 'b', type: 'dependency' },
    { from: 'b', to: 'hidden', type: 'cited_decision', revision: 99 },
  ];
  for (const layout of [layoutForest, layoutBranches]) {
    const result = layout(tasks, references);
    assert.equal(result.counts.total, 2);
    assert.equal(result.hierarchy.length, 0);
    assert.deepEqual(result, layout([...tasks].reverse(), [...references].reverse()));
    assert.deepEqual(result.nodes, layout(tasks).nodes);
    assert.deepEqual(result.references, [
      { from: 'a', to: 'b', type: 'dependency', revision: null },
      { from: 'a', to: 'b', type: 'linked_session', revision: null },
      { from: 'a', to: 'b', type: 'linked_session', revision: 2 },
      { from: 'b', to: 'a', type: 'dependency', revision: null },
    ]);
    assert.doesNotMatch(JSON.stringify(result), /hidden/);
    assert.throws(() => layout(tasks, [{ ...link, revision: -1 }]), TypeError);
  }
});

test('rejects conflicting visible rows, malformed references and cycles, including disconnected cycles', () => {
  const a = { id: 'a' };
  for (const tasks of [
    null, [null], [{ id: ' ' }], [a, { ...a, completed: true }],
    [a, { id: 'b', completed: false, status: 'completed' }],
    [{ id: 'a', parent_id: 'a' }],
    [a, { id: 'b', parent_id: 'c' }, { id: 'c', parent_id: 'b' }],
  ]) assert.throws(() => layoutBranches(tasks), TypeError);
  assert.throws(() => layoutBranches([a], [{ from: 'a', to: 'a', type: 'implicit' }]), TypeError);
});

test('a 25,000-task alternating chain occupies a single column without recursion', () => {
  const tasks = Array.from({ length: 25000 }, (_, i) => ({
    id: String(i), parent_id: i ? String(i - 1) : null, completed: i % 2 === 0,
  }));
  const result = layoutBranches(tasks);
  assert.equal(result.hierarchy.length, 24999);
  assert.equal(result.nodes.at(-1).y, -24999);
  assert.ok(result.nodes.every(node => node.x === 0));
  checkGrid(result);
});

test('wide mixed rows and many irregular trees stay compact and collision-free', () => {
  const tasks = [{ id: 'fan' }];
  for (let i = 0; i < 10000; i++) {
    tasks.push({ id: 'leaf' + i, parent_id: 'fan', completed: i % 2 === 0 });
  }
  for (let tree = 0; tree < 100; tree++) {
    const prefix = 'tree' + tree + '/';
    for (let i = 0; i < 120; i++) {
      tasks.push({ id: prefix + i, parent_id: i ? prefix + Math.floor((i - 1) / 3) : null,
        completed: (i * 13 + tree) % 5 < 2 });
    }
  }
  const result = layoutBranches(tasks);
  assert.equal(result.roots.length, 101);
  assert.equal(result.nodes.length, tasks.length);
  assert.equal(result.nodes[0].x, 2499.5);
  checkGrid(result);
});
