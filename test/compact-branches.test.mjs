import assert from 'node:assert/strict';
import test from 'node:test';
import { layoutBranches } from '@contextshare/contextstats/branches';

const compact = (tasks, references) => layoutBranches(tasks, references, { compact: true });
const child = (id, round_count) => ({ id, parent_id: 'root', round_count });

// Check neighboring nodes in each signed generation across the whole forest.
// Two half-column steps already separate all non-neighbors by at least 56px.
function checkSpacing({ nodes }) {
  const last = new Map();
  for (const node of nodes) {
    const { x, y, depth, status } = node;
    const band = !depth ? 0 : status === 'completed' ? depth : -depth;
    assert.ok(Number.isInteger(4 * x));
    assert.equal(Math.sign(y), Math.sign(band));
    if (depth) {
      assert.ok(Math.abs(y) >= 2 * depth - 1 && Math.abs(y) <= 2 * depth);
    }
    const previous = last.get(band);
    if (previous) {
      const dx = (x - previous.x) * 56;
      const dy = Math.abs(y - previous.y) * 104;
      assert.ok(dx >= (depth ? 28 : 224));
      assert.ok(dx >= 48 || dy >= 48);
    }
    last.set(band, node);
  }
}

test('rounds position unfinished and finished branches on opposite sides with a full generation gap', () => {
  const tasks = Object.freeze([
    { id: 'root', round_count: 700 },
    child('a', 90), child('b', 10),
    { id: 'c', parent_id: 'a', round_count: 0 },
    { ...child('d', 90), completed: true }, { ...child('e', 10), completed: true },
    { id: 'f', parent_id: 'd', round_count: 450, completed: true },
    { id: 'reopened', parent_id: 'f', round_count: 8 },
  ].map(Object.freeze));
  const result = compact(tasks);
  assert.deepEqual(result, compact([...tasks].reverse()));
  assert.deepEqual(result.nodes.map(({ id, y }) => [id, y]), [
    ['root', 0], ['a', -1.9], ['c', -3], ['b', -1.1], ['d', 1.9], ['f', 4], ['reopened', -5.08], ['e', 1.1],
  ]);
  const x = new Map(result.nodes.map(n => [n.id, n.x]));
  assert.equal(x.get('b') - x.get('a'), 0.5);
  assert.equal(x.get('e') - x.get('d'), 0.5);
  assert.equal(x.get('c'), x.get('a'));
  assert.equal(x.get('f'), x.get('d'));
  checkSpacing(result);
});

test('staggering unmeasured siblings cuts the span in half without guessing a round count', () => {
  const tasks = [{ id: 'root' }, ...Array.from({ length: 12 }, (_, i) =>
    i % 2 ? child(String(i), null) : { id: String(i), parent_id: 'root' })];
  const result = compact(tasks);
  const leaves = result.nodes.slice(1);
  assert.ok(new Set(leaves.map(n => n.y)).size >= 3);
  assert.ok(leaves.every(n => !Object.hasOwn(n, 'round_count') && n.y < -1 && n.y > -2));
  assert.equal(leaves.at(-1).x - leaves[0].x, 5.5);
  assert.equal(result.nodes[0].x, 2.75);
  assert.deepEqual(result, compact([...tasks].reverse()));
  checkSpacing(result);
});

test('tied heights vary within their own ranges while preserving the ordering of distinct counts', () => {
  const values = [0, 1, 49, 50, 51, 90, 100];
  const tasks = [{ id: 'root' }, ...values.flatMap(n => [0, 1, 2].map(i => child(n + '/' + i, n)))];
  const result = compact(tasks);
  const y = new Map(result.nodes.map(n => [n.id, Math.abs(n.y)]));
  let max = 0;
  for (const count of values) {
    const positions = [0, 1, 2].map(i => y.get(count + '/' + i));
    assert.equal(positions[0], 1 + count / 100);
    assert.ok(Math.min(...positions) > max);
    assert.ok(new Set(positions).size >= 2);
    max = Math.max(...positions);
  }
  checkSpacing(result);
});

test('compact layout preserves the authorized projection and validates only the measurements it uses', () => {
  const tasks = [{ id: 'root', parent_id: 'hidden' }, child('a', 20), child('a', 20)];
  const edges = [
    { from: 'hidden', to: 'a', type: 'inherited_brief' },
    { from: 'root', to: 'a', type: 'linked_session' },
    { from: 'a', to: 'root', type: 'linked_session' },
  ];
  const projection = layout => ({ ...layout, nodes: layout.nodes.map(({ x, y, ...rest }) => rest) });
  const result = compact(tasks, edges);
  assert.deepEqual(projection(result), projection(layoutBranches(tasks, edges)));
  assert.equal(result.references.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /hidden|round_count/);
  assert.deepEqual(compact([]), layoutBranches([]));
  assert.deepEqual(compact([child('a', null)]), compact([child('a')]));
  assert.throws(() => compact([...tasks, child('a', 21)]), /conflicting round counts/);
  assert.throws(() => compact([...tasks, child('a', null)]), /conflicting round counts/);
  for (const invalid of [-1, 0.25, NaN, Infinity, '10', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => compact([child('a', invalid)]), /round count/);
    assert.deepEqual(layoutBranches([child('a', invalid)]), layoutBranches([child('a')]));
  }
});

test('deep and irregular trees retain root and point clearance across neighboring trees', () => {
  const tasks = Array.from({ length: 25000 }, (_, i) => ({
    id: String(i), parent_id: i ? String(i - 1) : null,
    round_count: i % 2 ? 0 : 100, completed: i % 3 === 0,
  }));
  for (let tree = 0; tree < 70; tree++) {
    const prefix = 'tree-' + tree + '/';
    for (let i = 0; i <= (tree % 5) * 40; i++) {
      tasks.push({ id: prefix + i, parent_id: i ? prefix + Math.floor((i - 1) / 4) : null,
        round_count: i % 3 ? (i * 67 + tree) % 110 : null, completed: (i + tree) % 5 < 3 });
    }
  }
  const result = compact(tasks);
  assert.equal(result.nodes.length, tasks.length);
  assert.equal(result.roots.length, 71);
  assert.equal(result.nodes[24999].depth, 24999);
  assert.equal(Math.abs(result.nodes[24999].y), 49997);
  checkSpacing(result);
});
