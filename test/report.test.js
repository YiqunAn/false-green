import test from 'node:test';
import assert from 'node:assert/strict';
import { renderReport } from '../src/report.js';

const evaluation = (status, baselinePassed = true) => ({ status, baselinePassed, failedCase: 0, evidence: { actual: false, expected: true } });
const mutant = overrides => ({
  id: 'boundary', file: 'samples/retry.js', line: 1, column: 10,
  original: '<=', replacement: '<', source: 'return n <= max;',
  exportName: 'retryEligible', contract: 'Allow the inclusive limit.',
  cases: [{ args: [2, 3], expected: true }],
  initial: evaluation('survived'), proposal: { args: [3, 3], expected: true },
  verification: evaluation('killed'), disposition: 'verified',
  reason: 'The boundary distinguishes the operators.', analysis: 'Review and add the proposed case.',
  ...overrides,
});
const night = overrides => ({
  config: { live: false, shards: 4, hours: 0.01 },
  startedAt: '2026-06-01T01:00:12Z', totalShards: 4,
  checked: '600000', mismatches: '0', below: '300000', at: '60000', above: '240000',
  activeMs: 7200000, interruptions: 2, firstMismatch: null,
  witness: { args: [9, 9], expected: true, observed: true, strict: false },
  session: { id: 3, startedAt: '2026-06-01T03:00:00Z', endedAt: '2026-06-01T03:00:36Z', lastBatchAt: '2026-06-01T03:00:35Z', activeMs: 30000, actualDurationMs: 36000, status: 'complete' },
  ...overrides,
});

test('deep sweep reports exact counts, real proportions and distinct timing scopes', () => {
  const html = renderReport({ ...run([]), night: night() });
  assert.match(html, /<strong>600,000<\/strong>/);
  assert.match(html, /<strong>0<\/strong><span>Mismatches/);
  assert.match(html, /<strong>4<\/strong><span>Shards/);
  assert.match(html, /class="status">complete/);
  assert.match(html, /Cumulative active time<\/dt><dd>2\.000 h \(7,200 s\)/);
  assert.match(html, /Current session active time<\/dt><dd>0\.008 h \(30 s\)/);
  assert.match(html, /Contiguous session duration<\/dt><dd>0\.010 h \(36 s\)/);
  assert.match(html, /Interrupted sessions<\/dt><dd>2/);
  assert.match(html, /Short pilot/);
  assert.match(html, /Initial scan 12\.0 s/);
  for (const [label, percent] of [['below', 50], ['at', 10], ['above', 40]]) {
    assert.ok(html.includes(`value="${percent}" aria-label="${label} cap proportion"`));
  }
  assert.match(html, /Session started<\/dt><dd>2026-06-01 03:00:00 UTC/);
  assert.match(html, /Sensitivity witness/);
  assert.match(html, /Strict comparison<\/dt><dd>false/);
  assert.doesNotMatch(html, /Critical · first mismatch|not line coverage|proposed, not applied/i);
});

test('deep sweep is conditional and handles unavailable counters and all session states', () => {
  assert.doesNotMatch(renderReport(run([])), /id="night-heading"/);
  for (const status of ['running', 'interrupted', 'failed', 'complete']) {
    const html = renderReport({ night: night({ session: { status } }) });
    assert.ok(html.includes(`class="status">${status}`));
    assert.match(html, /Current session active time<\/dt><dd>Not recorded/);
  }
  const missing = renderReport({ night: {} });
  assert.match(missing, /Proportion not available/);
  assert.doesNotMatch(missing, /NaN|undefined|Sensitivity witness|Short pilot/);
  const zero = renderReport({ night: night({ below: '0', at: '0', above: '0' }) });
  assert.doesNotMatch(zero, /<meter/);
  const huge = renderReport({ night: night({ checked: '900719925474099312345' }) });
  assert.match(huge, /900,719,925,474,099,312,345/);
});

test('first mismatch is critical and hostile sweep evidence remains escaped text', () => {
  const attack = '</script><img src=x onerror="alert(1)">';
  const html = renderReport({ night: night({
    mismatches: '1',
    firstMismatch: { args: [attack, 2, 3], observed: attack, expected: false },
    witness: { args: [attack, 9], expected: true, observed: attack, strict: false },
    session: { status: attack, startedAt: attack },
  }) });
  assert.match(html, /<details class="critical"><summary>Critical · first mismatch/);
  assert.match(html, /First anomaly in the recorded sweep/);
  assert.match(html, /Anomaly timestamp<\/dt><dd>Not recorded/);
  assert.match(html, /Independent check method<\/dt><dd>Not recorded in the sweep summary/);
  assert.match(html, /&lt;\/script&gt;&lt;img/);
  assert.doesNotMatch(html, /<img|<script[^>]+src=/);
  assert.equal((html.match(/<script>/g) || []).length, 1);
  assert.doesNotMatch(html.slice(html.indexOf('<script>')), /alert\(1\)|onerror/);
});

