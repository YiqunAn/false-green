import test from 'node:test';
import assert from 'node:assert/strict';
import { checkProof } from '../scripts/pull-plug.js';

// Deliberately small unit data, not scan evidence. No children or disk artifacts.
function fixture() {
  const result = id => ({ id, disposition: 'open', initial: {
    status: 'survived', baselinePassed: true, failedCase: null,
  } });
  const events = [];
  const event = (type, fields = {}) => {
    const e = { seq: events.length + 1, type, ...fields };
    events.push(e);
    return e;
  };
  const started = id => {
    event('mutation.started', { mutantId: id, reused: false });
    event('step.started', { mutantId: id, step: 'crew.result', reused: false });
    return event('step.started', { mutantId: id, step: `crew:${id}:initial`, reused: false });
  };
  const finished = id => {
    event('step.finished', { mutantId: id, step: `crew:${id}:initial`, status: 'complete' });
    event('step.finished', { mutantId: id, step: 'crew.result', status: 'complete' });
    event('mutation.finished', { mutantId: id, status: 'open' });
  };
  event('run.started');
  started('a');
  finished('a');
  const trigger = started('b');
  const run = { config: { live: false, maxCalls: 2 }, mutants: [{ id: 'a' }, { id: 'b' }], finishedAt: null };
  const before = structuredClone({ run, events, results: [result('a')], calls: 0 });
  event('run.resumed');
  event('mutation.cache', { mutantId: 'a', reused: true });
  started('b');
  finished('b');
  event('run.finished', { status: 'complete' });
  const after = structuredClone({ run: { ...run, finishedAt: '2026-01-01T00:00:00.000Z' },
    events, results: [result('a'), result('b')], calls: 0 });
  return { before, after, trigger };
}

const check = f => checkProof(f.before, f.after, f.trigger);
const renumber = f => f.after.events.forEach((e, i) => { e.seq = i + 1; });

test('proof checker accepts a complete offline recovery and reports actual IDs', () => {
  assert.deepEqual(check(fixture()), {
    completed: ['a'], unfinished: 'b', ids: ['a', 'b'], events: 19, modelCalls: 0,
  });
});

const corruptions = {
  'duplicate event sequence': f => { f.after.events.at(-1).seq--; },
  'duplicate completion with a fresh sequence': f => {
    f.after.events.splice(-1, 0, { type: 'mutation.finished', mutantId: 'b', status: 'open' });
    renumber(f);
  },
  'missing result': f => { f.after.results.pop(); },
  'duplicate result': f => { f.after.results.push(structuredClone(f.after.results[0])); },
  'missing completion': f => {
    f.after.events = f.after.events.filter(e => !(e.type === 'mutation.finished' && e.mutantId === 'b'));
    renumber(f);
  },
  'missing initial evaluation completion': f => {
    f.after.events = f.after.events.filter(e => !(e.type === 'step.finished' && e.step === 'crew:b:initial'));
    renumber(f);
  },
  'cached completed mutant executed again': f => {
    const e = f.after.events.find(e => e.type === 'mutation.cache');
    e.type = 'mutation.started';
  },
  'cache flag fabricated': f => { f.after.events.find(e => e.type === 'mutation.cache').reused = false; },
  'completion status fabricated': f => { f.after.events.findLast(e => e.type === 'mutation.finished').status = 'detected'; },
  'unsuccessful evaluation': f => { f.after.results[1].initial.status = 'timeout'; },
  'nonpassing baseline': f => { f.after.results[1].initial.baselinePassed = false; },
  'model call in database': f => { f.after.calls = 1; },
  'model event without call row': f => {
    f.after.events.splice(-1, 0, { type: 'model.started', mutantId: 'b' });
    renumber(f);
  },
  'history rewritten': f => { f.after.events[0].type = 'fabricated'; },
  'unknown mutant': f => { f.after.results[1].id = 'unknown'; },
  'wrong inner trigger': f => { f.trigger = { ...f.trigger, step: 'crew.result' }; },
  'trigger targets completed mutant': f => { f.trigger = { ...f.trigger, mutantId: 'a' }; },
  'resume marker missing': f => { f.after.events[f.before.events.length].type = 'fabricated'; },
  'unfinished run': f => { f.after.run.finishedAt = null; },
  'live configuration': f => { f.before.run.config.live = f.after.run.config.live = true; },
};

for (const [name, corrupt] of Object.entries(corruptions)) {
  test(`proof checker rejects ${name}`, () => {
    const f = fixture();
    corrupt(f);
    assert.throws(() => check(f), assert.AssertionError);
  });
}
