'use strict';
const get = id => document.getElementById(id);
const {summary:s, audit, eventCount} = JSON.parse(get('data').textContent);
const hash = 'd7feef1dae5650510863cde6b8fd1855681bfc941ec2ec8675f6229f9e564f76';
const num = n => n.toLocaleString('en-US');
const esc = v => String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const clock = iso => iso.slice(11,19);
const verdict = n => n === -1 ? 'Stop' : num(n)+' ms';
const labels = {
  deadline:['Deadline','Exact fit at the deadline','A strict deadline rejects a retry that fits exactly.'],
  noReserve:['Reserve','Time for the request','The changed policy skips the time reserved for the request.'],
  lastRetry:['Last retry','The last allowed retry','The changed policy drops the last permitted attempt.'],
  uncapped:['Delay cap','A missing delay cap','The changed policy allows the backoff to grow past the cap.'],
  hintClipped:['Server hint','A server hint above the cap','The changed policy shortens the minimum wait requested by the server.']
};
const groups = {
  all:['All profiles', s.completed, () => true],
  verified:['Verified', s.verified, r => r.status === 'verified'],
  revised:['Verified after revision', s.repaired, r => r.status === 'verified' && r.checked === 2],
  unresolved:['Unresolved', s.review, r => r.status === 'review'],
  errors:['Errors', s.errors, r => r.status === 'error']
};
const taskState = r => r.status === 'error' ? 'Error' : r.status === 'review' ? 'Unresolved'
  : r.checked === 2 ? 'Verified after revision' : 'Verified';
const tasks = [];
let raw, lines, selected, subset, active = 'all', offset = 0;
const pageSize = 6;
const highlight = 'policy-09036';
const eventsFor = r => lines.slice(r.start-1, r.seq).map(line => JSON.parse(line));
function showModal(title, html) {
  get('dialogTitle').textContent = title;
  get('content').innerHTML = html;
  get('dialog').showModal();
  get('content').scrollTop = 0;
}
function showRun() {
  showModal('Run details', `
  <h3>${esc(s.id)} · Session ${s.session}</h3>
  <p>${s.startedAt} → ${s.endedAt}</p>
  <p>The process clock recorded ${num(s.elapsedMs)} ms. The first and last events span ${num(audit.elapsedMs)} ms.
  The longest gap between successful model responses was ${num(audit.longestGapsMs.modelSuccess)} ms.</p>
  <h3>Activity by hour</h3>
  <table><thead><tr><th>Hour</th><th>Tasks</th><th>Checks</th><th>Replies</th><th>Failed</th></tr></thead>
  <tbody>${audit.hourly.map(h => `<tr><td>${h.hour}</td><td>${num(h.completed)}</td><td>${num(h.checked)}</td><td>${num(h.modelOK)}</td><td>${h.modelFailed}</td></tr>`).join('')}</tbody></table>
  <p>Hour 7 covers the final two minutes. The ${num(s.repaired)} tests verified after revision are included in the ${num(s.verified)} verified tests.</p>
  <h3>What the evidence covers</h3>
  <p>The original run used Omega and local ${esc(s.model)}. Tirion handled one Analyst request in every twelve profiles.
  Every call failure occurred on that route. The log identifies an invalid or unavailable reply and gives no further cause.</p>
  <p>This interactive report was built after the run. It reads all ${num(eventCount)} events from a copy of the original log.
  The browser checks its SHA-256 before displaying recorded decisions. It does not call a model.
  Use <code>node scripts/verify-evidence.js</code> in the project to replay each test. Local records alone cannot prove model identity or absence of human intervention.</p>
  <p>Original JSONL · SHA-256</p><code>${hash}</code>`);
}
function saveLog() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([raw], {type:'application/x-ndjson'}));
  a.download = s.id + '.jsonl';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
