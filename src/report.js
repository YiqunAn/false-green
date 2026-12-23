import { styles, script } from './report-assets.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const json = value => value === undefined ? 'Not recorded' : JSON.stringify(value, null, 2) ?? 'Not recorded';
const date = value => {
  const parsed = value == null ? Number.NaN : Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC') : 'Not recorded';
};
const conclusive = evaluation => evaluation?.baselinePassed === true && ['killed', 'survived'].includes(evaluation.status);
const credited = record => record.initial?.status === 'survived' && conclusive(record.initial) && record.disposition === 'verified' && record.verification?.baselinePassed === true && record.verification.status === 'killed';
const row = (label, value) => `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`;
const pretty = value => `<pre>${escape(json(value))}</pre>`;

function evaluationView(label, evaluation) {
  if (!evaluation) return `<h3>${label}</h3><p class="muted">Not recorded</p>`;
  return `<h3>${escape(label)}</h3><dl>${row('Status', evaluation.status)}${typeof evaluation.baselinePassed === 'boolean' ? row('Baseline passed', evaluation.baselinePassed ? 'Yes' : 'No') : ''}${Number.isInteger(evaluation.failedCase) ? row('Failed case', `${evaluation.failedCase} (zero-based)`) : ''}${evaluation.evidence?.expected !== undefined ? row('Expected', json(evaluation.evidence.expected)) : ''}${evaluation.evidence?.actual !== undefined ? row('Actual', json(evaluation.evidence.actual)) : ''}</dl>${evaluation.evidence ? `<details><summary>Full evaluation evidence</summary>${pretty(evaluation.evidence)}</details>` : ''}`;
}

function detail(record, index) {
  const source = typeof record.source === 'string' ? record.source.split('\n') : [];
  const line = source[record.line - 1];
  const offset = record.column - 1;
  const original = String(record.original ?? '');
  const exact = typeof line === 'string' && Number.isInteger(offset) && offset >= 0 && original.length > 0 && line.slice(offset, offset + original.length) === original;
  const syntax = exact ? `${escape(line.slice(0, offset))}<mark>${escape(original)}</mark>${escape(line.slice(offset + original.length))}` : escape(line ?? 'Source line not recorded');
  const changed = exact ? `${escape(line.slice(0, offset))}<mark>${escape(record.replacement)}</mark>${escape(line.slice(offset + original.length))}` : '';
  return `<article class="detail" id="evidence-${index}" tabindex="-1" aria-label="Mutation ${escape(record.id)}">
<span class="eyebrow" title="${escape(record.id)}">${escape(record.disposition)} · ${escape(String(record.id ?? '').slice(0, 10))}</span><h2>${escape(record.exportName || record.file || 'Mutation')}</h2>
<p class="location">${escape(record.file)}:${escape(record.line)}:${escape(record.column)} · one-based</p>
<h3>Source diff · in-memory mutation experiment</h3>
<div class="source-diff"><div><small>Original · − ${escape(record.original)}</small><code class="code">${syntax}</code></div><div><small>Mutant · + ${escape(record.replacement)}</small><code class="code">${exact ? changed : 'Source position could not be matched to the recorded original token.'}</code></div></div>
${proposalView(record)}
<details><summary>Contract and analysis</summary><p>${escape(record.contract || 'Not recorded')}</p><p>${escape(record.reason || 'Not recorded')}</p><p>${escape(record.analysis || 'No analyst handoff recorded.')}</p></details>
<details><summary>Existing test inputs and original evaluation</summary>${pretty(record.cases)}${evaluationView('Original test evaluation', record.initial)}</details>
${record.verification ? `<details><summary>Proposal verification evidence</summary>${evaluationView('Proposal verification', record.verification)}</details>` : ''}
</article>`;
}

function proposalView(record) {
  if (!record.proposal) return '<p class="muted">No proposal recorded.</p>';
  const verified = credited(record);
  const args = Array.isArray(record.proposal.args) ? record.proposal.args.map(value => JSON.stringify(value)).join(', ') : null;
  const call = args === null ? json(record.proposal.args) : `${record.exportName || 'Recorded function'}(${args})`;
  return `<section class="proposal"><div class="eyebrow">${verified ? 'Verified test · review required' : 'Proposed test · not verified'}</div><h3>NEW case <code>${escape(call)}</code></h3><div class="comparison"><div><small>Original · expected</small><strong>${escape(json(record.proposal.expected))}</strong></div><div><small>${verified ? 'Mutant · actual' : 'Recorded verification · actual'}</small><strong>${escape(json(record.verification?.evidence?.actual))}</strong></div></div><details><summary>PROPOSAL test inputs</summary><dl>${row('Arguments', json(record.proposal.args))}${row('Expected', json(record.proposal.expected))}</dl></details></section>`;
}

