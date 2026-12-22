import test from 'node:test';
import assert from 'node:assert/strict';
import { renderShift } from '../src/shift-report.js';
import { validateProposal } from '../src/shift-policy.js';

function fixture() {
  const policy = { limit: 3, base: 100, cap: 400, reserve: 10, budget: 510 };
  const row = (target, expected, status) => ({
    task: 'fixture-' + target, policy, status, checked: 2, plan: { target, reason: 'Use the last slot.' },
    evidence: validateProposal(policy, target, { attempt: 3, elapsed: 200, hint: 0, expected }),
  });
  return { id: 'sample', session: 2, model: 'fixture', status: 'complete',
    startedAt: '2026-12-20T08:00:00+08:00', endedAt: '2026-12-20T06:02:01Z',
    elapsedMs: 21721000, targetMs: 21720000, completed: 3, verified: 1, review: 1, errors: 1,
    calls: 7, failedCalls: 1, tirionCalls: 2, checked: 4, repaired: 1,
    byTarget: { deadline: { verified: 1, review: 0 }, lastRetry: { verified: 0, review: 1 } },
    examples: [row('lastRetry', 200, 'review'), row('deadline', 300, 'verified')] };
}

test('leads with a supported boundary case and separates failed calls, open work and missing results', () => {
  const data = fixture(), copy = structuredClone(data);
  const html = renderShift(data);
  assert.deepEqual(data, copy);
  assert.match(html, /2026-12-20 00:00:00 UTC/);
  assert.match(html, /06:02:01 \/ 06:02:00/);
  assert.match(html, /7 model calls · 2 via Tirion · 1 failed/);
  assert.match(html, /First test to review[\s\S]*?Rejects an exact fit[\s\S]*?Wait 300 ms[\s\S]*?Stop \(−1\)/);
  assert.match(html, /Independent check <b>Wait 300 ms/);
  assert.match(html, /Base 100 ms · Cap 400 ms · Reserve 10 ms · Budget 510 ms/);
  assert.match(html, /Wrong expectation · Task fixture-lastRetry/);
  assert.match(html, /Task errors/);
  assert.equal(html.match(/No results/g).length, 3);
  assert.ok(html.indexOf('fixture-deadline') < html.indexOf('fixture-lastRetry'));
});

test('empty pilots, active sessions and partial logs remain legible without a fabricated recommendation', () => {
  const html = renderShift({ session: 1, status: 'running', targetMs: 0, elapsedMs: 2500, examples: [] });
  assert.match(html, /Night Shift · running/);
  assert.match(html, /00:00:02/);
  assert.match(html, /Pilot session/);
  assert.match(html, /No verified example/);
  assert.doesNotMatch(html, /undefined|NaN|Invalid Date|First test to review/);
  for (const status of ['failed', 'interrupted', 'exhausted']) {
    assert.ok(renderShift({ status }).includes('Night Shift · ' + status));
  }
});

test('an inconsistent oracle blocks recommendation even with a verified label', () => {
  const data = fixture();
  data.examples[1].evidence.oracle = -1;
  const html = renderShift(data);
  assert.doesNotMatch(html, /First test to review/);
  assert.match(html, /Needs review · fixture-deadline/);
});

test('offline report keeps model text inert and exposes only the two local evidence links', () => {
  const data = fixture();
  const attack = '</style><script>alert("x")</script><img src=x onerror=alert(1)>&';
  data.id = data.model = data.examples[0].task = data.examples[0].plan.reason = attack;
  data.examples[0].evidence.reason = attack;
  data.examples[0].evidence.detected = [attack];
  data.byTarget[attack] = { verified: attack, review: 0 };
  const html = renderShift(data);
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script|<img|https?:\/\/|@import|url\(/i);
  assert.deepEqual(html.match(/href="[^"]*"/g), ['href="shift.jsonl"', 'href="shift.json"']);
  assert.match(html, /@media\(max-width:760px\)/);
});