function rawEvents() {
  const data = lines.slice(selected.start-1, selected.seq).join('\n');
  showModal(selected.task+' · Raw events',`<p>Original JSON lines ${num(selected.start)}–${num(selected.seq)} · UTC</p><pre>${esc(data)}</pre>`);
}
function budget(row, p) {
  const {attempt,elapsed,hint} = row.input;
  const wait = Math.max(Math.min(attempt * p.base, p.cap),hint);
  const total = elapsed + wait + p.reserve;
  const delta = p.budget - total;
  const tag = delta === 0 ? 'Exact fit' : delta < 0 ? num(-delta)+' ms over' : num(delta)+' ms left';
  const percent = v => (100 * v / Math.max(total,p.budget)).toFixed(4) + '%';
  const amounts = [elapsed,wait,p.reserve,total];
  const parts = ['Elapsed','Wait','Reserve','Total'];
  return `<section class="amounts">
    <div class="eq">
      ${amounts.map((v,i) => `${i ? '<span>'+(i === 3 ? '=' : '+')+'</span>' : ''}<div><b>${num(v)}</b><small>${parts[i]}</small></div>`).join('')}
      <div class="budget${delta < 0 ? ' over' : ''}"><b>${tag}</b><small>Budget ${num(p.budget)} ms</small></div>
    </div>
    <svg class="scale" aria-hidden="true">
      <rect width="${percent(elapsed)}" height="100%"/>
      <rect x="${percent(elapsed)}" width="${percent(wait)}" height="100%"/>
      <rect x="${percent(elapsed+wait)}" width="${percent(p.reserve)}" height="100%"/>
      <line x1="${percent(p.budget)}" x2="${percent(p.budget)}" y1="-4" y2="14"/>
    </svg>
    <div class="parameters">${row.attempt === 2 ? 'Revision' : 'First test'} · Attempt ${attempt} of ${p.limit} · Base ${num(p.base)} ms · Cap ${num(p.cap)} ms · Hint ${num(hint)} ms</div>
  </section>`;
}
function verification(v) {
  const ok = v.reason === 'Verified';
  const message = ok ? 'Fault caught' : v.reason === 'Wrong expectation' ? 'Wrong expectation' : 'Fault survived';
  const numbers = [v.input.elapsed, v.expected, v.actual, v.mutant];
  const headers = ['Elapsed','Expected','Correct','Changed'];
  return `<tr class="${ok ? 'caught' : ''}"><td><b>${v.attempt === 1 ? 'First test' : 'Revision'}</b><small>Event ${v.seq}</small></td>
    ${numbers.map((n,i) => `<td data-label="${headers[i]}">${verdict(n)}</td>`).join('')}
    <td><strong class="${ok ? 'verified' : 'review'}">${message}</strong></td></tr>`;
}
function drawTask() {
  if (!selected) {
    get('case').innerHTML = '<h2>No matching tasks</h2><p>Try a shorter ID or clear the filter.</p><button id="reset">Show all profiles</button>';
    get('reset').onclick = () => filter('all');
    return;
  }
  const events = eventsFor(selected);
  const checks = events.filter(e => e.type === 'verification');
  const analyst = events.find(e => e.type === 'model.end' && e.role === 'Analyst');
  const route = analyst.provider === 'tirion-ollama' ? 'Tirion + Ollama' : 'Ollama';
  const p = selected.policy;
  const heading = `<div class="taskHead"><code>${selected.task}</code><span>${taskState(selected)}</span><button id="events">Raw events <span aria-hidden="true">↗</span></button></div>`;
  let html;
  if (selected.status === 'error') {
    html = `<h2>Analyst request failed</h2><p>${esc(selected.issue)}.</p>
    <div class="issue"><b>${route} · Event ${analyst.seq} · ${clock(analyst.at)} UTC</b>
    <p>The Analyst could not select a target. No test was proposed or verified for this profile.
    The log does not distinguish an invalid reply from an unavailable one.</p></div>
    <h3>Profile to revisit</h3><p>Retry limit ${p.limit} · Base ${p.base} ms · Cap ${p.cap} ms · Reserve ${p.reserve} ms · Budget ${num(p.budget)} ms</p>`;
  } else {
    const [short,title,desc] = labels[selected.plan.target];
    const last = checks.at(-1);
    html = `<h2>${title}</h2><p>${desc}</p>
      ${budget(last,p)}
      <table class="comparison"><thead><tr><th>Proposal</th><th>Elapsed</th><th>Expected</th><th>Correct</th><th>Changed</th><th>Outcome</th></tr></thead>
        <tbody>${checks.map(verification).join('')}</tbody></table>
      <div class="source">Analyst via ${route} · Engineer via Ollama · Independent check ${verdict(last.oracle)}</div>
      <details><summary>Agent handoff · ${clock(analyst.at)} UTC</summary>
      <p><b>Analyst · ${short} · Event ${analyst.seq}</b></p><p>${esc(selected.plan.reason)}</p>
      ${checks.map(v => `<p><b>Engineer · Proposal ${v.attempt}</b> · Attempt ${v.input.attempt} · Elapsed ${num(v.input.elapsed)} ms · Hint ${num(v.input.hint)} ms · Expected ${verdict(v.expected)} · Independent result ${verdict(v.oracle)}</p>
      <p>${esc(v.reason)}. Detected changes · ${v.detected.map(k => labels[k][0]).join(', ') || 'None'}</p>`).join('')}
      <p>Model explanations may contain mistakes. The checker compares the expected answer with the original, an independent calculation and the selected change.</p></details>`;
  }
  get('case').innerHTML = heading + html;
  get('events').onclick = rawEvents;
}
function drawList() {
  const rows = subset.slice(offset,offset+pageSize);
  get('range').textContent = rows.length ? num(offset+1)+'–'+num(offset+rows.length)+' of '+num(subset.length) : 'No results';
  get('back').disabled = offset === 0;
  get('forward').disabled = offset + pageSize >= subset.length;
  get('tasks').innerHTML = rows.map((r,i) =>
    `<button data-index="${i}" aria-pressed="${r === selected}" aria-label="${r.task} · ${taskState(r)}"><code>${r.task}</code><small>${r.plan ? labels[r.plan.target][0] : 'Call failed'}</small></button>`).join('');
}
function select(r) {
  selected = r;
  drawList();
  const list = get('tasks');
  const current = list.querySelector('[aria-pressed=true]');
  if (current && list.scrollWidth > list.clientWidth) {
    list.scrollLeft = current.offsetLeft - list.offsetLeft - 6;
  }
  drawTask();
  if (r && location.hash !== '#'+r.task) history.replaceState(null,'','#'+r.task);
}
function query(prefer) {
  const value = get('search').value.trim().toLowerCase().replace(/^policy-?/,'');
  subset = tasks.filter(t => groups[active][2](t) && t.task.slice(7).includes(value));
  const exact = /^[0-9]{1,5}$/.test(value) ? 'policy-'+value.padStart(5,'0') : prefer;
  const match = subset.find(t => t.task === exact) || subset[0];
  offset = Math.floor(Math.max(0,subset.indexOf(match))/pageSize)*pageSize;
  select(match);
}
function filter(name, prefer) {
  active = name;
  get('search').value = '';
  for (const button of get('filters').children) button.setAttribute('aria-pressed',button.id === name);
  query(prefer || (['all','verified','revised'].includes(name) ? highlight : ''));
}
function move(pages) {
  offset += pages * pageSize;
  select(subset[offset]);
}
function wire() {
  get('filters').innerHTML = Object.entries(groups).map(([name,[title,count]]) =>
    `<button id="${name}"><b>${num(count)}</b><span>${title}</span></button>`).join('');
  get('filters').onclick = e => { const b = e.target.closest('button'); if (b) filter(b.id); };
  get('tasks').onclick = e => {const b = e.target.closest('button'); if (b) select(subset[offset+Number(b.dataset.index)]);};
  get('back').onclick = () => move(-1);
  get('forward').onclick = () => move(1);
  get('search').oninput = () => query();
  get('search').onkeydown = e => { if(e.key === 'Enter') get('case').scrollIntoView({block:'nearest'}); };
  get('details').onclick = showRun;
  get('download').onclick = saveLog;
  get('close').onclick = () => get('dialog').close();
  window.onhashchange = () => filter('all',location.hash.slice(1));
  filter('all',location.hash.slice(1));
}
async function load() {
  const bytes = Uint8Array.from(atob(get('archive').textContent.trim()), ch => ch.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  raw = await new Response(stream).arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), x=>x.toString(16).padStart(2,'0')).join('');
  if (digest !== hash) throw Error('Event checksum mismatch');
  lines = new TextDecoder().decode(raw).trimEnd().split('\n');
  if (lines.length !== eventCount) throw Error('Incomplete log');
  let start;
  for (const line of lines) {
    const e = JSON.parse(line);
    if (e.type === 'task.start') start = e.seq;
    if (e.type === 'task.end') tasks.push({...e,start});
  }
  for (const [,count,matches] of Object.values(groups)) {
    if (tasks.filter(task => matches(task)).length !== count) throw Error('Incorrect totals');
  }
  wire();
  get('details').disabled = get('download').disabled = false;
  get('caption').textContent = `Omega checked ${num(s.checked)} proposed tests against five deliberate changes to a retry policy.`;
  get('elapsed').textContent = new Date(s.elapsedMs).toISOString().slice(11,19);
  get('when').textContent = '22 Dec 2026 · '+clock(s.startedAt)+' – '+clock(s.endedAt)+' UTC';
  get('calls').textContent = `${s.model} · ${num(s.calls)} local calls · ${num(s.tirionCalls)} via Tirion · ${num(s.failedCalls)} failed`;
  get('workspace').hidden = false;
}
load().catch(error => {
  get('caption').textContent = 'Could not verify the embedded log. Open the original file in an up-to-date Chrome or Edge browser. '+error.message;
});
