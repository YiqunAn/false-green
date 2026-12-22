import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, lstatSync, readFileSync, writeFileSync, appendFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export function validateId(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) {
    throw new Error('Invalid run id');
  }
  return id;
}

function directory(path) {
  mkdirSync(path, { recursive: true });
  if (!lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink()) {
    throw new Error('Unsafe artifact directory');
  }
}

function safeFile(path) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('Unsafe artifact file');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export class Ledger {
  constructor(root, id) {
    validateId(id);
    directory(join(root, 'runs'));
    this.path = join(root, 'runs', id);
    directory(this.path);
    this.id = id;
    for (const name of ['runner.sqlite', 'ledger.sqlite', 'runner.sqlite-journal',
      'ledger.sqlite-journal', 'runner.sqlite-wal', 'ledger.sqlite-wal',
      'runner.sqlite-shm', 'ledger.sqlite-shm']) safeFile(join(this.path, name));
    try {
      this.lock = new DatabaseSync(join(this.path, 'runner.sqlite'));
      this.lock.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
      this.db = new DatabaseSync(join(this.path, 'ledger.sqlite'));
      this.db.exec(`PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS run (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS steps (mutant TEXT, name TEXT, value TEXT NOT NULL, PRIMARY KEY(mutant,name));
        CREATE TABLE IF NOT EXISTS results (mutant TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY, mutant TEXT, role TEXT, state TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, value TEXT NOT NULL);`);
      const rows = this.db.prepare('SELECT seq,value FROM events ORDER BY seq').all();
      this.write('events.jsonl', rows.map(row => JSON.stringify({
        ...JSON.parse(row.value), seq: Number(row.seq),
      })).join('\n') + (rows.length ? '\n' : ''));
      this.notified = this.flushed = Number(rows.at(-1)?.seq ?? 0);
    } catch {
      this.close();
      throw new Error('Run unavailable or already running');
    }
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    let value;
    try {
      value = fn();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.inTransaction = false;
    }
    this.flushEvents();
    return value;
  }

  event(type, fields = {}) {
    const event = { at: new Date().toISOString(), type, ...fields };
    const row = this.db.prepare('INSERT INTO events(value) VALUES (?)').run(JSON.stringify(event));
    if (!this.inTransaction) this.flushEvents();
    return { ...event, seq: Number(row.lastInsertRowid) };
  }

  flushEvents() {
    const events = this.db.prepare('SELECT seq,value FROM events WHERE seq > ? ORDER BY seq').all(this.flushed)
      .map(row => ({ ...JSON.parse(row.value), seq: Number(row.seq) }));
    if (events.length) {
      const target = join(this.path, 'events.jsonl');
      safeFile(target);
      appendFileSync(target, events.map(e => JSON.stringify(e)).join('\n') + '\n', { encoding: 'utf8', flush: true });
      this.flushed = events.at(-1).seq;
    }
    for (const event of events) {
      if (event.seq > this.notified) {
        this.notified = event.seq;
        this.onEvent?.(event);
      }
    }
  }

  initialize(config, mutants) {
    const saved = this.run;
    if (saved) {
      if (JSON.stringify(saved.config) !== JSON.stringify(config) ||
          JSON.stringify(saved.mutants) !== JSON.stringify(mutants)) throw new Error('Run inputs or flags changed');
      this.event('run.resumed');
      return;
    }
    this.transaction(() => {
      this.db.prepare('INSERT INTO run VALUES (1, ?)').run(JSON.stringify({
        config, mutants, startedAt: new Date().toISOString(), finishedAt: null,
      }));
      this.event('run.started');
    });
  }

  get run() {
    const row = this.db.prepare('SELECT value FROM run WHERE id=1').get();
    return row ? JSON.parse(row.value) : null;
  }

  result(id) {
    const row = this.db.prepare('SELECT value FROM results WHERE mutant=?').get(id);
    return row ? JSON.parse(row.value) : undefined;
  }

  async step(mutant, name, fn) {
    if (typeof name !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(name)) throw new Error('Invalid step');
    const row = this.db.prepare('SELECT value FROM steps WHERE mutant=? AND name=?').get(mutant, name);
    if (row) {
      this.event('step.cache', { mutantId: mutant, step: name, reused: true });
      return JSON.parse(row.value);
    }
    this.event('step.started', { mutantId: mutant, step: name, reused: false });
    let value;
    try {
      value = JSON.stringify(await fn());
      if (value === undefined) throw new Error('Step must return JSON');
    } catch {
      this.event('step.failed', { mutantId: mutant, step: name, status: 'error' });
      throw new Error('Step failed');
    }
    this.transaction(() => {
      this.db.prepare('INSERT INTO steps VALUES (?, ?, ?)').run(mutant, name, value);
      this.event('step.finished', { mutantId: mutant, step: name, status: 'complete' });
    });
    return JSON.parse(value);
  }

  async ask(mutant, role, prompt, provider) {
    if (typeof role !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(role)) throw new Error('Invalid role');
    const callId = this.transaction(() => {
      const uncertain = this.db.prepare("SELECT id FROM calls WHERE state='pending'").get();
      if (uncertain) throw new Error('Model request in doubt; automatic retry refused');
      if (this.db.prepare('SELECT id FROM calls WHERE mutant=? AND role=?').get(mutant, role)) {
        throw new Error('Model request already attempted; automatic duplicate refused');
      }
      const count = Number(this.db.prepare('SELECT count(*) AS n FROM calls').get().n);
      if (count >= this.run.config.maxCalls) throw new Error('Model call cap reached');
      const row = this.db.prepare("INSERT INTO calls(mutant,role,state) VALUES (?,?,'pending')").run(mutant, role);
      const id = Number(row.lastInsertRowid);
      this.event('model.started', { mutantId: mutant, role, callId: id, status: 'pending' });
      return id;
    });
    try {
      const value = await provider(role, prompt);
      this.transaction(() => {
        this.db.prepare("UPDATE calls SET state='complete' WHERE id=?").run(callId);
        this.event('model.finished', { mutantId: mutant, role, callId, status: 'complete' });
      });
      return value;
    } catch {
      this.transaction(() => {
        this.db.prepare("UPDATE calls SET state='failed' WHERE id=?").run(callId);
        this.event('model.failed', { mutantId: mutant, role, callId, status: 'error' });
      });
      throw new Error('Model request failed');
    }
  }

  canOfferAgents(mutant) {
    const started = this.db.prepare('SELECT 1 FROM calls WHERE mutant=?').get(mutant) ||
      this.db.prepare('SELECT 1 FROM steps WHERE mutant=? AND name IN (?, ?)').get(
        mutant, `crew:${encodeURIComponent(mutant)}:analyst`, `crew:${encodeURIComponent(mutant)}:engineer`);
    const spent = Number(this.db.prepare('SELECT count(*) AS n FROM calls').get().n);
    return Boolean(started) || this.run.config.maxCalls - spent >= 2;
  }

  complete(mutant, result) {
    this.transaction(() => {
      this.db.prepare('INSERT INTO results VALUES (?, ?)').run(mutant, JSON.stringify(result));
      this.event('mutation.finished', { mutantId: mutant, status: result.disposition });
    });
  }

  finish() {
    const run = this.run;
    if (run.finishedAt) return;
    if (run.mutants.some(m => !this.result(m.id))) throw new Error('Run is incomplete');
    this.transaction(() => {
      run.finishedAt = new Date().toISOString();
      this.db.prepare('UPDATE run SET value=? WHERE id=1').run(JSON.stringify(run));
      this.event('run.finished', { status: 'complete' });
    });
  }

  summary() {
    const run = this.run;
    if (!run) throw new Error('Run does not exist');
    return {
      id: this.id, mode: run.config.live ? 'live' : 'offline',
      startedAt: run.startedAt, finishedAt: run.finishedAt,
      modelCalls: Number(this.db.prepare('SELECT count(*) AS n FROM calls').get().n),
      maxCalls: run.config.maxCalls, total: run.mutants.length,
      results: run.mutants.map(({ mutated, ...mutant }) => ({
        ...mutant, ...(this.result(mutant.id) ?? { disposition: 'pending' }),
      })),
      events: this.db.prepare('SELECT seq,value FROM events ORDER BY seq').all()
        .map(row => ({ ...JSON.parse(row.value), seq: Number(row.seq) })),
    };
  }

  write(name, content) {
    if (!['events.jsonl', 'summary.json', 'index.html', 'tests.json'].includes(name)) throw new Error('Invalid artifact');
    const target = join(this.path, name);
    const temporary = `${target}.tmp`;
    safeFile(target);
    safeFile(temporary);
    writeFileSync(temporary, content, { encoding: 'utf8', flush: true });
    renameSync(temporary, target);
  }

  nightSnapshot() {
    const path = join(this.path, 'night.json');
    safeFile(path);
    try {
      const state = JSON.parse(readFileSync(path, 'utf8'));
      if (state?.config?.id !== this.id) throw new Error('Snapshot belongs to a different run');
      return state;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    }
  }

  export(renderReport) {
    const summary = this.summary();
    this.flushEvents();
    this.write('summary.json', JSON.stringify(summary, null, 2) + '\n');
    this.write('tests.json', JSON.stringify({ reviewOnly: true, suggestions: summary.results
      .filter(r => r.disposition === 'verified' && r.proposal)
      .map(r => ({ mutantId: r.id, file: r.file, exportName: r.exportName, ...r.proposal })) }, null, 2) + '\n');
    this.write('index.html', renderReport(summary));
    return summary;
  }

  close() {
    try {
      this.db?.close();
      this.db = undefined;
    } finally {
      this.lock?.close();
      this.lock = undefined;
    }
  }
}
