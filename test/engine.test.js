import test from 'node:test';
import assert from 'node:assert/strict';
import { discover, evaluate } from '../src/engine.js';

const boundary = () => discover().find(m => m.exportName === 'retryEligible' && m.original === '<=');

test('discovery is deterministic, serializable and replaces exactly one operator', () => {
  const mutants = discover();
  assert.deepEqual(mutants, discover());
  assert.deepEqual(mutants, JSON.parse(JSON.stringify(mutants)));
  assert.equal(new Set(mutants.map(m => m.id)).size, mutants.length);
  assert.ok(mutants.some(m => m.original === '*'));
  assert.ok(mutants.some(m => m.original === '&&'));
  for (const m of mutants) {
    assert.match(m.id, /^[a-f0-9]{64}$/);
    const lines = m.source.split('\n');
    const offset = lines.slice(0, m.line - 1).reduce((n, line) => n + line.length + 1, 0) + m.column - 1;
    assert.equal(m.source.slice(offset, offset + m.original.length), m.original);
    assert.equal(m.mutated, m.source.slice(0, offset) + m.replacement + m.source.slice(offset + m.original.length));
  }
});

test('an inclusive-limit blind spot survives, then a valid exact-boundary test kills it', async () => {
  const mutant = boundary();
  assert.equal((await evaluate(mutant)).status, 'survived');
  const outcome = await evaluate(mutant, [{ args: [3, 3], expected: true }]);
  assert.equal(outcome.status, 'killed');
  assert.equal(outcome.baselinePassed, true);
  assert.equal(outcome.failedCase, mutant.cases.length);
  assert.equal(outcome.evidence.actual, false);
});

test('incorrect expectations fail the original rather than killing a mutant', async () => {
  const mutant = boundary();
  const outcome = await evaluate(mutant, [{ args: [3, 3], expected: false }]);
  assert.equal(outcome.status, 'baseline_failed');
  assert.equal(outcome.baselinePassed, false);
  assert.equal(outcome.failedCase, mutant.cases.length);
});

test('nearby valid cases preserve the original contract', async () => {
  const outcome = await evaluate(boundary(), [
    { args: [0, 0], expected: false }, { args: [1, 0], expected: false },
    { args: [2, 3], expected: true }, { args: [4, 3], expected: false },
  ]);
  assert.equal(outcome.status, 'survived');
  assert.equal(outcome.baselinePassed, true);
});

test('arithmetic mutation is killed by real fixture evidence', async () => {
  const outcome = await evaluate(discover().find(m => m.original === '*'));
  assert.equal(outcome.status, 'killed');
  assert.equal(outcome.baselinePassed, true);
  assert.equal(outcome.failedCase, 0);
});

test('untrusted source and out-of-domain cases are rejected', async () => {
  assert.equal((await evaluate({ ...boundary(), mutated: 'process.exit()' })).status, 'invalid');
  for (const args of [[-1, 3], [1.5, 3], [Infinity, 3], [1], [1000001, 3]]) {
    assert.equal((await evaluate(boundary(), [{ args, expected: true }])).status, 'invalid');
  }
  assert.equal((await evaluate(boundary(), [{ args: [3, 3], expected: NaN }])).status, 'invalid');
});
