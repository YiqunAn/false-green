import test from 'node:test';
import assert from 'node:assert/strict';
import { exploreShard, SHARD_SIZE } from '../src/sweep.js';
import { retryDelay } from '../samples/delay.js';
import { retryEligible } from '../samples/retry.js';

const radix = 1000001n;
const space = radix ** 3n;

// Decode independently using only BigInt, including the layer transformations.
function inputs(index, visit) {
  const start = BigInt(index) * BigInt(SHARD_SIZE);
  for (let i = 0; i < SHARD_SIZE; i++) {
    const ordinal = start + BigInt(i);
    const cap = ordinal % radix;
    const offset = ordinal / radix % radix;
    const baseLayer = ordinal / (radix * radix);
    const attempt = (cap + offset * 65536n) % radix;
    const threshold = cap / (attempt || 1n);
    const first = [threshold > 0n ? threshold - 1n : 0n, threshold, threshold + 1n,
      cap * 500003n + offset * 7919n][Number((cap + offset) % 4n)];
    visit(Number(attempt), Number((first + baseLayer) % radix), Number(cap));
  }
}

function checkReport(index, report, seen) {
  const counts = { below: 0, at: 0, above: 0 };
  let firstWitness = null;
  inputs(index, (attempt, base, cap) => {
    for (const value of [attempt, base, cap]) {
      assert.ok(Number.isInteger(value) && value >= 0 && value <= 1000000);
    }
    const key = `${attempt},${base},${cap}`;
    if (seen) {
      assert.equal(seen.has(key), false, 'inputs must not repeat within or across shards');
      seen.add(key);
    }
    const product = BigInt(attempt) * BigInt(base);
    const bound = BigInt(cap);
    counts[product < bound ? 'below' : product > bound ? 'above' : 'at']++;
    assert.equal(retryDelay(attempt, base, cap), Number(product < bound ? product : bound));
    assert.equal(retryEligible(attempt, cap), attempt > 0 && attempt <= cap);
    if (firstWitness === null && attempt > 0 && attempt === cap) {
      firstWitness = { args: [attempt, cap], expected: true, observed: true, strict: false };
    }
  });
  assert.deepEqual(report, { index, checked: SHARD_SIZE, counts,
    mismatches: 0, firstMismatch: null, witness: firstWitness });
  assert.equal(counts.below + counts.at + counts.above, SHARD_SIZE);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
  if (report.witness) {
    const [attempt, limit] = report.witness.args;
    assert.equal(retryEligible(attempt, limit), true);
    assert.equal(attempt > 0 && attempt < limit, false);
  }
}

test('real Omega Explorer and Reviewer produce deterministic, disjoint adjacent shards', async () => {
  assert.equal(SHARD_SIZE, 200000);
  const seen = new Set();
  const first = await exploreShard(0);
  checkReport(0, first, seen);
  const second = await exploreShard(1);
  checkReport(1, second, seen);
  assert.equal(seen.size, 2 * SHARD_SIZE);
  assert.notDeepEqual(first.witness, second.witness);
  for (const count of Object.values(first.counts)) assert.ok(count >= SHARD_SIZE / 5);
  assert.deepEqual(await exploreShard(0), first);
});

test('layer transitions and the last complete shard remain in domain and replay exactly', async () => {
  for (const index of [5, Number(space / BigInt(SHARD_SIZE) - 1n)]) {
    checkReport(index, await exploreShard(index));
  }
});

test('invalid indexes and incomplete wrapping shards fail closed', async () => {
  for (const index of [-1, 0.5, NaN, Infinity, '0', null, undefined, 1n,
    Number.MAX_SAFE_INTEGER + 1, Number(space / BigInt(SHARD_SIZE)), Number.MAX_SAFE_INTEGER]) {
    await assert.rejects(exploreShard(index), RangeError);
  }
});
