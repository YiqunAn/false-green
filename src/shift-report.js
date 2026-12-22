import { styles } from './report-assets.js';
import { faults } from './shift-policy.js';

const shiftStyles = `
body { overflow-wrap:anywhere; font-variant-numeric:tabular-nums }
header,nav,.line,.timing { display:flex; align-items:center; flex-wrap:wrap; gap:12px }
nav { font-size:12px }
a { color:var(--forest); font-weight:650; text-underline-offset:3px }
.timing { justify-content:space-between; margin:2px 0 16px }
.timing small { display:block; margin-top:6px }
.timing b { font:600 16px Consolas,monospace }
.hero { grid-template-columns:minmax(0,4fr) minmax(0,6fr) }
.score .big { color:var(--lime); font-size:clamp(36px,4vw,54px); letter-spacing:-2px; line-height:1.2 }
.score .line { margin:12px 0; gap:20px }
.line span { flex:1 }
.line b { display:block; font-size:20px }
.score .line small { color:#d2e1d4 }
.aside h2 { margin:4px 0 }
.comparison { background:var(--paper); border-radius:6px; padding:10px 12px }
.comparison strong { font-size:18px }
.gaps { display:grid; grid-template-columns:3fr 2fr; gap:24px; margin:20px 0 }
table { width:100%; border-collapse:collapse; font-size:13px }
td, th { padding:6px 0 6px 10px; text-align:right; border-bottom:1px solid var(--line) }
th:first-child { font-weight:500; text-align:left; padding-left:0 }
thead th { font-size:11px; color:var(--muted) }
.bar { background:#e4e9e1; display:flex; height:7px; border-radius:5px; overflow:hidden }
.bar i { background:#29734a }
.bar i+i { background:#c98523 }
.notice { border-left:3px solid #b0711b; padding-left:12px }
.note { font-size:13px }
@media(max-width:760px) {
 .hero,.gaps { grid-template-columns:minmax(0,1fr) }
 nav { width:100% }
 th:nth-child(2),td:nth-child(2) { display:none }
 .line,.score .line { gap:8px }
}
`;

const esc = value => String(value ?? 'Unknown').replace(/[&<>"']/g, ch =>
  ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch]);
