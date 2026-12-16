import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutBranches, layoutForest } from '../src/index.mjs';

test('empty scope yields no nodes, counts, or references to absent tasks', () => {
  assert.deepEqual(layoutForest([], [{ from: 'x', to: 'y', type: 'dependency' }]), {
    roots: [], nodes: [], hierarchy: [], references: [],
    counts: { total: 0, completed: 0, active: 0, blocked: 0, planned: 0, unclassified: 0 },
  });
});

test('stable preorder and coordinates across input permutations, with independent trees', () => {
  const tasks = Object.freeze([
    { id: 'B', completed: false, session_count: 2, presence: 'live', progress: 1 },
    { id: 'A2', parent_id: 'A', status: 'blocked' },
    { id: 'A', completed: true, title: 'Root' },
    { id: 'A11', parent_id: 'A1', status: 'planned' },
    { id: 'A1', parent_id: 'A', status: 'active' },
  ].map(Object.freeze));
  const forest = layoutForest(tasks);
  assert.deepEqual(forest, layoutForest([...tasks].reverse()));
  assert.deepEqual(forest.roots, ['A', 'B']);
  assert.deepEqual(forest.nodes.map(({ id, depth, x, y, status }) => [id, depth, x, y, status]), [
    ['A', 0, 0.5, 2, 'completed'], ['A1', 1, 0, 1, 'active'], ['A11', 2, 0, 0, 'planned'],
    ['A2', 1, 1, 1, 'blocked'], ['B', 0, 3, 3, 'unclassified'],
  ]);
  assert.deepEqual(forest.hierarchy, [
    { from: 'A', to: 'A1', type: 'parent' }, { from: 'A1', to: 'A11', type: 'parent' },
    { from: 'A', to: 'A2', type: 'parent' },
  ]);
  assert.deepEqual(forest.counts, { total: 5, completed: 1, active: 1, blocked: 1, planned: 1, unclassified: 1 });
});

test('references can share a source, span trees, and cycle without affecting traversal', () => {
  const root = { id: 'root', title: 'One source', completed: true };
  const tasks = [root, { id: 'left' }, { id: 'right' }, { ...root, project: 'elsewhere' }];
  const edges = [
    { from: 'left', to: 'root', type: 'source_session' },
    { from: 'root', to: 'right', type: 'dependency' },
    { from: 'root', to: 'left', type: 'inherited_brief', revision: 1 },
    { from: 'root', to: 'left', type: 'cited_decision', revision: 3 },
    { from: 'root', to: 'left', type: 'cited_decision', revision: 2 },
  ];
  const forest = layoutForest(tasks, [...edges, { ...edges[1], revision: null }]);
  assert.deepEqual(forest, layoutForest([...tasks].reverse(), [...edges].reverse()));
  assert.equal(forest.counts.completed, 1);
  assert.equal(forest.counts.total, 3);
  assert.deepEqual(forest.nodes, layoutForest(tasks).nodes);
  assert.deepEqual(forest.hierarchy, []);
  assert.deepEqual(forest.references, [
    { ...edges[0], revision: null }, edges[4], edges[3], edges[2], { ...edges[1], revision: null },
  ]);
});

test('approved task bridges keep their direction and do not join separate roots', () => {
  const tasks = [{ id: 'a' }, { id: 'b' }, { id: 'child', parent_id: 'a' }];
  const bridge = { from: 'b', to: 'child', type: 'task_bridge', revision: null };
  const reverse = { ...bridge, from: 'child', to: 'b' };
  for (const layout of [layoutForest, layoutBranches]) {
    const graph = layout(tasks, [bridge, reverse, bridge, { ...bridge, from: 'hidden' }]);
    assert.deepEqual(graph.references, [bridge, reverse]);
    assert.deepEqual(graph.roots, ['a', 'b']);
    assert.deepEqual(graph.nodes, layout(tasks).nodes);
    assert.deepEqual(graph.hierarchy, layout(tasks).hierarchy);
    assert.deepEqual(layout(tasks.slice(0, 2), [bridge]).references, []);
  }
});

