// Read-only audit of one specific archived session. No model or npm install required.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { replay } from './replay-shift.js';
import { renderShift } from '../src/shift-report.js';

const id = 'overnight-1223-010600';
const base = new URL('../evidence/' + id + '/', import.meta.url);
const example = 'policy-09036';
const original = 'd7feef1dae5650510863cde6b8fd1855681bfc941ec2ec8675f6229f9e564f76';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hour = 3_600_000;

function readArchive() {
  // The manifest never supplies paths to read.
  const names = ['index.html', 'shift.json', 'shift.jsonl.gz', 'audit.json', example + '.jsonl'];
  const files = new Map(names.map(name => [name, readFileSync(new URL(name, base))]));
  const sums = names.map(name => digest(files.get(name)) + '  ' + name);
  assert.equal(readFileSync(new URL('SHA256SUMS', base), 'utf8'), sums.join('\n') + '\n', 'Archive checksum mismatch');
  const raw = gunzipSync(files.get('shift.jsonl.gz'), { maxOutputLength: 40_680_814 });
  assert.equal(digest(raw), original, 'Event log checksum mismatch');
  const lines = raw.toString('utf8').trimEnd().split('\n');
  const excerpt = lines.slice(65098, 65108).join('\n') + '\n';
  assert.equal(files.get(example + '.jsonl').toString(), excerpt, 'Excerpt differs from original events');
  return {
    events: lines.map(line => JSON.parse(line)),
    summary: JSON.parse(files.get('shift.json')),
    audit: JSON.parse(files.get('audit.json')),
    html: files.get('index.html').toString(),
  };
}

export function sessionClock(events) {
  const start = events[0], end = events.at(-1);
  assert.equal(start.type, 'session.start');
  assert.equal(end.type, 'session.end');
  assert.equal(end.status, 'complete');
  const from = Date.parse(start.at), to = Date.parse(end.at);
  assert.ok(from >= Date.parse('2026-12-16T18:31:00Z') && to <= Date.parse('2026-12-23T18:29:00Z'), 'Outside event window');
  const elapsed = to - from;
  assert.ok(elapsed >= 6 * hour && end.elapsedMs >= 6 * hour, 'Short session');
  assert.ok(Math.abs(elapsed - end.elapsedMs) <= 5000, 'Clocks disagree');
  let previous = from;
  for (const [index, event] of events.entries()) {
    assert.equal(event.session, 1, 'Multiple sessions');
    assert.equal(event.seq, index + 1, 'Missing or reordered event');
    if (event.type.startsWith('session.')) assert.ok(index === 0 || index === events.length - 1, 'Extra session boundary');
    const time = Date.parse(event.at);
    assert.ok(time >= previous, 'Invalid or backwards timestamp');
    previous = time;
  }
  return elapsed;
}

function verifyActivity(events, audit, summary) {
  const from = Date.parse(events[0].at);
  const hourly = Array.from({length: Math.ceil(audit.elapsedMs / hour)}, (_, i) =>
    ({hour:i+1, completed:0, checked:0, modelOK:0, modelFailed:0}));
  let previous = from, longest = 0, tirion = 0, calls = 0, failed = 0;
  for (const [i, event] of events.entries()) {
    const time = Date.parse(event.at);
    const bin = hourly[Math.max(0, Math.ceil((time - from) / hour) - 1)];
    if (event.type === 'task.end') {
      bin.completed++;
      bin.checked += event.checked;
    }
    if (event.type !== 'model.end') continue;
    const request = events[i-1];
    assert.equal(request.type, 'model.start');
    for (const key of ['task','provider','role','attempt']) assert.equal(request[key], event[key]);
    calls++;
    if (event.provider === 'tirion-ollama') tirion++;
    if (event.ok) {
      longest = Math.max(longest, time - previous);
      previous = time;
      bin.modelOK++;
    } else {
      failed++;
      bin.modelFailed++;
    }
  }
  assert.equal(events.filter(e => e.type === 'model.start').length, calls);
  assert.equal(Math.max(longest, Date.parse(events.at(-1).at) - previous), audit.longestGapsMs.modelSuccess);
  assert.deepEqual(hourly, audit.hourly);
  assert.deepEqual([calls, failed, tirion], [summary.calls, summary.failedCalls, summary.tirionCalls]);
  assert.deepEqual([calls, calls-failed, failed], [audit.models.started, audit.models.succeeded, audit.models.failed]);
}

export function verifyEvidence(trace) {
  const {events, summary, audit, html} = readArchive();
  assert.equal(sessionClock(events), audit.elapsedMs);
  assert.equal(audit.reportedMs, events.at(-1).elapsedMs);
  assert.equal(events[0].config.id, id);
  assert.deepEqual([summary.id, summary.startedAt, summary.endedAt, summary.elapsedMs],
    [id, events[0].at, events.at(-1).at, audit.reportedMs]);
  verifyActivity(events, audit, summary);
  const result = replay(events);
  const checked = events.filter(e => e.type === 'verification').length;
  const totals = [result.completed, result.verified, result.review, result.errors, checked];
  const t = audit.tasks;
  assert.deepEqual(totals, [t.completed, t.verified, t.review, t.error, t.checked]);
  assert.deepEqual(totals, [summary.completed, summary.verified, summary.review, summary.errors, summary.checked]);
  assert.equal(result.revisions, summary.repaired);
  assert.ok(renderShift(summary) === html, 'Morning report differs from the session summary');
  const rows = trace ? events.filter(e => e.task === trace) : [];
  if (trace) assert.ok(rows.length > 0, 'Task not found');
  return {summary, audit, eventCount:events.length, rows};
}

function main(args) {
  if (args.length && !(args.length === 2 && args[0] === '--trace' && /^policy-\d{5}$/.test(args[1]))) {
    throw new Error('Usage: node scripts/verify-evidence.js [--trace policy-09036]');
  }
  const {summary:s, audit, eventCount, rows} = verifyEvidence(args[1]);
  console.log('PASS  SHA-256, single session, activity, test replay and morning report');
  console.log('%s  |  %d events  |  %d ms', s.id, eventCount, s.elapsedMs);
  console.log('%s to %s', s.startedAt, s.endedAt);
  console.log('%d calls, %d via Tirion, %d failed', s.calls, s.tirionCalls, s.failedCalls);
  console.log('%d profiles, %d proposals checked', s.completed, s.checked);
  console.log('%d verified (%d on revision), %d for review, %d errors', s.verified, s.repaired, s.review, s.errors);
  console.log('Longest gap between successful responses including endpoints: %d ms', audit.longestGapsMs.modelSuccess);
  console.log('Local consistency only. Human absence and model identity cannot be inferred.');
  for (const row of rows) console.log(JSON.stringify(row));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error('Evidence verification failed:', error.message.slice(0, 300));
    process.exitCode = 1;
  }
}
