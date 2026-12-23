// Offline proof for review. Does not load models, run input code or write files.
import { strict as assert } from 'node:assert';
import { readFileSync, lstatSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { profile, validateProposal, screening } from '../src/shift-policy.js';

export function replay(events) {
  const done = new Set();
  const starts = new Map();
  const answers = new Map();
  const samples = new Map();
  let verified = 0, review = 0, errors = 0, revisions = 0;
  for (const [i,e] of events.entries()) {
    assert.equal(e.seq,i+1,'Broken sequence');
    const {task,session} = e;
    const key = session + '/' + task;
    const request = task+'/'+e.role+'/'+e.attempt;
    if (e.type === 'task.start') {
      assert.match(task,/^policy-\d{5}$/);
      assert.ok(!done.has(task) && !starts.has(key),'Repeated task');
      const policy = profile(Number(task.slice(7)));
      assert.deepEqual(e.policy,policy);
      starts.set(key,{policy,checks:[]});
    }
    if (e.type === 'model.end' && e.ok) {
      assert.ok(!answers.has(request),'Repeated answer');
      answers.set(request,e.answer);
    }
    if (e.type === 'verification') {
      const {policy,checks} = starts.get(key);
      const plan = answers.get(task+'/Analyst/1');
      assert.equal(e.target,plan.target);
      assert.ok(screening(policy).includes(e.target));
      assert.equal(e.attempt,checks.length+1);
      const proposal = answers.get(task+'/Engineer/'+e.attempt);
      const result = validateProposal(policy,plan.target,proposal);
      for (const [name,value] of Object.entries(result)) assert.deepEqual(e[name],value,'Bad evidence '+name);
      checks.push(result);
    }
    if (e.type !== 'task.end') continue;
    const {policy,checks} = starts.get(key);
    assert.deepEqual(e.policy,policy);
    assert.equal(e.checked,checks.length);
    assert.ok(!done.has(task));
    done.add(task);
    if (e.status === 'error') { errors++; continue; }
    assert.deepEqual(e.plan,answers.get(task+'/Analyst/1'));
    assert.ok(checks.length === 1 || checks.length === 2);
    if (checks.length === 2) assert.notEqual(checks[0].reason,'Verified');
    const last = checks.at(-1);
    assert.deepEqual(e.evidence,last);
    if (last.reason !== 'Verified') {
      assert.equal(e.status,'review');assert.equal(checks.length,2);
      review++;
      continue;
    }
    assert.equal(e.status,'verified');
    verified++;
    if (e.checked === 2) revisions++;
    const sample = {task,session,policy,target:e.plan.target, ...last};
    const current = samples.get(sample.target);
    if (!current || sample.detected.length > current.detected.length) samples.set(sample.target,sample);
  }
  assert.ok(done.size && events.at(-1)?.type === 'session.end','No closed session');
  return {scope:'All completed tasks across sessions. Test values only. Timing and model provenance require separate review.',
    completed:done.size,verified,review,errors,revisions,reviewOnly:true,examples:[...samples.values()]};
}

export function readRun(directory) {
  const runs = fileURLToPath(new URL('../runs', import.meta.url));
  if (!lstatSync(runs).isDirectory()) throw new Error('Expected local runs directory');
  const selected = resolve(directory);
  const run = readdirSync(runs, {withFileTypes:true}).find(entry =>
    entry.isDirectory() && join(runs, entry.name) === selected);
  if (!run) throw new Error('Choose one existing directory directly under runs/');
  const file = join(runs, run.name, 'shift.jsonl');
  const info = lstatSync(file);
  if (!info.isFile() || info.nlink !== 1) throw new Error('Expected regular shift log');
  return readFileSync(file, 'utf8').trim().split(/\r?\n/);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const lines=readRun(process.argv[2]);
  const results=replay(lines.map(line=>JSON.parse(line)));
  console.log(JSON.stringify(results,null,2));
  if (!results.verified) process.exitCode=2;
}
