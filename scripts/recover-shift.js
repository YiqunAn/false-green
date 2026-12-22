// A separate four-policy pilot. Only the child spawned below can be stopped.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { replay } from './replay-shift.js';
import { checkModel, model } from '../src/shift-provider.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const tasks = ['policy-00000', 'policy-00001', 'policy-00002', 'policy-00003'];
const [first, interrupted] = tasks;
const select = (events, type) => events.filter(e => e.type === type);
const forTask = (events, task) => events.filter(e => e.task === task);
const ids = events => events.map(e => e.task);

function checkpoint(events) {
  const header = events[0];
  assert.equal(header.type, 'session.start');
  assert.equal(header.session, 1);
  assert.equal(header.config.pilot, 4);
  assert.equal(header.config.model, model);
  assert.equal(header.targetMs, 0);
  assert.ok(events.every(e => e.session === 1));
  assert.equal(select(events, 'session.end').length, 0);
  assert.deepEqual(ids(select(events, 'task.end')), [first]);
  const started = select(events, 'task.start');
  assert.deepEqual(ids(started), [first, interrupted]);
  const initial = select(events, 'model.end')[0];
  assert.ok(initial.ok && initial.role === 'Analyst' && initial.task === first,
    'First Analyst call failed. Check the local profile and retry.');
  assert.equal(initial.provider, header.config.tirion ? 'tirion-ollama' : 'ollama');
  const pending = forTask(events, interrupted);
  assert.deepEqual(pending.map(e => e.type), ['task.start', 'model.start', 'model.end', 'model.start']);
  const answer = pending[2];
  assert.equal(pending[1].role, 'Analyst');
  assert.ok(answer.ok && answer.role === 'Analyst' && answer.answer.target);
  assert.equal(pending[3].role, 'Engineer');
  assert.equal(pending[3].attempt, 1);
  assert.equal(events.at(-1), pending[3]);
  return answer;
}

export function proveRecovery(before, after) {
  const answer = checkpoint(before);
  assert.deepEqual(after.slice(0, before.length), before, 'Committed events changed');
  const resumed = after.slice(before.length);
  assert.ok(resumed.every(e => e.session === 2));
  assert.equal(resumed[0].type, 'session.start');
  assert.deepEqual(resumed[0].config, before[0].config, 'Different pilot');
  assert.equal(select(resumed, 'session.start').length, 1);
  assert.equal(select(resumed, 'session.end').length, 1);
  assert.equal(resumed.at(-1).status, 'complete');
  assert.deepEqual(ids(select(resumed, 'task.start')), tasks.slice(1));
  assert.equal(forTask(resumed, first).length, 0, 'Completed work repeated');
  const pending = forTask(resumed, interrupted);
  assert.deepEqual(pending.map(e => e.type), ['task.start', 'model.cache', 'task.end']);
  assert.equal(pending[1].sourceSeq, answer.seq, 'Wrong saved answer');
  assert.equal(pending[1].role, 'Analyst');
  assert.equal(pending[2].status, 'error');
  assert.match(pending[2].issue, /Manual review required/);
  assert.deepEqual(ids(select(after, 'task.end')), tasks);
  const key = e => [e.task, e.role, e.attempt].join('/');
  const calls = select(after, 'model.start').map(key);
  assert.equal(new Set(calls).size, calls.length, 'Model request repeated');
  const answered = select(after, 'model.end').map(key);
  assert.deepEqual(answered, calls.filter(k => k !== key(before.at(-1))), 'Unexpected call history');
  const result = replay(after);
  assert.equal(result.errors, 1, 'Unexpected additional task error');
  return result;
}

