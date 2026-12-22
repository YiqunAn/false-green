import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Ledger, validateId } from './ledger.js';
import { renderReport } from './report.js';

export function parseFlags(args) {
  const flags = { id: 'local', live: false, maxCalls: 2, reportOnly: false };
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (seen.has(flag)) throw new Error('Repeated flag');
    seen.add(flag);
    if (flag === '--live') flags.live = true;
    else if (flag === '--report-only') flags.reportOnly = true;
    else if (flag === '--id' || flag === '--max-calls') {
      const value = args[++i];
      if (flag === '--id') flags.id = validateId(value);
      else {
        if (!/^(0|[1-9][0-9]*)$/.test(value ?? '') || !Number.isSafeInteger(Number(value))) {
          throw new Error('Invalid model call cap');
        }
        flags.maxCalls = Number(value);
      }
    } else throw new Error('Unknown flag');
  }
  if (flags.reportOnly && (seen.has('--live') || seen.has('--max-calls'))) {
    throw new Error('Report-only accepts only an id');
  }
  return flags;
}

export function publicResult(result) {
  const dispositions = ['detected', 'open', 'review', 'verified', 'error'];
  if (!result || !dispositions.includes(result.disposition)) throw new Error('Invalid crew result');
  const evaluation = value => {
    if (!value) return undefined;
    const statuses = ['killed', 'survived', 'invalid', 'error', 'baseline_failed', 'timeout'];
    if (!statuses.includes(value.status) || typeof value.baselinePassed !== 'boolean') {
      throw new Error('Invalid evaluation');
    }
    const clean = { status: value.status, baselinePassed: value.baselinePassed,
      failedCase: Number.isInteger(value.failedCase) ? value.failedCase : null };
    if (value.evidence) {
      const { status, actual, expected } = value.evidence;
      const scalar = n => typeof n === 'boolean' || (typeof n === 'number' && Number.isFinite(n));
      if (['passed', 'mismatch', 'error', 'timeout', 'invalid'].includes(status)) {
        clean.evidence = { status };
        if (scalar(actual)) clean.evidence.actual = actual;
        if (scalar(expected)) clean.evidence.expected = expected;
      }
    }
    return clean;
  };
  const clean = {
    initial: evaluation(result.initial), disposition: result.disposition,
    reason: { detected: 'Existing cases detected the mutation.', open: 'Mutation remains open.',
      review: 'Human review required.', verified: 'Proposal verified against original and mutation.',
      error: 'Crew could not complete evaluation.' }[result.disposition],
  };
  const reasons = new Set([
    'Initial evaluation did not establish a passing baseline.',
    'Existing cases detect the mutation.', 'Offline audit: mutation survived existing cases.',
    'Proposed input is already covered.', 'New case passes the original and detects the prior survivor.',
    'Proposed case does not detect the mutation.',
    'Verification failed or did not attribute detection to the new case.',
    ...['input', 'initial evaluation', 'agent input', 'Analyst agent', 'Engineer agent',
      'verification evaluation'].map(stage => `Crew failed at ${stage}.`),
  ]);
  if (reasons.has(result.reason)) clean.reason = result.reason;
  if (result.analysis !== undefined) {
    if (typeof result.analysis !== 'string' || !result.analysis.trim() || result.analysis.length > 16000) {
      throw new Error('Invalid analysis');
    }
    clean.analysis = result.analysis;
  }
  if (!clean.initial) throw new Error('Missing initial evaluation');
  if (result.verification) clean.verification = evaluation(result.verification);
  if (result.proposal) {
    const { args, expected } = result.proposal;
    if (!Array.isArray(args) || !args.every(n => typeof n === 'number' && Number.isFinite(n)) ||
        !(typeof expected === 'boolean' || (typeof expected === 'number' && Number.isFinite(expected)))) {
      throw new Error('Invalid proposal');
    }
    clean.proposal = { args, expected };
  }
  return clean;
}

export async function main(args = process.argv.slice(2)) {
  const flags = parseFlags(args);
  const root = fileURLToPath(new URL('../', import.meta.url));
  const ledger = new Ledger(root, flags.id);
  ledger.onEvent = event => process.stdout.write(
    `${event.seq} ${event.type}${event.mutantId ? ` ${event.mutantId}` : ''}${event.step ? ` ${event.step}` : ''}${event.role ? ` ${event.role}` : ''}${event.status ? ` ${event.status}` : ''}\n`);
  try {
    if (flags.reportOnly) {
      const night = ledger.nightSnapshot();
      ledger.export(summary => renderReport({ ...summary, night }));
      return;
    }
    const { discover } = await import('./engine.js');
    const { runCrew } = await import('./crew.js');
    const mutants = discover();
    const hash = createHash('sha256');
    const inputs = ['cli.js', 'ledger.js', 'engine.js', 'engine-worker.js', 'crew.js', '../package-lock.json'];
    if (flags.live) inputs.push('author.js');
    for (const name of inputs) {
      hash.update(name).update('\0').update(readFileSync(new URL(name, import.meta.url))).update('\0');
    }
    hash.update(readFileSync(new URL('../samples/cases.json', import.meta.url)));
    ledger.initialize({ live: flags.live, maxCalls: flags.maxCalls, inputHash: hash.digest('hex') }, mutants);
    ledger.export(renderReport);
    let provider;
    if (flags.live) ({ askTirion: provider } = await import('./author.js'));
    for (const mutant of mutants) {
      if (ledger.result(mutant.id)) {
        ledger.event('mutation.cache', { mutantId: mutant.id, reused: true });
        continue;
      }
      ledger.event('mutation.started', { mutantId: mutant.id, reused: false });
      const offerAgents = flags.live && ledger.canOfferAgents(mutant.id);
      const result = await ledger.step(mutant.id, 'crew.result', async () => {
        const checked = publicResult(await runCrew(mutant, {
          ask: offerAgents ? (role, prompt) => ledger.ask(mutant.id, role, prompt, provider) : undefined,
          step: (name, fn) => {
            if (name === 'crew.result') throw new Error('Reserved step name');
            return ledger.step(mutant.id, name, async () => {
              const value = await fn();
              if (['error', 'timeout'].includes(value?.status)) throw new Error('Worker interrupted');
              return value;
            });
          },
        }));
        if (checked.disposition === 'error') throw new Error('Crew infrastructure failure');
        return checked;
      });
      if (flags.live && !offerAgents && result.disposition === 'open') {
        result.reason = 'Model call budget cannot cover a new agent task.';
        ledger.event('budget.skipped', { mutantId: mutant.id, status: 'open' });
      }
      ledger.complete(mutant.id, result);
      ledger.export(renderReport);
    }
    ledger.finish();
    ledger.export(renderReport);
  } catch {
    if (ledger.run) {
      ledger.event('run.interrupted', { status: 'error' });
      ledger.export(renderReport);
    }
    throw new Error('Run stopped; inspect durable audit and resume with unchanged inputs');
  } finally {
    ledger.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    process.stderr.write('False Green stopped safely. Check run flags, runner ownership and durable audit.\n');
    process.exitCode = 1;
  });
}
