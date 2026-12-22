import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Ledger, validateId } from '../src/ledger.js';

const config = { live: false, maxCalls: 2 };
const mutants = [{ id: 'm1', file: 'samples/retry.js', line: 1, column: 1,
  source: 'export const x = 1;', mutated: 'export const x = 2;',
  original: '1', replacement: '2', exportName: 'x', contract: 'Test fixture', cases: [] }];

const workspaces = new Map();

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'false-green-ledger-'));
  const ledgers = new Set();
  workspaces.set(root, ledgers);
  t.after(() => {
    const errors = [];
    try {
      for (const ledger of ledgers) {
        try { ledger.close(); } catch (error) { errors.push(error); }
      }
    } finally {
      workspaces.delete(root);
    }
    if (errors.length) throw new AggregateError(errors, 'Ledger cleanup failed');
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

function open(t, root, id = 'local') {
  const ledgers = workspaces.get(root);
  assert.ok(ledgers, 'Cleanup must stay under a verified mkdtemp workspace');
  const ledger = new Ledger(root, id);
  ledgers.add(ledger);
  return ledger;
}

test('finished steps and mutations survive a genuine database reopen', async t => {
  const root = workspace(t);
  const first = open(t, root);
  first.initialize(config, mutants);
  const started = first.run.startedAt;
  const outcome = { status: 'survived', baselinePassed: true, failedCase: null };
  assert.deepEqual(await first.step('m1', 'initial', async () => outcome), outcome);
  first.complete('m1', { initial: outcome, disposition: 'open', reason: 'Mutation remains open.' });
  first.finish();
  const finished = first.run.finishedAt;
  first.close();
  const second = open(t, root);
  second.initialize(config, mutants);
  assert.deepEqual(await second.step('m1', 'initial', () => assert.fail('Cached work repeated')), outcome);
  assert.equal(second.result('m1').disposition, 'open');
  assert.equal(second.run.startedAt, started);
  assert.equal(second.run.finishedAt, finished);
  second.export(() => '<!doctype html><title>Ledger test</title>');
  const path = join(root, 'runs', 'local', 'events.jsonl');
  const before = readFileSync(path, 'utf8');
  second.export(() => '<!doctype html><title>Ledger test</title>');
  assert.equal(readFileSync(path, 'utf8'), before);
  const events = before.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(new Set(events.map(e => e.seq)).size, events.length);
  assert.deepEqual(events.map(e => e.seq), events.map((_, i) => i + 1));
  assert.ok(events.some(e => e.type === 'step.cache' && e.reused));
  assert.equal(second.summary().results[0].mutated, undefined);
});

test('invalid ids, changed inputs, caps and concurrent owners are refused', t => {
  const root = workspace(t);
  for (const id of ['', '.', '..', '../escape', 'a/b', 'a\\b', '-bad', 'x'.repeat(65), null]) {
    assert.throws(() => validateId(id), /Invalid run id/);
  }
  assert.equal(validateId('local_2026-1'), 'local_2026-1');
  const ledger = open(t, root);
  ledger.initialize(config, mutants);
  assert.throws(() => new Ledger(root, 'local'), /already running/);
  assert.throws(() => ledger.initialize({ ...config, live: true }, mutants), /changed/);
  assert.throws(() => ledger.initialize({ ...config, maxCalls: 3 }, mutants), /changed/);
  assert.throws(() => ledger.initialize(config, [{ ...mutants[0], source: 'changed' }]), /changed/);
  assert.throws(() => ledger.finish(), /incomplete/);
  ledger.close();
  const recovered = open(t, root);
  recovered.initialize(config, mutants);
});

test('failed unfinished steps retry, with no raw exception in events', async t => {
  const ledger = open(t, workspace(t));
  ledger.initialize(config, mutants);
  await assert.rejects(ledger.step('m1', 'initial', async () => {
    throw new Error('private provider details');
  }), /Step failed/);
  assert.equal(await ledger.step('m1', 'initial', async () => 42), 42);
  assert.ok(!JSON.stringify(ledger.summary().events).includes('private provider details'));
});

test('model budget remains spent after failure and reopen', async t => {
  const root = workspace(t);
  const ledger = open(t, root);
  ledger.initialize({ live: true, maxCalls: 1 }, mutants);
  await assert.rejects(ledger.ask('m1', 'analyst', 'private prompt', async () => {
    throw new Error('private provider failure');
  }), /Model request failed/);
  ledger.close();
  const recovered = open(t, root);
  await assert.rejects(recovered.ask('m1', 'reviewer', 'other prompt', () => assert.fail('Cap bypassed')), /cap reached/);
  assert.equal(recovered.summary().modelCalls, 1);
  assert.ok(!JSON.stringify(recovered.summary()).includes('private'));
});

test('CLI flags reject ambiguous or unsafe arguments', async () => {
  const { parseFlags } = await import('../src/cli.js');
  assert.deepEqual(parseFlags([]), { id: 'local', live: false, maxCalls: 2, reportOnly: false });
  assert.equal(parseFlags(['--id', 'demo', '--live', '--max-calls', '0']).maxCalls, 0);
  assert.equal(parseFlags(['--report-only', '--id', 'demo']).reportOnly, true);
  for (const args of [['--id'], ['--id', '../escape'], ['--unknown'], ['--live', '--live'],
    ['--max-calls'], ['--max-calls', '-1'], ['--max-calls', '1.5'],
    ['--max-calls', '9007199254740992'], ['--report-only', '--live'],
    ['--report-only', '--max-calls', '2']]) {
    assert.throws(() => parseFlags(args));
  }
});

test('event recovery rebuilds once, then appends without replaying notifications', t => {
  const root = workspace(t);
  const first = open(t, root);
  first.initialize(config, mutants);
  first.event('checkpoint');
  const path = join(first.path, 'events.jsonl');
  const expected = readFileSync(path, 'utf8');
  first.close();
  writeFileSync(path, 'incomplete crash output');
  const recovered = open(t, root);
  assert.equal(readFileSync(path, 'utf8'), expected);
  const seen = [];
  recovered.onEvent = event => seen.push(event.type);
  const inode = statSync(path).ino;
  recovered.event('new.event');
  recovered.flushEvents();
  recovered.export(() => '<title>Report</title>');
  assert.equal(statSync(path).ino, inode);
  assert.ok(readFileSync(path, 'utf8').startsWith(expected));
  assert.deepEqual(seen, ['new.event']);
  assert.equal(readFileSync(path, 'utf8').trim().split('\n').length, 3);
});

test('agent admission reserves two calls but permits previously started tasks', async t => {
  const ledger = open(t, workspace(t));
  ledger.initialize({ live: true, maxCalls: 2 }, mutants);
  assert.equal(ledger.canOfferAgents('m1'), true);
  await ledger.ask('m1', 'Analyst', 'not persisted', async () => 'analysis');
  assert.equal(ledger.canOfferAgents('m1'), true);
  assert.equal(ledger.canOfferAgents('m2'), false);
  await assert.rejects(ledger.ask('m1', 'Analyst', 'duplicate', () => assert.fail('Duplicate')), /duplicate/);
  await ledger.ask('m1', 'Engineer', 'not persisted', async () => 'proposal');
  assert.equal(ledger.canOfferAgents('m2'), false);
  assert.equal(ledger.summary().modelCalls, 2);
});

test('public results preserve scalar evidence and validated analysis, not exceptions', async () => {
  const { publicResult } = await import('../src/cli.js');
  for (const [actual, expected] of [[0, 1], [false, true]]) {
    const initial = { status: 'survived', baselinePassed: true, failedCase: null,
      evidence: { status: 'mismatch', actual, expected, exception: 'private exception' } };
    const result = publicResult({ initial, disposition: 'review', analysis: 'A boundary differs.',
      reason: 'Crew failed at Engineer agent.' });
    assert.deepEqual(result.initial.evidence, { status: 'mismatch', actual, expected });
    assert.equal(result.analysis, 'A boundary differs.');
    assert.equal(result.reason, 'Crew failed at Engineer agent.');
    assert.ok(!JSON.stringify(result).includes('private exception'));
    assert.equal(publicResult({ initial, disposition: 'error', reason: 'private exception' }).reason,
      'Crew could not complete evaluation.');
    assert.throws(() => publicResult({ initial, disposition: 'open', analysis: {} }), /analysis/);
  }
});

test('abrupt process death releases ownership but preserves an in-doubt request', async t => {
  const root = workspace(t);
  const moduleUrl = new URL('../src/ledger.js', import.meta.url).href;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { Ledger } from ${JSON.stringify(moduleUrl)};
    const ledger = new Ledger(${JSON.stringify(root)}, 'crash');
    ledger.initialize({live:true,maxCalls:2}, ${JSON.stringify(mutants)});
    await ledger.ask('m1', 'analyst', 'not persisted', async () => process.exit(23));
  `], { encoding: 'utf8', timeout: 10000 });
  assert.equal(child.status, 23);
  const recovered = open(t, root, 'crash');
  await assert.rejects(recovered.ask('m1', 'analyst', 'not persisted', () => assert.fail('Duplicate request')), /in doubt/);
  assert.equal(recovered.summary().modelCalls, 1);
  assert.ok(recovered.summary().events.some(e => e.type === 'model.started'));
});

test('report-only snapshot rejects evidence for another run', t => {
  const ledger = open(t, workspace(t));
  const path = join(ledger.path, 'night.json');
  assert.equal(ledger.nightSnapshot(), undefined);
  writeFileSync(path, JSON.stringify({ config: { id: 'other' } }));
  assert.throws(() => ledger.nightSnapshot(), /different run/);
  const record = { config: { id: ledger.id }, checked: '2400000' };
  writeFileSync(path, JSON.stringify(record));
  assert.deepEqual(ledger.nightSnapshot(), record);
});
