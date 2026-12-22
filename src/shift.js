import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { profile, capacity } from './shift-policy.js';
import { model, digest, checkModel } from './shift-provider.js';
import { ShiftLog } from './shift-log.js';
import { runCase, generate } from './shift-crew.js';
import { validateId } from './ledger.js';

const home = fileURLToPath(new URL('../',import.meta.url));
const hour = 3600000;
function fingerprint() {
  const hash = createHash('sha256');
  for (const path of ['shift.js','shift-policy.js','shift-crew.js','shift-log.js','shift-provider.js',
    'shift-report.js','report-assets.js','ledger.js','../package-lock.json','../samples/retry.js','../samples/delay.js']) {
    hash.update(path).update(readFileSync(new URL(path,import.meta.url)));
  }
  return hash.digest('hex');
}
export function options(args) {
  const config = {model,digest,tirion:false,version:fingerprint()};
  for (let i=0;i<args.length;i++) {
    const flag = args[i];
    if (flag === '--tirion' && !config.tirion) config.tirion = true;
    else if (flag === '--id' && !config.id) config.id = validateId(args[++i]);
    else if (flag === '--pilot' && !config.pilot && !config.targetMs && /^(?:[1-9]|1[0-9]|20)$/.test(args[i+1]))
      config.pilot = Number(args[++i]);
    else if (flag === '--overnight' && !config.pilot && !config.targetMs) config.targetMs = 6*hour+120000;
    else throw new Error('Use --id NAME with --pilot 1..20 or --overnight, optionally --tirion');
  }
  if (!config.id || !(config.pilot || config.targetMs)) throw new Error('Missing id or work limit');
  return config;
}

function update(summary, result) {
  summary.completed++;
  summary.checked += result.checked;
  if (result.status === 'error') {summary.errors++;return;}
  summary[result.status]++;
  const counts = summary.byTarget[result.plan.target] ??= {verified:0,review:0};
  counts[result.status]++;
  if (result.status === 'verified' && result.checked === 2) summary.repaired++;
  const examples = summary.examples;
  const matching = examples.findIndex(r => r.plan.target === result.plan.target && r.status === result.status);
  if (matching < 0) examples.push(result);
  else if (result.status === 'verified' && result.checked > examples[matching].checked) examples[matching] = result;
  const score = x => x.status === 'verified' ? x.checked : 0;
  examples.sort((a,b) => score(b)-score(a));
  if (examples.length > 8) examples.pop();
}

async function handleTask(index, ledger, summary, adapter) {
  const policy = profile(index);
  const task = 'policy-'+String(index).padStart(5,'0');
  const useTirion = ledger.config.tirion && index % 12 === 0;
  ledger.emit('task.start',{task,policy});
  let checks = 0, issue = 'Workflow failure';
  const request = async (role,attempt,prompt,schema,tirion) => {
    const previous = ledger.replies.get(task)?.get(role+attempt);
    const fields = {task,role,attempt,provider:tirion ? 'tirion-ollama' : 'ollama'};
    if (previous) {
      if (previous.ok !== true) {issue = 'Prior call incomplete or failed. Manual review required.'; throw new Error(issue);}
      ledger.emit('model.cache',{...fields,sourceSeq:previous.seq});
      return previous.answer;
    }
    ledger.emit('model.start',fields);
    summary.calls++;
    if (tirion) summary.tirionCalls++;
    const start = performance.now();
    let answer;
    try {
      answer = await generate(prompt,schema,tirion,adapter);
    } catch {
      issue = 'Invalid or unavailable local reply from '+fields.provider;
      summary.failedCalls++;
      ledger.emit('model.end',{...fields,ok:false,elapsedMs:Math.round(performance.now()-start)});
      throw new Error(issue);
    }
    ledger.emit('model.end',{...fields,ok:true,elapsedMs:Math.round(performance.now()-start),answer});
    return answer;
  };
  let result;
  try {
    result = await runCase({policy,history:structuredClone(ledger.history),useTirion,request,
      record:evidence => {checks++;ledger.emit('verification',{task,...evidence});}});
  } catch {
    result = {status:'error',checked:checks,issue};
  }
  const record = {task,policy,...result};
  ledger.emit('task.end',record);
  update(summary,record);
  return result.status;
}

export async function runShift(args, test = {}) {
  const config = options(args);
  const ledger = new ShiftLog(test.root ?? home,config.id,config);
  const clock = test.clock ?? (()=>performance.now());
  let stop = false;
  const halt = () => {stop=true;};
  process.on('SIGINT',halt); process.on('SIGTERM',halt);
  try {
    if (ledger.finished) return;
    if (!test.adapter) await checkModel();
    const start = clock(), wall = Date.now();
    const targetMs = config.targetMs ?? 0;
    const header = ledger.emit('session.start',{model,targetMs,config});
    const summary = {id:config.id,session:ledger.session,status:'running',startedAt:header.at,
      endedAt:null,elapsedMs:0,targetMs,model,completed:0,verified:0,review:0,errors:0,calls:0,
      failedCalls:0,tirionCalls:0,checked:0,repaired:0,byTarget:{},examples:[]};
    const snapshot = () => {
      ledger.snapshot(summary);
      console.log(new Date().toISOString(),config.id,summary.status,'profiles',summary.completed,
        'verified',summary.verified,'repaired',summary.repaired,'errors',summary.errors,'calls',summary.calls);
    };
    snapshot();
    let errors = 0, lastReport = 0;
    const finish = status => {
      summary.status = status;
      const end = ledger.emit('session.end',{status,elapsedMs:summary.elapsedMs});
      summary.endedAt = end.at;
      snapshot();
      return summary;
    };
    for (let i=0;i<capacity;i++) {
      if (stop) return finish('interrupted');
      if (ledger.done.has('policy-'+String(i).padStart(5,'0'))) continue;
      const started = clock();
      const status = await handleTask(i,ledger,summary,test.adapter);
      const current = clock();
      summary.elapsedMs = Math.floor(current-start);
      errors = status === 'error' ? errors+1 : 0;
      if (errors >= 3 || (summary.completed >= 20 && summary.errors*3 > summary.completed))
        return finish('failed');
      if (stop || current-started > 360000 || current < started ||
          Math.abs(Date.now()-wall-summary.elapsedMs)>5000) return finish('interrupted');
      if (config.pilot ? ledger.done.size >= config.pilot : summary.elapsedMs >= targetMs) {
        return finish(summary.errors === summary.completed ? 'failed':'complete');
      }
      if (summary.completed === 1 || summary.elapsedMs-lastReport >= 60000) {
        lastReport = summary.elapsedMs;
        snapshot();
      }
    }
    return finish('exhausted');
  } finally {
    process.off('SIGINT',halt); process.off('SIGTERM',halt);
    ledger.close();
  }
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  runShift(process.argv.slice(2)).then(summary => {
    if (summary && summary.status !== 'complete') process.exitCode=2;
  }).catch(error=>{console.error('Shift stopped:',error.message);process.exitCode=1;});
}
