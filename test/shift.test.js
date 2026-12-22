import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { profile,capacity,decide,reference,screening,validateProposal } from '../src/shift-policy.js';
import { options,runShift } from '../src/shift.js';
import { ShiftLog } from '../src/shift-log.js';
import { tirionEnv,localRequest } from '../src/shift-provider.js';
import { replay } from '../scripts/replay-shift.js';

const workspace = () => mkdtempSync(join(tmpdir(),'fg-shift-'));
const args = ['--id','unit','--pilot','2'];
const read = root => readFileSync(join(root,'runs','unit','shift.jsonl'),'utf8').trim().split('\n').map(v=>JSON.parse(v));
const plan = {target:'lastRetry',reason:'Compare the inclusive limit.'};
const correct = p => ({attempt:p.limit,hint:0,elapsed:0,expected:Math.min(p.limit*p.base,p.cap)});
const response = prompt => {
  const data = JSON.parse(prompt.split('Evidence:\n')[1]);
  if (!data.plan) {
    if (data.options.lastRetry) return JSON.stringify(plan);
    assert.ok(data.options.deadline);
    return JSON.stringify({target:'deadline',reason:'Check exact fit.'});
  }
  const proposal = correct(data.policy);
  if (data.plan.target==='deadline') proposal.elapsed=data.policy.budget-data.policy.reserve-proposal.expected;
  return JSON.stringify(proposal);
};
test('all policy profiles are unique and have a real survivor', () => {
  const configurations = new Set();
  for (let i=0;i<capacity;i++) {
    const p = profile(i);
    configurations.add(JSON.stringify(p));
    const x = correct(p);
    assert.equal(decide(p,x),reference(p,x));
    assert.notEqual(decide(p,x,'lastRetry'),reference(p,x));
  }
  assert.equal(configurations.size,capacity);
  assert.throws(()=>profile(capacity));
});
test('independent reference agrees at all five fault boundaries', () => {
  const p = {limit:4,base:100,cap:250,budget:500,reserve:20};
  const probes = {lastRetry:[4,0,0], deadline:[1,380,0], noReserve:[1,390,0],
    hintClipped:[1,0,300],uncapped:[3,0,0]};
  assert.deepEqual(new Set(screening(p)),new Set(Object.keys(probes)));
  for (const [target,[attempt,elapsed,hint]] of Object.entries(probes)) {
    const x = {attempt,elapsed,hint};
    const expected = reference(p,x);
    assert.equal(validateProposal(p,target,{...x,expected}).reason,'Verified');
    assert.equal(validateProposal(p,target,{...x,expected:expected+1}).reason,'Wrong expectation');
  }
  assert.throws(()=>validateProposal(p,'noReserve',{...correct(p),hint:-1}));
});
test('only bounded runs and known local endpoints',async () => {
  for (const flags of [[],['--live'],[...args,'--overnight'],[...args,'--pilot','5'],
    ['--id','../bad','--overnight'],['--id','test','--pilot','500']]) assert.throws(()=>options(flags));
  assert.equal(options(['--id','x','--overnight']).targetMs,21720000);
  await assert.rejects(localRequest('https://example.org'));
  const home = process.env.FALSE_GREEN_TIRION_HOME;
  process.env.FALSE_GREEN_TIRION_HOME = tmpdir();
  try {
    const env = tirionEnv(tmpdir());
    assert.equal(env.TIRION_OFFLINE,'1');
    assert.equal(env.OLLAMA_NO_CLOUD,'1');
    assert.equal(env.OLLAMA_HOST,'127.0.0.1:15671');
    assert.ok(!Object.keys(env).some(k=>/token|api_key|proxy/i.test(k)));
  } finally {
    if (home === undefined) delete process.env.FALSE_GREEN_TIRION_HOME;
    else process.env.FALSE_GREEN_TIRION_HOME = home;
  }
});
test('real Omega steps repair a wrong expectation, persist and refuse duplicate work',async () => {
  const root = workspace();
  const adapter = async prompt => {
    const obj=JSON.parse(response(prompt));
    if ('expected' in obj && !prompt.includes('feedback')) obj.expected = -1;
    if (prompt.includes('feedback')) assert.match(prompt,/Wrong expectation/);
    return JSON.stringify(obj);
  };
  const result = await runShift(args,{root,adapter});
  assert.equal(result.status,'complete');
  assert.equal(result.calls,6);
  assert.equal(result.repaired,2);
  assert.equal(result.verified,2);
  const before=read(root);
  assert.deepEqual(before.filter(e=>e.type==='task.end').map(e=>e.plan.target),['lastRetry','deadline']);
  assert.equal(replay(before).revisions,2);
  const altered=structuredClone(before);
  altered.find(e=>e.type==='verification').mutant = 999999;
  assert.throws(()=>replay(altered),/Bad evidence/);
  assert.deepEqual(before.map(e=>e.seq),before.map((_,i)=>i+1));
  assert.equal(before.filter(e=>e.type==='verification').length,4);
  await runShift(args,{root,adapter:()=>assert.fail()});
  assert.deepEqual(read(root),before);
  await assert.rejects(runShift([...args,'--tirion'],{root,adapter}),/Different options/);
});
test('unconfirmed model request is quarantined after restart, next task still runs',async () => {
  const root=workspace();
  const db = new ShiftLog(root,'unit',options(args));
  try {
    db.emit('session.start',{config:options(args)});
    db.emit('task.start',{task:'policy-00000',policy:profile(0)});
    db.emit('model.start',{task:'policy-00000',role:'Analyst',attempt:1});
    assert.throws(()=>new ShiftLog(root,'unit',options(args)));
  } finally { db.close(); }
  const result=await runShift(args,{root,adapter:response});
  assert.equal(result.session,2);
  assert.equal(result.errors,1);
  assert.equal(result.verified,1);
  assert.equal(result.calls,2);
  assert.equal(replay(read(root)).verified,1);
  assert.equal(read(root).filter(e=>e.type==='model.start' && e.task==='policy-00000').length,1);
});
test('resume cached analyst while avoiding repeated provider calls',async()=>{
  const root=workspace(), db=new ShiftLog(root,'unit',options(args));
  try {
    db.emit('session.start',{config:options(args)});
    db.emit('task.start',{task:'policy-00000',policy:profile(0)});
    db.emit('model.start',{task:'policy-00000',role:'Analyst',attempt:1});
    db.emit('model.end',{task:'policy-00000',role:'Analyst',attempt:1,answer:plan,ok:true});
  } finally {db.close();}
  const result=await runShift(args,{root,adapter:response});
  assert.equal(result.verified,2);
  assert.equal(result.calls,3);
  assert.equal(replay(read(root)).verified,2);
  assert.equal(read(root).filter(e=>e.type==='model.cache').length,1);
});
test('an unreachable model or malformed answer cannot produce a successful long run',async()=>{
  for (const adapter of [async()=>{throw new Error('offline');},async()=>'{"target":"invalid","reason":"x"}']) {
    const root=workspace();
    const result = await runShift(['--id','unit','--overnight'],{root,adapter});
    assert.equal(result.status,'failed');
    assert.equal(result.failedCalls,3);
    assert.equal(result.verified,0);
  }
});
test('clock discontinuity fails an overnight session even after a valid test',async()=>{
  const root=workspace();let clock=0;
  const result=await runShift(['--id','unit','--overnight'],{root,adapter:response,clock:()=>clock+=360001});
  assert.equal(result.status,'interrupted');
});