test('a withdrawn parent or target leaves no dangling ID, private label, preview or count', () => {
  const tasks = [
    { id: 'visible', title: 'Public title', parent_id: 'withheld', parent_title: 'withheld',
      subtask_count: 150, preview: 'withheld', description: 'withheld' },
    { id: 'other' },
  ];
  const edges = [
    { from: 'withheld', to: 'visible', type: 'cited_decision', revision: 42 },
    { from: 'visible', to: 'withheld', type: 'dependency' },
    { from: 'visible', to: 'other', type: 'dependency', label: 'withheld' },
  ];
  const actual = layoutForest(tasks, edges);
  const expected = layoutForest([{ id: 'visible', title: 'Public title' }, { id: 'other' }],
    [{ from: 'visible', to: 'other', type: 'dependency' }]);
  assert.deepEqual(actual, expected);
  assert.doesNotMatch(JSON.stringify(actual), /withheld/);
});

test('a reopened task only becomes active with an explicit signal', () => {
  const task = { id: 'root', completed: true, status: 'active' };
  const before = layoutForest([task]);
  assert.equal(before.nodes[0].status, 'completed');
  const after = layoutForest([{ ...task, completed: false }]);
  assert.equal(after.nodes[0].status, 'active');
  assert.equal(after.counts.completed, 0);
  assert.equal(before.counts.completed, 1);
  assert.equal(layoutForest([{ id: 'root', completed: false }]).nodes[0].status, 'unclassified');
});

test('ancestors in the same band never overlap across an intervening band', () => {
  const { nodes } = layoutForest([
    { id: '__proto__', status: 'active' },
    { id: 'constructor', parent_id: '__proto__', status: 'planned' },
    { id: 'child', parent_id: 'constructor', status: 'blocked' },
  ]);
  assert.deepEqual(nodes.map(node => node.y), [2, 0, 1]);
});

test('bad projections, conflicting IDs and hierarchy cycles fail without partial results', () => {
  for (const tasks of [
    null, [null], [{ id: ' ' }], [{ id: 'x', title: 7 }], [{ id: 'x', parent_id: false }],
    [{ id: 'x', completed: 'false' }], [{ id: 'x', completed: false, status: 'completed' }],
    [{ id: 'x', status: 'live' }], [{ id: 'x' }, { id: 'x', title: 'another' }],
    [{ id: 'x', parent_id: 'x' }],
    [{ id: 'ok' }, { id: 'x', parent_id: 'y' }, { id: 'y', parent_id: 'x' }],
  ]) assert.throws(() => layoutForest(tasks), TypeError);
  const visible = [{ id: 'a' }, { id: 'b' }];
  for (const edge of [null, {}, { from: 'a', to: 'b', type: 'similarity' },
    { from: 'a', to: 'b', type: 'dependency', revision: 0 },
    { from: 'a', to: 'b', type: 'dependency', revision: 1.5 }]) {
    assert.throws(() => layoutForest(visible, [edge]), TypeError);
  }
});

test('a 25,000-task chain is iterative and retains all parent relationships', () => {
  const tasks = Array.from({ length: 25000 }, (_, i) => ({
    id: String(i), parent_id: i ? String(i - 1) : null, completed: true,
  }));
  const result = layoutForest(tasks);
  assert.equal(result.hierarchy.length, tasks.length - 1);
  assert.equal(result.counts.completed, tasks.length);
  assert.equal(result.nodes[0].y, tasks.length - 1);
  assert.equal(result.nodes.at(-1).depth, tasks.length - 1);
  assert.equal(result.nodes.at(-1).y, 0);
});

test('large mixed forest assigns a distinct point to every task', () => {
  const tasks = [];
  for (let i = 0; i < 200; i++) {
    tasks.push({ id: String(i), completed: true });
    for (let j = 0; j < 50; j++) {
      tasks.push({ id: i + '/' + j, parent_id: String(i), status: j % 2 ? 'active' : 'planned' });
    }
  }
  const result = layoutForest(tasks);
  assert.equal(result.roots.length, 200);
  assert.equal(new Set(result.nodes.map(node => node.x + ',' + node.y)).size, tasks.length);
});
