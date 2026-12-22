import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NightLedger, addCounters } from '../src/night-ledger.js';
import { parseNight, runNight } from '../src/night.js';
import { refreshNightReport } from '../src/night-report.js';

const result = index => ({ index, checked: 2, counts: { below: 1, at: 1, above: 0 },
  mismatches: 0, firstMismatch: null, witness: null });
test('strict arguments and exact counters', () => {
  for (const args of [[], ['--id', '../bad', '--shards', '3'], ['--id', 'ok'],
    ['--id', 'ok', '--hours', '13'], ['--id', 'ok', '--hours', '1', '--shards', '3'],
    ['--id', 'ok', '--shards', '0'], ['--id', 'ok', '--hours', '1.5'],
    ['--id', 'ok', '--shards', '3', '--live', '--live'], ['--unknown']]) assert.throws(() => parseNight(args));
  const state = { checked: String(Number.MAX_SAFE_INTEGER) };
  addCounters(state, result(0));
  assert.equal(state.checked, '9007199254740993');
  assert.throws(() => addCounters(state, { ...result(0), checked: Infinity }));
});
test('injected pilot resumes committed shards without repeating main', async () => {
  const root = mkdtempSync(join(tmpdir(), 'false-green-night-'));
  let calls = 0, fail = true;
  const seen = [];
  const options = { root, inputHash: 'fixture', main: async () => { calls++; },
    sweep: { SHARD_SIZE: 2, exploreShard: async index => {
      seen.push(index);
      if (index === 1 && fail) throw new Error('Injected interruption');
      return result(index);
    } } };
  try {
    const args = ['--id', 'fixture', '--shards', '3'];
    await assert.rejects(runNight(args, options));
    fail = false;
    await runNight(args, options);
    assert.deepEqual(seen, [0, 1, 1, 2]); assert.equal(calls, 1);
    const db = new NightLedger(root, 'fixture', { ...parseNight(args), inputHash: 'fixture' });
    try {
      assert.equal(db.state.checked, '6'); assert.equal(db.state.totalShards, 3);
      assert.equal(db.state.interruptions, 1); assert.equal(db.state.label, 'pilot');
      assert.throws(() => new NightLedger(root, 'fixture', db.state.config));
    } finally { db.close(); }
    assert.throws(() => new NightLedger(root, 'fixture', { changed: true }));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

for (const budget of ['--shards', '--hours']) {
  test(`completed ${budget} reopen is an evidence-preserving no-op`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'false-green-night-'));
    let clock = 0, mainCalls = 0, batches = 0;
    const options = { root, inputHash: 'fixture', main: async () => { mainCalls++; },
      monotonic: () => clock, wall: () => clock,
      sweep: { SHARD_SIZE: 2, exploreShard: async index => {
        batches++; clock += 100000; return result(index);
      } } };
    const args = ['--id', 'fixture', budget, '1'];
    try {
      await runNight(args, options);
      const path = join(root, 'runs', 'fixture');
      const names = ['night.json', 'night.jsonl', 'night.sqlite'];
      const before = names.map(name => readFileSync(join(path, name)));
      const previousBatches = batches;
      await runNight([budget, '1', '--id', 'fixture'], options);
      assert.equal(mainCalls, 1);
      assert.equal(batches, previousBatches);
      names.forEach((name, i) => assert.deepEqual(readFileSync(join(path, name)), before[i]));
      await assert.rejects(runNight(args, { ...options, inputHash: 'changed' }), /changed/);
      await assert.rejects(runNight([...args, '--live'], options), /changed/);
      await assert.rejects(runNight(['--id', 'fixture', budget, '2'], options), /changed/);
      const ledger = new NightLedger(root, 'fixture', { ...parseNight(args), inputHash: 'fixture' });
      try { assert.equal(ledger.state.session.id, 1); } finally { ledger.close(); }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

for (const clock of ['wall', 'monotonic']) {
  test(`long ${clock} jump interrupts without counting the batch`, async () => {
    const root = mkdtempSync(join(tmpdir(), 'false-green-night-'));
    let jumped = false;
    const args = ['--id', 'fixture', '--shards', '1'];
    try {
      await assert.rejects(runNight(args, { root, inputHash: 'fixture', main: async () => {},
        wall: () => jumped && clock === 'wall' ? 120001 : 0,
        monotonic: () => jumped && clock === 'monotonic' ? 120001 : 0,
        sweep: { SHARD_SIZE: 2, exploreShard: async index => { jumped = true; return result(index); } },
      }), /clock jump/);
      const ledger = new NightLedger(root, 'fixture', { ...parseNight(args), inputHash: 'fixture' });
      try {
        assert.equal(ledger.state.totalShards, 0);
        assert.equal(ledger.state.activeMs, 0);
        assert.equal(ledger.state.session.status, 'interrupted');
      } finally { ledger.close(); }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

test('report refresh fails visibly without a summary and leaves summary unchanged', () => {
  const root = mkdtempSync(join(tmpdir(), 'false-green-night-'));
  const ledger = new NightLedger(root, 'fixture', { id: 'fixture' });
  try {
    assert.throws(() => refreshNightReport(ledger));
    const text = 'invalid summary';
    writeFileSync(join(ledger.path, 'summary.json'), text);
    assert.throws(() => refreshNightReport(ledger));
    assert.equal(readFileSync(join(ledger.path, 'summary.json'), 'utf8'), text);
  } finally { ledger.close(); rmSync(root, { recursive: true, force: true }); }
});

test('timed recovery keeps shards but needs a new uninterrupted session', async () => {
  const root = mkdtempSync(join(tmpdir(), 'false-green-night-'));
  const args = ['--id', 'fixture', '--hours', '1'];
  let clock = 0, interrupt = true;
  const options = { root, inputHash: 'fixture', main: async () => {},
    monotonic: () => clock, wall: () => clock,
    sweep: { SHARD_SIZE: 2, exploreShard: async index => {
      if (interrupt && index === 4) throw new Error('test interruption');
      clock += 100000;
      return result(index);
    } } };
  try {
    await assert.rejects(runNight(args, options), /test interruption/);
    interrupt = false;
    await runNight(args, options);
    const saved = JSON.parse(readFileSync(join(root, 'runs', 'fixture', 'night.json'), 'utf8'));
    assert.equal(saved.totalShards, 40);
    assert.equal(saved.session.id, 2);
    assert.equal(saved.activeMs, 4000000);
    assert.equal(saved.session.activeMs, 3600000);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
