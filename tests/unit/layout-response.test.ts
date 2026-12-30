import assert from 'node:assert/strict';
import { it } from 'vitest';
import { ResponseFactor } from '../../src/shared/layout-response';

let seed = 29712;
const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
function denseSolve(matrix: number[][], rhs: number[]) {
  const a = matrix.map((row, i) => [...row, rhs[i]]);
  const n = a.length;
  for (let k = 0; k < n; k++) {
    let pivot = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(a[i][k]) > Math.abs(a[pivot][k])) pivot = i;
    [a[k], a[pivot]] = [a[pivot], a[k]];
    for (let i = k + 1; i < n; i++) {
      const value = a[i][k] / a[k][k];
      for (let j = k; j <= n; j++) a[i][j] -= value * a[k][j];
    }
  }
  const solution = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let value = a[i][n];
    for (let j = i + 1; j < n; j++) value -= a[i][j] * solution[j];
    solution[i] = value / a[i][i];
  }
  return solution;
}
it('matches pivoted elimination through repeated forces, contact blocks and stiffness changes', () => {
for (let trial = 0; trial < 400; trial++) {
  const size = 1 + trial % 15;
  const count = size * 2 + 1;
  const blocks = Array.from({ length: count }, (_, i) => i === count - 1 ? -1 : i % size);
  const terms = Array.from({ length: count }, (_, i) => ({ stiffness: .2 + random(), members: [{ index: i, value: 1 }] }));
  for (let t = 0; t < size * 3; t++) terms.push({ stiffness: random() * 120,
    members: Array.from({ length: 2 + t % 2 }, () => ({ index: Math.floor(random() * count), value: random() * 2 - 1 })) });
  const matrix = Array.from({ length: size }, () => Array(size).fill(0));
  for (const term of terms) for (const a of term.members) for (const b of term.members) {
    if (blocks[a.index] >= 0 && blocks[b.index] >= 0) matrix[blocks[a.index]][blocks[b.index]] += term.stiffness * a.value * b.value;
  }
  const cache = new ResponseFactor();
  for (let repeat = 0; repeat < 3; repeat++) {
    const force = Float64Array.from(blocks, () => random() * 40 - 20);
    const rhs = Array(size).fill(0);
    force.forEach((value, i) => { if (blocks[i] >= 0) rhs[blocks[i]] += value; });
    const expected = denseSolve(matrix, rhs);
    const actual = cache.solve(terms, force, blocks, size)!;
    assert.ok(actual);
    actual.forEach((value, i) => assert.ok(Math.abs(value - (blocks[i] < 0 ? 0 : expected[blocks[i]])) < 1e-8));
  }
  terms[0].stiffness += 1;
  const changedForce = Float64Array.from(blocks, () => random() * 40 - 20);
  const changed = cache.solve(terms, changedForce, blocks, size)!;
  const fresh = new ResponseFactor().solve(terms, changedForce, blocks, size)!;
  assert.deepEqual(changed, fresh);
  const changedBlocks = blocks.map(block => block === 0 ? -1 : block - 1);
  assert.deepEqual(cache.solve(terms, changedForce, changedBlocks, size - 1),
    new ResponseFactor().solve(terms, changedForce, changedBlocks, size - 1));
}
const invalid = new ResponseFactor();
assert.equal(invalid.solve([], Float64Array.of(1), [0], 1), undefined);
assert.equal(invalid.solve([{ stiffness: NaN, members: [{ index: 0, value: 1 }] }], Float64Array.of(1), [0], 1), undefined);
assert.deepEqual([...invalid.solve([], Float64Array.of(5), [-1], 0)!], [0]);

});