const run = results => ({
  id: 'night-42', mode: 'offline', startedAt: '2026-06-01T01:00:00Z',
  finishedAt: '2026-06-01T01:00:12Z', modelCalls: 1, maxCalls: 3,
  total: results.length, results, events: [],
});

test('renders actual mutation evidence, timing and original-baseline denominator', () => {
  const html = renderReport(run([
    mutant({ id: 'detected', disposition: 'detected', initial: evaluation('killed') }),
    mutant(),
    mutant({ id: 'excluded', initial: evaluation('baseline_failed', false) }),
    mutant({ id: 'pending', initial: undefined, verification: undefined, disposition: 'open' }),
  ]));
  assert.match(html, /50\.0% → 100\.0%/);
  assert.match(html, /1 originally killed \+ 1 verified survivors \/ 2 conclusive originals/);
  assert.match(html, /<b>1<\/b> excluded/);
  assert.match(html, /<b>1<\/b> pending evaluation/);
  assert.match(html, /Initial scan 12\.0 s/);
  assert.match(html, /return n <mark>&lt;=<\/mark> max;/);
  assert.match(html, /− &lt;=/);
  assert.match(html, /\+ &lt;/);
  assert.match(html, /Arguments<\/dt><dd>\[\n  3,\n  3\n\]/);
  assert.match(html, /Expected<\/dt><dd>true/);
  assert.match(html, /Actual<\/dt><dd>false/);
  assert.match(html, /0 \(zero-based\)/);
  assert.match(html, /Review and add the proposed case\./);
  assert.match(html, /Sonar gate: <b>Not connected/);
  assert.match(html, /Review required for tested proposals/);
});

test('does not credit unverified, nonconclusive or failed-baseline survivors', () => {
  const html = renderReport(run([
    mutant({ disposition: 'review' }),
    mutant({ verification: evaluation('killed', false) }),
    mutant({ verification: evaluation('survived') }),
    mutant({ initial: evaluation('survived', false) }),
    mutant({ initial: evaluation('timeout') }),
    mutant({ initial: evaluation('error') }),
    mutant({ initial: evaluation('invalid') }),
  ]));
  assert.match(html, /0 originally killed \+ 0 verified survivors \/ 3 conclusive originals/);
  assert.match(html, /<b>4<\/b> excluded/);
});

test('empty and unfinished runs have no invented score or duration', () => {
  const html = renderReport();
  assert.match(html, /N\/A → N\/A/);
  assert.match(html, /No mutation evidence recorded/);
  assert.match(html, /duration pending/);
  assert.match(html, /No events recorded/);
  assert.doesNotMatch(html, /NaN|undefined/);
  assert.match(renderReport({ ...run([]), finishedAt: 'invalid' }), /Initial scan Not available/);
});

test('escapes hostile labels, source, model text and event payloads without script interpolation', () => {
  const attack = '</script><img src=x onerror="alert(1)"><style>body{display:none}</style>';
  const record = mutant(Object.fromEntries(['id', 'file', 'original', 'replacement', 'source', 'exportName', 'contract', 'analysis', 'reason', 'disposition'].map(key => [key, attack])));
  record.proposal = { args: [attack], expected: attack };
  record.verification = { ...evaluation('killed'), evidence: { actual: attack, expected: attack } };
  const html = renderReport({ ...run([record]), id: attack, mode: attack, events: [{ at: attack, type: attack, payload: attack }] });
  assert.doesNotMatch(html, /<img|<style>body\{display:none\}/);
  assert.match(html, /&lt;\/script&gt;&lt;img/);
  assert.equal((html.match(/<script>/g) || []).length, 1);
  assert.equal((html.match(/<\/script>/g) || []).length, 1);
  const executable = html.slice(html.indexOf('<script>'));
  assert.doesNotMatch(executable, /onerror|payload|alert\(1\)/);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href=/);
});

