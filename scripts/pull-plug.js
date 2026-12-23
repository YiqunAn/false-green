import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const compareIds = (a, b) => a.localeCompare(b);
const initialStep = id => `crew:${encodeURIComponent(id)}:initial`;
const lineFor = e => `${e.seq} ${e.type}${e.mutantId ? ` ${e.mutantId}` : ''}${e.step ? ` ${e.step}` : ''}${e.role ? ` ${e.role}` : ''}${e.status ? ` ${e.status}` : ''}`;

function snapshot(path) {
  const db = new DatabaseSync(join(path, 'ledger.sqlite'), { readOnly: true });
  try {
    return {
      run: JSON.parse(db.prepare('SELECT value FROM run WHERE id=1').get().value),
      events: db.prepare('SELECT seq,value FROM events ORDER BY seq').all()
        .map(r => ({ ...JSON.parse(r.value), seq: Number(r.seq) })),
      results: db.prepare('SELECT mutant,value FROM results ORDER BY mutant').all()
        .map(r => ({ id: r.mutant, ...JSON.parse(r.value) })),
      calls: Number(db.prepare('SELECT count(*) AS n FROM calls').get().n),
    };
  } finally {
    db.close();
  }
}

// Pure checker: all evidence is supplied by the caller; importing never runs a scan.
export function checkProof(before, after, trigger) {
  const ids = before.run.mutants.map(m => m.id);
  assert.ok(ids.length >= 2 && new Set(ids).size === ids.length, 'Unique mutant manifest required');
  assert.deepEqual(after.run.mutants, before.run.mutants);
  assert.deepEqual(after.run.config, before.run.config);
  assert.equal(before.run.config.live, false);
  assert.equal(before.run.finishedAt, null);
  assert.ok(typeof after.run.finishedAt === 'string' && Number.isFinite(Date.parse(after.run.finishedAt)));
  for (const s of [before, after]) {
    assert.equal(s.calls, 0, 'No model calls allowed');
    assert.deepEqual(s.events.map(e => e.seq), s.events.map((_, i) => i + 1), 'Event sequence must be unique and contiguous');
    assert.ok(!s.events.some(e => e.type.startsWith('model.')), 'Model event forbidden');
    for (const e of s.events) {
      if (e.mutantId !== undefined) assert.ok(ids.includes(e.mutantId), 'Unknown event mutant');
      assert.ok(!['step.failed', 'run.interrupted', 'budget.skipped'].includes(e.type), 'Unexpected failure event');
    }
    assert.equal(new Set(s.results.map(r => r.id)).size, s.results.length, 'Duplicate result');
    for (const r of s.results) {
      assert.ok(ids.includes(r.id));
      assert.equal(r.initial.baselinePassed, true);
      assert.ok(['killed', 'survived'].includes(r.initial.status));
      assert.equal(r.disposition, r.initial.status === 'killed' ? 'detected' : 'open');
      assert.equal(r.proposal, undefined);
      assert.equal(r.verification, undefined);
    }
  }
  assert.deepEqual(after.events.slice(0, before.events.length), before.events, 'Durable history changed');
  const completed = before.results.map(r => r.id);
  assert.ok(completed.length > 0, 'No completed work before kill');
  assert.ok(ids.includes(trigger.mutantId) && !completed.includes(trigger.mutantId), 'Trigger must be a different unfinished mutant');
  assert.equal(trigger.type, 'step.started');
  assert.equal(trigger.step, initialStep(trigger.mutantId));
  assert.deepEqual(before.events.find(e => e.seq === trigger.seq), trigger);
  assert.ok(before.events.some(e => e.type === 'mutation.finished' && e.seq < trigger.seq && completed.includes(e.mutantId)));
  assert.ok(!before.events.some(e => e.mutantId === trigger.mutantId &&
    (e.type === 'mutation.finished' || (e.type === 'step.finished' && e.step === trigger.step))), 'Kill missed unfinished evaluation');
  const resumed = after.events.slice(before.events.length);
  assert.equal(resumed[0]?.type, 'run.resumed');
  assert.equal(after.events.filter(e => e.type === 'run.started').length, 1);
  assert.equal(after.events.filter(e => e.type === 'run.resumed').length, 1);
  assert.equal(after.events.filter(e => e.type === 'run.finished').length, 1);
  assert.equal(after.events.at(-1).type, 'run.finished');
  assert.equal(after.events.at(-1).status, 'complete');
  assert.deepEqual(after.results.map(r => r.id).sort(compareIds), [...ids].sort(compareIds), 'Missing or extra results');
  for (const id of ids) {
    const events = after.events.filter(e => e.mutantId === id);
    const finished = events.filter(e => e.type === 'mutation.finished');
    assert.equal(finished.length, 1, `Completion count for ${id}`);
    assert.equal(finished[0].status, after.results.find(r => r.id === id).disposition);
    assert.equal(events.filter(e => e.type === 'step.finished' && e.step === initialStep(id)).length, 1);
    const starts = events.filter(e => e.type === 'mutation.started');
    assert.equal(starts.length, id === trigger.mutantId ? 2 : 1, `Execution count for ${id}`);
    if (completed.includes(id)) {
      assert.deepEqual(after.results.find(r => r.id === id), before.results.find(r => r.id === id));
      const later = resumed.filter(e => e.mutantId === id);
      assert.equal(later.length, 1, `Completed mutant executed again: ${id}`);
      assert.equal(later[0].type, 'mutation.cache');
      assert.equal(later[0].reused, true);
    } else {
      assert.equal(events.filter(e => e.type === 'mutation.cache').length, 0);
    }
  }
  const beforeFinished = before.events.filter(e => e.type === 'mutation.finished').map(e => e.mutantId).sort(compareIds);
  assert.deepEqual(beforeFinished, [...completed].sort(compareIds));
  return { completed, unfinished: trigger.mutantId, ids, events: after.events.length, modelCalls: after.calls };
}