const countValue = value => {
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  if (Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  return null;
};
const number = value => countValue(value)?.toLocaleString('en-US') ?? 'Not recorded';
const elapsed = value => typeof value === 'number' && Number.isFinite(value) && value >= 0
  ? `${(value / 3600000).toFixed(3)} h (${(value / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })} s)` : 'Not recorded';

function nightView(night) {
  if (!night || typeof night !== 'object') return '';
  const session = night.session ?? {};
  const status = ['running', 'interrupted', 'failed', 'complete'].includes(session.status) ? session.status : 'Not recorded';
  const parts = ['below', 'at', 'above'].map(key => ({ key, value: countValue(night[key]) }));
  const sum = parts.every(part => part.value !== null) ? parts.reduce((total, part) => total + part.value, 0n) : null;
  const distribution = parts.map(({ key, value }) => {
    const percent = sum > 0n ? Number(value * 10000n / sum) / 100 : null;
    return `<div class="cap-part"><span>${key[0].toUpperCase() + key.slice(1)} cap <b>${number(night[key])}</b></span>${percent === null ? '<small>Proportion not available</small>' : `<meter min="0" max="100" value="${percent}" aria-label="${key} cap proportion">${percent}%</meter><small>${percent}%</small>`}</div>`;
  }).join('');
  const anomaly = night.firstMismatch;
  const pilot = typeof session.actualDurationMs === 'number' && session.actualDurationMs >= 0 && session.actualDurationMs < 3600000;
  return `<section class="night" aria-labelledby="night-heading"><div class="sectionhead"><div><div class="eyebrow">Deep sweep · recorded evidence</div><h2 id="night-heading">Distinct input triples</h2></div><span class="status">${escape(status)}</span></div>
<div class="night-totals"><div><strong>${number(night.checked)}</strong><span>Total distinct input triples checked</span></div><div class="${anomaly || countValue(night.mismatches) > 0n ? 'critical' : ''}"><strong>${number(night.mismatches)}</strong><span>Mismatches</span></div><div><strong>${number(night.totalShards ?? night.config?.shards)}</strong><span>Shards</span></div></div>
<div class="cap-distribution" role="group" aria-label="Recorded below, at and above cap proportions">${distribution}</div>
<p class="muted">${pilot ? 'Short pilot · under one hour in this session. ' : ''}Recorded sweep evidence only. No official eligibility claim.</p>
<dl>${row('Cumulative active time', elapsed(night.activeMs))}${row('Current session active time', elapsed(session.activeMs))}${row('Contiguous session duration', elapsed(session.actualDurationMs))}${row('Interrupted sessions', number(night.interruptions))}</dl>
<details><summary>Sweep timing and session evidence</summary><dl>${row('Sweep started', date(night.startedAt))}${row('Session ID', number(session.id))}${row('Session started', date(session.startedAt))}${row('Session ended', date(session.endedAt))}${row('Last batch', date(session.lastBatchAt))}</dl><p class="muted">Cumulative active time spans sessions. Current session active time excludes inactive time. Contiguous duration is the recorded elapsed time for this session, not cumulative night hours.</p></details>
${anomaly ? `<details class="critical"><summary>Critical · first mismatch</summary><p>First anomaly in the recorded sweep</p><dl>${row('Anomaly timestamp', date(anomaly.at ?? anomaly.timestamp))}${row('Arguments', json(anomaly.args))}${row('Observed', json(anomaly.observed))}${row('Expected', json(anomaly.expected))}${row('Independent check method', 'Not recorded in the sweep summary')}</dl></details>` : ''}
${night.witness ? `<details><summary>Sensitivity witness</summary><dl>${row('Arguments', json(night.witness.args))}${row('Expected', json(night.witness.expected))}${row('Observed', json(night.witness.observed))}${row('Strict comparison', json(night.witness.strict))}</dl></details>` : ''}</section>`;
}

/** Render a portable offline report. All run content is escaped into HTML, never executable code. */
export function renderReport(summary = {}) {
  const results = Array.isArray(summary.results) ? summary.results.filter(record => record && typeof record === 'object') : [];
  const events = Array.isArray(summary.events) ? summary.events.filter(event => event && typeof event === 'object') : [];
  const eligible = results.filter(record => conclusive(record.initial));
  const killed = eligible.filter(record => record.initial.status === 'killed').length;
  const added = eligible.filter(credited).length;
  const denominator = eligible.length;
  const percentage = count => denominator ? `${(count / denominator * 100).toFixed(1)}%` : 'N/A';
  const pending = results.filter(record => !record.initial).length;
  const excluded = results.length - denominator - pending;
  const total = Number.isInteger(summary.total) && summary.total >= 0 ? summary.total : results.length;
  const unreported = Math.max(0, total - results.length);
  const start = Date.parse(summary.startedAt);
  const end = summary.finishedAt == null ? Number.NaN : Date.parse(summary.finishedAt);
  const duration = Number.isFinite(start) && Number.isFinite(end) && end >= start ? `${((end - start) / 1000).toFixed(1)} s` : summary.finishedAt == null ? 'In progress · duration pending' : 'Not available';
  const statuses = ['verified', 'review', 'detected', 'open', 'error'];
  const other = results.filter(record => !statuses.includes(record.disposition)).length;
  const filter = (key, label, count) => `<button type="button" data-filter="${key}" aria-pressed="${key === 'all'}">${label} <span>${count}</span></button>`;
  const bars = (label, count, before = false) => `<div class="barrow"><span>${label}</span><div class="track"><div class="fill ${before ? 'before' : ''}" style="width:${denominator ? count / denominator * 100 : 0}%"></div></div><strong>${percentage(count)}</strong></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>False Green — Morning report</title><style>${styles}</style></head><body>
<header><svg class="mark" viewBox="0 0 44 44" aria-hidden="true"><rect width="44" height="44" rx="11" fill="#172920"/><path d="m9 23 7 7 16-17" fill="none" stroke="#53765a" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="m13 20 7 7 15-16" fill="none" stroke="#dcfa75" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="brand">False Green</span><div class="run">RUN ${escape(summary.id || 'Not recorded')}<br>${escape(summary.mode || 'Not recorded')} mode</div><button class="js-only" id="print" type="button">Print report</button></header>
<main><div class="eyebrow">Run evidence · developer handoff</div><h1>Morning report</h1><div class="meta">Started ${escape(date(summary.startedAt))} · Finished ${escape(summary.finishedAt == null ? 'Pending' : date(summary.finishedAt))}<br>Initial scan ${escape(duration)}</div>
<section class="hero" aria-label="Mutation score"><div class="score"><div class="scorehead"><div><div class="eyebrow">Mutation score</div><strong>${percentage(killed)} → ${percentage(killed + added)}</strong></div><span class="muted">${denominator} conclusive</span></div>${bars('BEFORE', killed, true)}${bars('WITH PROPOSALS', killed + added)}<p class="muted">${killed} originally killed + ${added} verified survivors / ${denominator} conclusive originals.</p></div><aside class="aside">${results.find(credited) ? proposalView(results.find(credited)) : '<div class="eyebrow">Review queue</div><p>No verified proposed test recorded.</p>'}<p class="muted">Review required for tested proposals. Mutations are experiments in memory.</p></aside></section>
<div class="stats"><span><b>${total}</b> total mutations</span><span><b>${denominator}</b> scored</span>${excluded ? `<span><b>${excluded}</b> excluded</span>` : ''}${pending ? `<span><b>${pending}</b> pending evaluation</span>` : ''}${unreported ? `<span><b>${unreported}</b> awaiting records</span>` : ''}<span>Model calls <b>${escape(summary.modelCalls ?? 'Not recorded')} / ${escape(summary.maxCalls ?? 'Not recorded')}</b></span><span>Sonar gate: <b>Not connected</b></span></div>
<details class="math"><summary>How the score is calculated</summary><p class="muted">Only original evaluations with a passing baseline and killed/survived status enter the denominator. Invalid, error, timeout and failed-baseline evaluations are excluded. Only passing-baseline, killed verifications of original survivors receive additional credit.</p></details>
${nightView(summary.night)}
<section aria-labelledby="evidence-heading"><div class="sectionhead"><h2 id="evidence-heading">Mutation evidence</h2><span class="muted">${results.length} recorded · inspect the change, then the proof</span></div><nav class="filters js-only" aria-label="Filter mutation evidence">${filter('all', 'All', results.length)}${statuses.map(status => filter(status, status[0].toUpperCase() + status.slice(1), results.filter(record => record.disposition === status).length)).join('')}${other ? filter('other', 'Other', other) : ''}</nav>
${results.length ? `<div class="workspace"><div class="records" aria-label="Mutations">${results.map((record, index) => `<button type="button" class="record" data-status="${statuses.includes(record.disposition) ? record.disposition : 'other'}" aria-controls="evidence-${index}" aria-pressed="false"><span class="status ${statuses.includes(record.disposition) ? record.disposition : ''}">${escape(record.disposition || 'Unknown')}</span><br>${escape(record.exportName || record.id)}<small>${escape(record.file)}:${escape(record.line)}:${escape(record.column)}</small></button>`).join('')}<p id="no-matches" hidden>No matching mutations.</p></div><div>${results.map(detail).join('')}</div></div>` : '<div class="empty">No mutation evidence recorded. No score can be inferred from an empty run.</div>'}</section>
<details><summary>Chronological event log · ${events.length} events</summary><ol class="events">${events.map((event, index) => ({ event, index, at: Date.parse(event.at) })).sort((a, b) => (Number.isFinite(a.at) ? a.at : Infinity) - (Number.isFinite(b.at) ? b.at : Infinity) || a.index - b.index).map(({ event }) => `<li><time>${escape(date(event.at))}</time> · <strong>${escape(event.type || 'Unspecified event')}</strong>${pretty(event)}</li>`).join('') || '<li>No events recorded.</li>'}</ol></details>
</main><footer>False Green · Evidence before confidence. All timestamps UTC. Works offline with no network dependencies.</footer><script>${script}</script></body></html>`;
}
