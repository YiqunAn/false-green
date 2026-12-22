import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { NightLedger } from './night-ledger.js';
import { validateId } from './ledger.js';
import { refreshNightReport } from './night-report.js';

export function parseNight(args) {
  const flags = { live: false }, seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (seen.has(key)) throw new Error('Repeated flag');
    seen.add(key);
    if (key === '--live') flags.live = true;
    else if (key === '--id') flags.id = validateId(args[++i]);
    else if (key === '--hours' || key === '--shards') {
      const value = args[++i];
      if (!/^[1-9][0-9]*$/.test(value ?? '') || !Number.isSafeInteger(Number(value))) throw new Error('Invalid budget');
      flags[key.slice(2)] = Number(value);
    } else throw new Error('Unknown flag');
  }
  if (!flags.id || Boolean(flags.hours) === Boolean(flags.shards) || flags.hours > 12) throw new Error('Required id and exactly one budget');
  return flags;
}
function fingerprint(root) {
  const hash = createHash('sha256');
  const visit = path => {
    const stat = lstatSync(join(root, path));
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe input directory');
    for (const entry of readdirSync(join(root, path), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = join(path, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Symlink input');
      if (entry.isDirectory()) visit(name);
      else if (entry.isFile()) hash.update(name).update('\0').update(readFileSync(join(root, name))).update('\0');
      else throw new Error('Unsupported input');
    }
  };
  visit('src'); visit('samples');
  for (const name of ['package.json', 'package-lock.json']) {
    const stat = lstatSync(join(root, name));
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('Unsafe input file');
    hash.update(name).update(readFileSync(join(root, name)));
  }
  return hash.digest('hex');
}
export async function runNight(args, injected = {}) {
  const flags = parseNight(args);
  const root = injected.root ?? fileURLToPath(new URL('../', import.meta.url));
  const inputHash = injected.inputHash ?? fingerprint(root);
  const ledger = new NightLedger(root, flags.id, { ...flags, inputHash });
  let stopped = false, sessionStart, interrupted = false;
  const monotonic = injected.monotonic ?? (() => performance.now());
  const wall = injected.wall ?? (() => Date.now());
  const snapshot = type => {
    ledger.snapshot();
    if (Object.keys(injected).length === 0) refreshNightReport(ledger);
    process.stdout.write(`night ${type} session=${ledger.state.session?.id ?? 'none'} checked=${ledger.state.checked} mismatches=${ledger.state.mismatches}\n`);
  };
  const stop = () => { stopped = true; };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  try {
    if (ledger.state.session?.status === 'complete') return;
    if (!ledger.state.mainDone) {
      const main = injected.main ?? (await import('./cli.js')).main;
      await main(['--id', flags.id, ...(flags.live ? ['--live', '--max-calls', '2'] : [])]);
      ledger.state.mainDone = true; ledger.save();
    }
    const { exploreShard, SHARD_SIZE } = injected.sweep ?? await import('./sweep.js');
    if (!Number.isSafeInteger(SHARD_SIZE) || SHARD_SIZE < 1) throw new Error('Invalid shard size');
    ledger.begin(); sessionStart = monotonic(); snapshot('start');
    let lastSnapshot = sessionStart;
    while (!stopped && (flags.shards ? ledger.state.totalShards < flags.shards : ledger.state.session.activeMs < flags.hours * 3600000)) {
      const index = ledger.next();
      if (!Number.isSafeInteger(index) || !Number.isSafeInteger((index + 1) * SHARD_SIZE)) throw new Error('Work index exhausted');
      const startedAt = new Date().toISOString(), start = monotonic(), wallStart = wall();
      const result = await exploreShard(index);
      const end = monotonic(), wallElapsed = wall() - wallStart;
      if (!Number.isFinite(end - start) || end < start || end - start > 120000 ||
          !Number.isFinite(wallElapsed) || wallElapsed < 0 || wallElapsed > 120000) {
        interrupted = true;
        throw new Error('Night interrupted: clock jump or long batch; uncommitted work discarded');
      }
      if (result.index !== index || result.checked !== SHARD_SIZE ||
          !Object.hasOwn(result, 'firstMismatch') || !Object.hasOwn(result, 'witness')) throw new Error('Incomplete shard');
      ledger.commit(result, startedAt, new Date().toISOString(), end - start, end - sessionStart);
      if (end - lastSnapshot >= 60000) {
        ledger.event('progress'); snapshot('minute'); lastSnapshot = end;
      }
    }
    ledger.state.label = flags.shards ? 'pilot' : 'hours';
    ledger.end(stopped ? 'interrupted' : 'complete', monotonic() - sessionStart);
    snapshot('final');
    if (stopped) throw new Error('Night interrupted by signal');
  } catch (error) {
    if (sessionStart !== undefined && ledger.state.session.status === 'running') {
      ledger.end(interrupted ? 'interrupted' : 'failed', monotonic() - sessionStart);
      snapshot('final');
    }
    throw error;
  } finally {
    process.off('SIGINT', stop); process.off('SIGTERM', stop); ledger.close();
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runNight(process.argv.slice(2)).catch(() => {
    process.stderr.write('Night stopped safely; inspect artifacts and resume with identical inputs and flags.\n');
    process.exitCode = 1;
  });
}
