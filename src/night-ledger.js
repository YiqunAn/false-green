import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, lstatSync, appendFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { validateId } from './ledger.js';

const now = () => new Date().toISOString();
export function addCounters(state, result) {
  const keys = ['checked', 'mismatches', 'below', 'at', 'above'];
  const values = [result.checked, result.mismatches, ...['below', 'at', 'above'].map(k => result.counts?.[k])];
  if (values.some(n => !Number.isSafeInteger(n) || n < 0) ||
      values.slice(2).reduce((a, n) => a + BigInt(n), 0n) !== BigInt(result.checked) ||
      result.mismatches > result.checked) throw new Error('Invalid shard counters');
  for (let i = 0; i < keys.length; i++) state[keys[i]] = String(BigInt(state[keys[i]] ?? 0) + BigInt(values[i]));
}

export class NightLedger {
  constructor(root, id, config) {
    validateId(id);
    this.path = join(root, 'runs', id);
    for (const path of [join(root, 'runs'), this.path]) {
      mkdirSync(path, { recursive: true });
      if (!lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink()) throw new Error('Unsafe directory');
    }
    for (const name of ['night-lock.sqlite', 'night.sqlite', 'night-lock.sqlite-journal',
      'night.sqlite-journal', 'night.sqlite-wal', 'night.sqlite-shm', 'night.json', 'night.json.tmp', 'night.jsonl']) this.safe(name);
    try {
      this.lock = new DatabaseSync(join(this.path, 'night-lock.sqlite'));
      this.lock.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
      this.db = new DatabaseSync(join(this.path, 'night.sqlite'));
      this.db.exec(`PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS shards (id INTEGER PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions (id INTEGER PRIMARY KEY, value TEXT NOT NULL);`);
      const saved = this.db.prepare('SELECT value FROM state WHERE id=1').get();
      this.state = saved ? JSON.parse(saved.value) : { config, startedAt: now(), mainDone: false,
        totalShards: 0, checked: '0', mismatches: '0', below: '0', at: '0', above: '0',
        activeMs: 0, interruptions: 0, firstMismatch: null, witness: null };
      const canonical = value => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
      if (canonical(this.state.config) !== canonical(config)) throw new Error('Inputs or options changed');
      if (this.state.session?.status === 'complete') return;
      if (this.state.session?.status === 'running') {
        this.state.session.status = 'interrupted';
        this.state.interruptions++;
        this.db.prepare('INSERT OR REPLACE INTO sessions VALUES (?,?)')
          .run(this.state.session.id, JSON.stringify(this.state.session));
      }
      this.save();
      this.event(saved ? 'resume' : 'start');
    } catch (error) { this.close(); throw error; }
  }
  safe(name) {
    try {
      const stat = lstatSync(join(this.path, name));
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('Unsafe file');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  save() {
    this.db.prepare('INSERT OR REPLACE INTO state VALUES (1,?)').run(JSON.stringify(this.state));
  }
  event(type) {
    this.safe('night.jsonl');
    appendFileSync(join(this.path, 'night.jsonl'), JSON.stringify({ at: now(), type,
      totalShards: this.state.totalShards, checked: this.state.checked,
      mismatches: this.state.mismatches, session: this.state.session ?? null }) + '\n', { flush: true });
  }
  snapshot() {
    this.safe('night.json.tmp'); this.safe('night.json');
    writeFileSync(join(this.path, 'night.json.tmp'), JSON.stringify(this.state, null, 2) + '\n', { flush: true });
    renameSync(join(this.path, 'night.json.tmp'), join(this.path, 'night.json'));
  }
  begin() {
    const id = Number(this.db.prepare('SELECT coalesce(max(id),0)+1 AS id FROM sessions').get().id);
    this.state.session = { id, startedAt: now(), endedAt: null, lastBatchAt: null,
      activeMs: 0, actualDurationMs: 0, status: 'running' };
    this.save();
  }
  next() {
    this.cursor ??= 0;
    const exists = this.db.prepare('SELECT 1 FROM shards WHERE id=?');
    while (exists.get(this.cursor)) this.cursor++;
    return this.cursor;
  }
  commit(result, startedAt, endedAt, activeMs, actualDurationMs) {
    if (!Number.isSafeInteger(result.index) || result.index < 0 || !Number.isFinite(activeMs) || activeMs < 0)
      throw new Error('Invalid shard');
    if (JSON.stringify(result).length > 65536) throw new Error('Oversized shard record');
    const state = structuredClone(this.state);
    addCounters(state, result);
    if (!Number.isSafeInteger(state.totalShards + 1)) throw new Error('Shard counter exhausted');
    state.totalShards++;
    state.activeMs += activeMs;
    state.session.activeMs += activeMs;
    state.session.actualDurationMs = actualDurationMs;
    state.session.lastBatchAt = endedAt;
    state.firstMismatch ??= result.firstMismatch;
    state.witness ??= result.witness;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO shards VALUES (?,?)').run(result.index,
        JSON.stringify({ ...result, startedAt, endedAt, activeMs }));
      this.db.prepare('INSERT OR REPLACE INTO state VALUES (1,?)').run(JSON.stringify(state));
      this.db.exec('COMMIT'); this.state = state;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    if (result.mismatches) this.event('anomaly');
  }
  end(status, actualDurationMs) {
    Object.assign(this.state.session, { status, endedAt: now(), actualDurationMs });
    if (status !== 'complete') this.state.interruptions++;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR REPLACE INTO sessions VALUES (?,?)')
        .run(this.state.session.id, JSON.stringify(this.state.session));
      this.save(); this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    this.event('final'); this.snapshot();
  }
  close() {
    try { this.db?.close(); } finally { this.db = null; this.lock?.close(); this.lock = null; }
  }
}