// Read only newline-terminated records. The last line may still be in flight.
function readLog(path) {
  try {
    const data = readFileSync(path, 'utf8');
    const lines = data.slice(0, data.lastIndexOf('\n') + 1).trim();
    return lines ? lines.split('\n').map(line => JSON.parse(line)) : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function announce(e) {
  const label = '#' + e.seq + '  ' + e.task + '  ';
  if (e.type === 'model.end' && !e.ok) {
    throw new Error(e.provider + ' ' + e.role + ' failed. Check local setup and retry.');
  }
  if (e.type === 'model.cache') console.log(label + 'Analyst cache hit from #' + e.sourceSeq);
  if (e.type === 'model.end' && e.role === 'Analyst' && e.ok && e.session === 1) {
    console.log(label + e.provider + ' Analyst chose ' + e.answer.target);
  }
  if (e.type === 'task.end') {
    const outcome = e.issue?.includes('Manual review required') ? 'Unknown call held for review' : e.status;
    console.log(label + outcome);
  }
}

function watchPilot(child, path, offset, stopAtEngineer) {
  let seen = offset;
  let stopRequested = false;
  return () => {
    const events = readLog(path);
    for (const e of events.slice(seen)) announce(e);
    seen = events.length;
    const e = events.at(-1);
    if (stopRequested || !stopAtEngineer || e?.type !== 'model.start' ||
        e.task !== interrupted || e.role !== 'Engineer') return;
    checkpoint(events);
    // Allow the local request to leave the runner. Require it to remain
    // unconfirmed both here and in the durable history after process exit.
    if (Date.now() - Date.parse(e.at) < 60) return;
    stopRequested = child.kill('SIGKILL');
    assert.ok(stopRequested, 'Could not stop the pilot');
    console.log('#' + e.seq + '  ' + e.task + '  Engineer pending. SIGKILL sent.');
  };
}

async function execute(args, path, offset) {
  const initial = offset === 0;
  const child = spawn(process.execPath, args, {
    cwd: root, windowsHide: true, stdio: 'ignore',
    env: { ...process.env, NODE_USE_ENV_PROXY: '0', NO_PROXY: '127.0.0.1,localhost',
      OMEGA_OFFLINE: '1', OMEGA_TELEMETRY: 'off', OMEGA_FI_TRACING: 'off',
      OMEGA_NO_UPDATE_CHECK: '1', OMEGA_MODELS_DEV_REFRESH: '0' },
  });
  console.log((initial ? 'START' : 'RESUME') + '  PID ' + child.pid + '  src/shift.js --pilot 4');
  const poll = watchPilot(child, path, offset, initial);
  let failure;
  const stop = error => {
    failure ??= error;
    child.kill('SIGKILL');
  };
  const timer = setTimeout(() => stop(new Error('Pilot timed out')), 240000);
  const monitor = setInterval(() => {
    try { poll(); } catch (error) { stop(error); }
  }, 15);
  const { code, signal } = await new Promise(accept => {
    child.once('error', error => { failure ??= error; });
    child.once('close', (code, signal) => accept({ code, signal }));
  });
  clearInterval(monitor);
  clearTimeout(timer);
  if (failure) throw failure;
  const events = readLog(path);
  if (initial) {
    assert.ok(child.killed && (signal === 'SIGKILL' ||
      (process.platform === 'win32' && Number.isInteger(code) && code !== 0)), 'Missed kill');
    checkpoint(events);
    console.log('EXIT  PID ' + child.pid + '  ' + (signal || 'code ' + code) + '  |  1.5s demo pause');
  } else {
    assert.equal(code, 0, 'Restart failed');
    poll();
  }
  return events;
}

async function main(flags) {
  if (flags.length > 1 || (flags.length === 1 && flags[0] !== '--tirion')) {
    throw new Error('Use node scripts/recover-shift.js [--tirion]');
  }
  if (flags.length && !(process.env.FALSE_GREEN_TIRION && process.env.FALSE_GREEN_TIRION_HOME)) {
    throw new Error('Set FALSE_GREEN_TIRION and FALSE_GREEN_TIRION_HOME first');
  }
  try {
    await checkModel();
  } catch (cause) {
    throw new Error('Check pinned local ' + model + ' on 127.0.0.1:15671', { cause });
  }
  const id = 'recover-' + randomUUID();
  const args = ['src/shift.js', '--id', id, '--pilot', '4', ...flags];
  const path = join(root, 'runs', id, 'shift.jsonl');
  console.log('Local ' + model + '  |  ' + id);
  const before = await execute(args, path, 0);
  await pause(1500);
  const after = await execute(args, path, before.length);
  const proof = proveRecovery(before, after);
  console.log('PASS  ' + proof.completed + ' tasks closed once. No duplicate model requests.');
  console.log(proof.verified + ' verified, ' + proof.review + ' unresolved, 1 held for manual review.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error('FAIL  ' + error.message.split('\n')[0].slice(0, 64));
    process.exitCode = 1;
  });
}