function execute(id, crash) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, ['src/cli.js', '--id', id], {
      cwd: root, shell: false, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const lines = [];
    const completed = new Set();
    let buffer = '', stderr = '', triggerLine, killed = false, failure;
    const stop = error => {
      failure ??= error;
      child.kill('SIGKILL');
    };
    const timer = setTimeout(() => stop(new Error('Child exceeded 120 second deadline')), 120000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', text => {
      stderr += text;
      if (stderr.length > 1000000) stop(new Error('Excessive stderr'));
    });
    child.stdout.on('data', text => {
      buffer += text;
      if (buffer.length > 1000000 || lines.length > 100000) return stop(new Error('Excessive stdout'));
      let end;
      while ((end = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, end).replace(/\r$/, '');
        buffer = buffer.slice(end + 1);
        lines.push(line);
        const parts = line.split(' ');
        if (parts[1] === 'mutation.finished') completed.add(parts[2]);
        if (crash && !triggerLine && completed.size && parts[1] === 'step.started' &&
            !completed.has(parts[2]) && parts[3] === initialStep(parts[2])) {
          triggerLine = line;
          killed = child.kill('SIGKILL');
          if (!killed) failure = new Error('SIGKILL request failed');
        }
      }
    });
    child.on('error', error => { failure = error; });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      resolveRun({ code, signal, lines, tail: buffer, stderr, triggerLine, killed });
    });
  });
}

function validateOutput(output, events, allowPartial = false) {
  assert.deepEqual(output.lines, events.slice(0, output.lines.length).map(lineFor), 'stdout differs from committed ledger');
  if (allowPartial) {
    if (output.tail) assert.ok(lineFor(events[output.lines.length] ?? {}).startsWith(output.tail));
  } else {
    assert.equal(output.tail, '');
    assert.equal(output.lines.length, events.length, 'Missing stdout events');
  }
  // Node may emit its SQLite experimental warning; no application errors are acceptable.
  const warnings = output.stderr.split('\n').filter(line => line.trim());
  assert.ok(warnings.every(line => /^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature and might change at any time$/.test(line) ||
    /^\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)$/.test(line)), 'Unexpected stderr');
}

export async function main() {
  const id = `crash-${randomUUID()}`;
  const path = join(root, 'runs', id);
  console.log(`Artifact (retained): ${path}`);
  const first = await execute(id, true);
  assert.ok(first.killed && first.triggerLine, 'Never reached the required kill point');
  assert.ok(first.signal === 'SIGKILL' || (process.platform === 'win32' && first.signal === null && Number.isInteger(first.code) && first.code !== 0), 'Child did not exit abnormally from forced termination');
  const before = snapshot(path);
  validateOutput(first, before.events, true);
  const trigger = before.events.find(e => lineFor(e) === first.triggerLine);
  assert.ok(trigger, 'Kill trigger was not committed');
  assert.ok(!before.results.some(r => r.id === trigger.mutantId), 'Kill arrived too late');
  assert.ok(!before.events.some(e => e.mutantId === trigger.mutantId &&
    (e.type === 'mutation.finished' || (e.type === 'step.finished' && e.step === trigger.step))),
  'Initial evaluation already completed before death');
  const second = await execute(id, false);
  assert.equal(second.code, 0, `Resume failed: ${second.stderr}`);
  assert.equal(second.signal, null);
  const after = snapshot(path);
  validateOutput(second, after.events.slice(before.events.length));
  const proof = checkProof(before, after, trigger);
  const summary = JSON.parse(readFileSync(join(path, 'summary.json'), 'utf8'));
  assert.equal(summary.id, id);
  assert.equal(summary.mode, 'offline');
  assert.equal(summary.modelCalls, 0);
  assert.equal(summary.total, proof.ids.length);
  assert.equal(summary.finishedAt, after.run.finishedAt);
  assert.deepEqual(summary.events, after.events);
  assert.deepEqual(summary.results.map(r => ({ id: r.id, disposition: r.disposition, initial: r.initial })).sort((a, b) => a.id.localeCompare(b.id)),
    after.results.map(r => ({ id: r.id, disposition: r.disposition, initial: r.initial })).sort((a, b) => a.id.localeCompare(b.id)));
  const jsonl = readFileSync(join(path, 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(jsonl, after.events);
  console.log(`PASS — short offline test; forced exit code=${first.code}, signal=${first.signal}; resumed exit=0.`);
  console.log(`Cache hits (${proof.completed.length}): ${proof.completed.join(', ')}`);
  console.log(`Recovered unfinished: ${proof.unfinished}`);
  console.log(`Completed exactly once (${proof.ids.length}): ${proof.ids.join(', ')}`);
  console.log(`Unique committed events: ${proof.events}; model calls: ${proof.modelCalls}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`FAIL — pull-plug proof: ${error.message}`);
    process.exitCode = 1;
  });
}