const valid = n => Number.isSafeInteger(n) && n >= 0;
const num = n => valid(n) ? n.toLocaleString('en-US') : '—';
const decision = n => n === -1 ? 'Stop (−1)' : valid(n) ? `Wait ${num(n)} ms` : '—';
const name = key => esc(Object.hasOwn(faults, key) ? faults[key] : key);
const stamp = iso => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : 'Pending';
function clock(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function confirmed({ status, evidence: e, plan }) {
  return status === 'verified' && Number.isSafeInteger(e?.actual) && Number.isSafeInteger(e.mutant) &&
    e.actual === e.expected && e.actual === e.oracle && e.actual !== e.mutant &&
    Array.isArray(e.detected) && e.detected.includes(plan?.target);
}

function sample(row) {
  const { policy: p = {}, plan = {}, evidence: e = {} } = row;
  const x = e.input ?? {};
  return `<h2>${name(plan.target)}</h2>
<p>Attempt <b>${num(x.attempt)}</b> of ${num(p.limit)} · ${num(x.elapsed)} ms elapsed · Server hint ${num(x.hint)} ms</p>
<div class="comparison"><div><small>Original policy</small><strong>${decision(e.actual)}</strong></div>
<div><small>With the change</small><strong>${decision(e.mutant)}</strong></div></div>
<p class="note">Expected <b>${decision(e.expected)}</b> · Independent check <b>${decision(e.oracle)}</b></p>
<small>Base ${num(p.base)} ms · Cap ${num(p.cap)} ms · Reserve ${num(p.reserve)} ms · Budget ${num(p.budget)} ms</small>
<details><summary>Task ${esc(row.task)} · ${num(row.checked)} proposal ${row.checked === 1 ? 'check' : 'checks'}</summary>
<p>${esc(plan.reason)}</p><p>Verifier result · ${esc(e.reason)}</p>
<p>Changes detected · ${Array.isArray(e.detected) && e.detected.length ? e.detected.map(name).join(' / ') : 'None recorded'}</p></details>`;
}

function breakdown(targets) {
  const keys = [...new Set([...Object.keys(faults), ...Object.keys(targets)])];
  const rows = keys.map(key => {
    const { verified, review } = Object.hasOwn(targets, key) ? targets[key] ?? {} : {};
    const total = valid(verified) && valid(review) ? verified + review : 0;
    return { key, verified, review, total };
  });
  const max = Math.max(1, ...rows.map(r => r.total));
  const width = value => valid(value) ? 100 * value / max : 0;
  return `<table aria-label="Task outcomes by selected change"><thead><tr><th>Selected change</th><th>Volume</th>
<th class="verified">Verified</th><th class="review">Review</th></tr></thead><tbody>${rows.map(r =>
    `<tr><th scope="row">${name(r.key)}${r.total ? '' : ' <small>· No results</small>'}</th>
<td><div class="bar" aria-hidden="true"><i style="width:${width(r.verified)}%"></i><i style="width:${width(r.review)}%"></i></div></td>
<td>${num(r.verified)}</td><td>${num(r.review)}</td></tr>`).join('')}</tbody></table>`;
}

export function renderShift(s = {}) {
  const examples = Array.isArray(s.examples) ? s.examples.filter(Boolean) : [];
  const lead = examples.find(confirmed);
  const pending = examples.find(row => row.status === 'review');
  const others = examples.filter(row => row !== lead);
  const status = ['complete', 'running', 'failed', 'exhausted', 'interrupted'].includes(s.status) ? s.status : 'unknown';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>False Green · Retry policy report</title><style>${styles}${shiftStyles}</style></head><body>
<header><svg class="mark" viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="9" fill="#143d2d"/>
<path d="M7 18l6 6L26 11" fill="none" stroke="#dcfa75" stroke-width="4" stroke-linecap="round"/></svg>
<span class="brand">False Green</span><span class="run">${esc(s.id)} · Session ${num(s.session)}</span>
<nav aria-label="Evidence"><a href="shift.jsonl">Event log</a><a href="shift.json">Session data</a></nav></header>
<main><div class="timing"><div><div class="eyebrow">Night Shift · ${status}</div><h1>Retry policy report</h1>
<small>${stamp(s.startedAt)} → ${stamp(s.endedAt)}</small></div>
<div><b>${clock(s.elapsedMs)}${s.targetMs === 0 ? '' : ' / ' + clock(s.targetMs)}</b>
<small>${s.targetMs === 0 ? 'Pilot session · elapsed time' : 'Session time / target'}</small></div></div>
<section class="hero" aria-label="Session results"><div class="score"><div class="eyebrow">Tests ready for review</div>
<strong class="big">${num(s.verified)}</strong> from ${num(s.completed)} finished ${s.completed === 1 ? 'task' : 'tasks'}
<p>Omega checked ${num(s.checked)} ${s.checked === 1 ? 'proposal' : 'proposals'} against the original retry policy, an independent calculation and deliberate changes.</p>
<div class="line"><span><b>${num(s.repaired)}</b><small>After revision</small></span>
<span><b>${num(s.review)}</b><small>Unresolved</small></span><span><b>${num(s.errors)}</b><small>Task errors</small></span></div>
<div class="muted">${esc(s.model)} · ${num(s.calls)} model ${s.calls === 1 ? 'call' : 'calls'} · ${num(s.tirionCalls)} via Tirion · ${num(s.failedCalls)} failed</div></div>
<aside class="aside"><div class="eyebrow">${lead ? 'First test to review' : 'Review queue'}</div>
${lead ? sample(lead) : '<h2>No verified example to show</h2><p>Check the event log for the latest handoff.</p>'}</aside></section>
<section class="gaps" aria-label="Open work"><div><h2>Where tests are missing</h2>${breakdown(s.byTarget ?? {})}
<small>Each task counts once under its chosen change. Task errors appear separately.</small></div>
<div><h2>What needs attention</h2>
${pending ? `<div class="notice"><p><b>${name(pending.plan?.target)}</b></p><p>${esc(pending.evidence?.reason)} · Task ${esc(pending.task)}</p></div>`
    : `<p>${s.review ? 'See the event log for unresolved proposals.' : 'No unresolved proposal shown in this sample.'}</p>`}
${s.errors || s.failedCalls ? '<p class="critical">Inspect failed tasks and model calls in the event log.</p>' : ''}
<p class="note">Review each proposed test before adding it. These results cover simulated policy changes in this session only.</p></div></section>
${others.map(row => `<details><summary>${confirmed(row) ? 'Verified' : 'Needs review'} · ${esc(row.task)} · ${name(row.plan?.target)}</summary>${sample(row)}</details>`).join('')}
</main></body></html>`;
}
