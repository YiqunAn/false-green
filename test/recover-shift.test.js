import test from 'node:test';
import assert from 'node:assert/strict';
import { proveRecovery } from '../scripts/recover-shift.js';
import { profile, reference, validateProposal } from '../src/shift-policy.js';
import { model } from '../src/shift-provider.js';

// In-memory unit fixture only. No clocks, files, subprocesses or model calls.
function fixture() {
  const events = [];
  let session = 1;
  const add = (type, data) => {
    const event = { seq: events.length + 1, session, type, ...data };
    events.push(event);
    return event;
  };
  const header = { config: { id: 'unit', pilot: 4, model, tirion: true }, targetMs: 0 };
  const plan = { target: 'lastRetry', reason: 'Exercise the inclusive limit.' };
  const analyst = { role: 'Analyst', attempt: 1, provider: 'ollama' };
  const engineer = { role: 'Engineer', attempt: 1, provider: 'ollama' };
  function complete(i) {
    const task = 'policy-0000' + i;
    const policy = profile(i);
    add('task.start', { task, policy });
    const request = { ...analyst, task, provider: i === 0 ? 'tirion-ollama' : 'ollama' };
    add('model.start', request);
    add('model.end', { ...request, ok: true, answer: plan });
    const input = { attempt: policy.limit, elapsed: 0, hint: 0 };
    const answer = { ...input, expected: reference(policy, input) };
    add('model.start', { task, ...engineer });
    add('model.end', { task, ...engineer, ok: true, answer });
    const evidence = validateProposal(policy, plan.target, answer);
    add('verification', { task, target: plan.target, attempt: 1, ...evidence });
    add('task.end', { task, policy, checked: 1, status: 'verified', plan, evidence });
  }
  add('session.start', header);
  complete(0);
  const task = 'policy-00001';
  const policy = profile(1);
  add('task.start', { task, policy });
  add('model.start', { task, ...analyst });
  const saved = add('model.end', { task, ...analyst, ok: true, answer: plan });
  add('model.start', { task, ...engineer });
  const before = structuredClone(events);
  session++;
  add('session.start', structuredClone(header));
  add('task.start', { task, policy });
  const cache = add('model.cache', { task, ...analyst, sourceSeq: saved.seq });
  const held = add('task.end', { task, policy, status: 'error', checked: 0, issue: 'Manual review required.' });
  complete(2);
  complete(3);
  add('session.end', { status: 'complete' });
  return { before, events, cache, held };
}

test('pilot proof requires one unknown call and three replayable outcomes', () => {
  const { before, events } = fixture();
  const proof = proveRecovery(before, events);
  assert.equal(proof.completed, 4);
  assert.equal(proof.errors, 1);
  assert.equal(proof.verified, 3);
});

test('pilot proof rejects a changed checkpoint, false cache hit or missing review', () => {
  for (const alter of [
    ({ events }) => { events[0].config.id = 'new'; },
    ({ events }) => { events.find(e => e.session === 2).config.id = 'new'; },
    ({ cache }) => { cache.sourceSeq--; },
    ({ held }) => { held.issue = 'Guess it passed'; },
    ({ events }) => { events.at(-1).status = 'interrupted'; },
  ]) {
    const data = fixture();
    alter(data);
    assert.throws(() => proveRecovery(data.before, data.events), assert.AssertionError);
  }
});

test('restarting an unknown call or a completed task invalidates the proof', () => {
  for (const task of ['policy-00000', 'policy-00001', 'policy-00002']) {
    const { before, events } = fixture();
    const duplicate = events.find(e => e.task === task && e.type === 'model.start' && e.role === 'Engineer');
    events.splice(-1, 0, { ...duplicate, session: 2 });
    events.forEach((e, index) => { e.seq = index + 1; });
    assert.throws(() => proveRecovery(before, events), assert.AssertionError);
  }
});