test('chronological log preserves real event payloads and stable equal timestamps', () => {
  const html = renderReport({ ...run([]), events: [
    { at: '2026-06-01T01:00:02Z', type: 'last-event', step: 'verification' },
    { at: '2026-06-01T01:00:01Z', type: 'first-event', mutantId: 'boundary' },
    { at: '2026-06-01T01:00:01Z', type: 'second-event' },
  ] });
  assert.ok(html.indexOf('<strong>first-event') < html.indexOf('<strong>second-event'));
  assert.ok(html.indexOf('<strong>second-event') < html.indexOf('<strong>last-event'));
  assert.match(html, /&quot;mutantId&quot;: &quot;boundary&quot;/);
});

test('portable progressive controls include filters, verified default, print and narrow layouts', () => {
  const html = renderReport(run([mutant({ disposition: 'review' }), mutant()]));
  assert.match(html, /data-filter="verified" aria-pressed="false">Verified <span>1/);
  assert.match(html, /aria-controls="evidence-1"/);
  assert.match(html, /record\.dataset\.status === 'verified'/);
  assert.match(html, /panel\.hidden =/);
  assert.match(html, /window\.print\(\)/);
  assert.match(html, /@media print/);
  assert.match(html, /@media\(max-width:720px\)/);
  assert.match(html, /:focus-visible/);
  assert.match(html, /<details><summary>Chronological event log/);
});

test('verified handoff leads with the recorded case, full source diff and review status', () => {
  const html = renderReport(run([mutant()]));
  const aside = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
  assert.match(aside, /Verified test · review required/);
  assert.match(aside, /NEW case <code>retryEligible\(3, 3\)<\/code>/);
  assert.match(aside, /Original · expected<\/small><strong>true<\/strong>/);
  assert.match(aside, /Mutant · actual<\/small><strong>false<\/strong>/);
  assert.match(html, /return n <mark>&lt;=<\/mark> max;/);
  assert.match(html, /return n <mark>&lt;<\/mark> max;/);
  const detail = html.slice(html.indexOf('<article'), html.indexOf('</article>'));
  assert.ok(detail.indexOf('Source diff') < detail.indexOf('NEW case'));
  assert.ok(detail.indexOf('NEW case') < detail.indexOf('Contract and analysis'));
  assert.match(detail, /<details><summary>Existing test inputs and original evaluation/);
  assert.match(html, /How the score is calculated/);
  assert.doesNotMatch(html, /overnight|<b>0<\/b> excluded|<b>0<\/b> pending evaluation|<b>0<\/b> awaiting records/i);
});

test('long evidence IDs retain full titles without forcing mobile grid width', () => {
  const id = 'abcdef0123456789'.repeat(4);
  const html = renderReport(run([mutant({ id })]));
  assert.match(html, new RegExp(`title="${id}">verified · abcdef0123<`));
  assert.match(html, /grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(html, /\.workspace > \*[^}]+min-width: 0/s);
  assert.match(html, /overflow-wrap: anywhere/);
  assert.match(html, /\.enhanced \.filters \{ display: flex; \}/);
  assert.doesNotMatch(html, /\.workspace\s*\{[^}]*overflow:\s*hidden/s);
});

test('passing evaluations omit fields that were not recorded', () => {
  const html = renderReport(run([mutant({
    initial: { status: 'survived', baselinePassed: true },
    proposal: undefined,
    verification: undefined,
    disposition: 'open',
  })]));
  assert.doesNotMatch(html, /Failed case<\/dt>|Expected<\/dt>|Actual<\/dt>/);
  assert.match(html, /Baseline passed<\/dt><dd>Yes/);
});

test('display timestamps omit milliseconds while raw event evidence preserves them', () => {
  const html = renderReport({ ...run([]),
    startedAt: '2026-06-01T01:00:00.123Z',
    finishedAt: '2026-06-01T01:00:12.123Z',
    events: [{ at: '2026-06-01T01:00:01.456Z', type: 'recorded' }],
  });
  assert.match(html, /Started 2026-06-01 01:00:00 UTC/);
  assert.match(html, /<time>2026-06-01 01:00:01 UTC<\/time>/);
  assert.match(html, /2026-06-01T01:00:01\.456Z/);
  assert.match(html, /Initial scan 12\.0 s/);
});

test('summary selects the first credited proposal, not an unverified status label', () => {
  const html = renderReport(run([
    mutant({ proposal: { args: [1, 3], expected: true }, verification: evaluation('survived') }),
    mutant(),
  ]));
  const aside = html.slice(html.indexOf('<aside'), html.indexOf('</aside>'));
  assert.match(aside, /retryEligible\(3, 3\)/);
  assert.doesNotMatch(aside, /retryEligible\(1, 3\)/);
});
