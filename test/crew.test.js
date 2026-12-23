import test from 'node:test';
import assert from 'node:assert/strict';
import { runCrew } from '../src/crew.js';

import { discover } from '../src/engine.js';

const mutant = discover().find(item => item.exportName === 'retryEligible' &&
  item.original === '<=' && item.replacement === '<');

function cache(initial = { status: 'survived', baselinePassed: true, failedCase: null }) {
  const saved = new Map([[`crew:${encodeURIComponent(mutant.id)}:initial`, initial]]);
  return async (key, work) => {
    if (!saved.has(key)) saved.set(key, await work());
    return saved.get(key);
  };
}

test('offline workflow evaluates the real mutation', async () => {
  assert.ok(mutant, 'trusted retryEligible boundary mutation must exist');
  const result = await runCrew(mutant, { step: async (_key, work) => work() });
  assert.equal(result.initial.baselinePassed, true);
  assert.equal(result.initial.status, 'survived');
  assert.equal(result.disposition, 'open');
});

test('a proposed case with an incorrect oracle cannot be verified', async () => {
  const result = await runCrew(mutant, { step: cache(), ask: async role =>
    role === 'Analyst' ? '{"analysis":"Check equality."}' : '{"args":[3,3],"expected":false}' });
  assert.equal(result.disposition, 'error');
  assert.equal(result.verification.baselinePassed, false);
});

test('a nondistinguishing case remains reviewable', async () => {
  const result = await runCrew(mutant, { step: cache(), ask: async role =>
    role === 'Analyst' ? '{"analysis":"Check another positive number."}' : '{"args":[5,3],"expected":false}' });
  assert.equal(result.disposition, 'review');
  assert.equal(result.verification.status, 'survived');
  assert.equal(result.verification.baselinePassed, true);
});

test('offline survivor stays open without provider calls', async () => {
  const result = await runCrew(mutant, { step: cache() });
  assert.equal(result.disposition, 'open');
});

test('existing detection skips agents', async () => {
  const result = await runCrew(mutant, {
    step: cache({ status: 'killed', baselinePassed: true, failedCase: 0 }),
    ask: () => assert.fail('must not call provider'),
  });
  assert.equal(result.disposition, 'detected');
});

test('failed baseline cannot be detected or verified', async () => {
  const result = await runCrew(mutant, { step: cache({ status: 'killed', baselinePassed: false, failedCase: 0 }) });
  assert.equal(result.disposition, 'error');
});

test('persistence failure is visible', async () => {
  const result = await runCrew(mutant, { step: async () => { throw new Error('storage unavailable'); } });
  assert.equal(result.disposition, 'error');
});

for (const raw of ['not JSON', '{"analysis":42}', '{"analysis":"ok","extra":true}']) {
  test(`rejects untrusted analyst output ${raw}`, async () => {
    const result = await runCrew(mutant, { step: cache(), ask: async () => raw });
    assert.equal(result.disposition, 'error');
    assert.equal(result.proposal, undefined);
    assert.equal(result.reason, 'Crew failed at Analyst agent.');
  });
}

test('live handoff verifies a new distinguishing case and resumes without calls', async () => {
  const calls = [];
  const step = cache();
  const ask = async (role, prompt) => {
    calls.push(role);
    if (role === 'Analyst') return '{"analysis":"Equality at the retry limit distinguishes the boundary."}';
    assert.match(prompt, /Equality at the retry limit/);
    assert.match(prompt, /bare JSON/);
    const input = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1));
    assert.deepEqual(Object.keys(input).sort(), ['analysis', 'mutant']);
    assert.deepEqual(input.mutant, mutant);
    return '{"args":[3,3],"expected":true}';
  };
  const first = await runCrew(mutant, { step, ask });
  assert.equal(first.disposition, 'verified');
  assert.equal(first.verification.failedCase, mutant.cases.length);
  assert.deepEqual(first.proposal, { args: [3, 3], expected: true });
  assert.deepEqual(calls, ['Analyst', 'Engineer']);
  assert.deepEqual(await runCrew(mutant, { step, ask }), first);
  assert.equal(calls.length, 2);
});

test('invalid agent output never reaches persistence', async () => {
  for (const failedRole of ['Analyst', 'Engineer']) {
    const saved = new Map();
    const calls = [];
    const result = await runCrew(mutant, {
      step: async (key, work) => {
        const value = await work();
        saved.set(key, value);
        return value;
      },
      ask: async role => {
        calls.push(role);
        return role === failedRole ? 'private invalid provider output' : '{"analysis":"Check equality."}';
      },
    });
    assert.equal(result.initial.status, 'survived');
    assert.equal(result.reason, `Crew failed at ${failedRole} agent.`);
    assert.deepEqual(calls, failedRole === 'Analyst' ? ['Analyst'] : ['Analyst', 'Engineer']);
    assert.equal(saved.has(`crew:${encodeURIComponent(mutant.id)}:${failedRole.toLowerCase()}`), false);
    assert.doesNotMatch(JSON.stringify([...saved]), /private invalid provider output/);
  }
});

for (const proposal of ['{"args":[],"expected":false}', '{"args":["3",3],"expected":true}',
  '{"args":[1e999,3],"expected":true}', '{"args":[3,3],"expected":null}',
  '{"args":[3,3],"expected":true,"code":"process.exit()"}',
  '{"args":[-1,3],"expected":true}', '{"args":[3.5,3],"expected":true}',
  '{"args":[1000001,3],"expected":false}', '{"args":[3],"expected":true}']) {
  test(`rejects invalid proposed case ${proposal}`, async () => {
    const result = await runCrew(mutant, { step: cache(), ask: async role =>
      role === 'Analyst' ? '{"analysis":"Check equality."}' : proposal });
    assert.equal(result.disposition, 'error');
    assert.equal(result.verification, undefined);
    assert.equal(result.analysis, 'Check equality.');
    assert.equal(result.reason, 'Crew failed at Engineer agent.');
  });
}

test('Engineer prompt uses the target function arity', async () => {
  const delay = discover().find(item => item.exportName === 'retryDelay');
  let prompt;
  const result = await runCrew(delay, {
    step: (name, work) => name.endsWith(':initial')
      ? { status: 'survived', baselinePassed: true, failedCase: null } : work(),
    ask: async (role, text) => {
      if (role === 'Analyst') return '{"analysis":"Check at zero."}';
      prompt = text;
      return JSON.stringify(delay.cases[0]);
    },
  });
  assert.match(prompt, /exactly 3 integer arguments/);
  assert.equal(result.disposition, 'review');
});
