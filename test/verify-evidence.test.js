import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readRun } from '../scripts/replay-shift.js';
import {sessionClock, verifyEvidence} from '../scripts/verify-evidence.js';

test('CLI replay selects a known, direct child of the project runs directory', () => {
  const folder = fileURLToPath(new URL('../runs/overnight-1223-010600', import.meta.url));
  const lines = readRun(folder);
  assert.equal(lines.length, 148575);
  assert.equal(JSON.parse(lines[0]).config.id, 'overnight-1223-010600');
  assert.throws(() => readRun(fileURLToPath(new URL('../evidence', import.meta.url))), /under runs/);
  assert.throws(() => readRun(folder + '/shift.jsonl'), /under runs/);
});

test('archived session replays every proposal and preserves the exact-fit repair', () => {
  const {eventCount, summary, audit, rows} = verifyEvidence('policy-09036');
  assert.equal(eventCount, 148575);
  assert.equal(summary.checked, 21995);
  assert.equal(summary.completed, 20647);
  assert.equal(summary.verified, 19886);
  assert.equal(summary.review, 732);
  assert.equal(summary.errors, 29);
  assert.equal(audit.elapsedMs, 21720559);
  assert.equal(audit.reportedMs, 21720558);
  assert.deepEqual([rows[0].seq, rows.at(-1).seq], [65099, 65108]);
  assert.equal(rows[2].provider, 'tirion-ollama');
  assert.equal(rows[2].answer.target, 'deadline');
  assert.deepEqual(rows.filter(e => e.type === 'verification')
    .map(e => [e.input.elapsed, e.expected, e.actual, e.oracle, e.mutant]),
    [[250,250,250,250,250],[500,250,250,250,-1]]);
});

// Tiny in-memory inputs for clock validation only.
function clockFixture() {
  const times = ['00:00:00', '02:00:00', '06:00:00'];
  return ['session.start', 'task.start', 'session.end'].map((type, i) => ({
    seq:i+1, type, session:1, at:'2026-12-20T' + times[i] + 'Z',
    ...(i === 2 ? {status:'complete', elapsedMs:21600000} : {}),
  }));
}

test('session clock rejects stitched, reordered, incomplete and inconsistent records', () => {
  assert.equal(sessionClock(clockFixture()), 21600000);
  for (const edit of [
    log => {log[1].session = 2;},
    log => {log[1].type = 'session.start';},
    log => {log[1].seq++;},
    log => {log[1].at = '2026-12-19T23:00:00Z';},
    log => {log[0].at = '2026-12-15T00:00:00Z';},
    log => {log[2].status = 'interrupted';},
    log => {log[2].elapsedMs--;},
    log => {log[2].elapsedMs += 10000;},
  ]) {
    const log = clockFixture();
    edit(log);
    assert.throws(() => sessionClock(log), assert.AssertionError);
  }
});
