import { DatabaseSync } from 'node:sqlite';
import { appendFileSync, mkdirSync, lstatSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateId } from './ledger.js';
import { renderShift } from './shift-report.js';

function safe(path, dir = false) {
  try {
    const info = lstatSync(path);
    if (info.isSymbolicLink() || (dir ? !info.isDirectory() : !info.isFile() || info.nlink !== 1))
      throw new Error('Unsafe shift path');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

export class ShiftLog {
  constructor(root, id, config) {
    this.folder = join(root, 'runs', validateId(id));
    for (const path of [join(root,'runs'), this.folder]) {
      safe(path, true);
      mkdirSync(path,{recursive:true});
    }
    for (const name of ['shift.sqlite', 'owner.sqlite']) {
      for (const suffix of ['', '-journal','-wal','-shm']) safe(join(this.folder,name+suffix));
    }
    try {
      this.owner = new DatabaseSync(join(this.folder,'owner.sqlite'));
      this.owner.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
      this.db = new DatabaseSync(join(this.folder,'shift.sqlite'));
      this.db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, data TEXT NOT NULL)');
      this.insert = this.db.prepare('INSERT INTO events(seq,data) VALUES(?,?)');
      this.done = new Set();
      this.replies = new Map();
      this.history = {};
      this.seq = 0;
      this.session = 0;
      const records = [];
      for (const row of this.db.prepare('SELECT * FROM events ORDER BY seq').iterate()) {
        const event = JSON.parse(row.data);
        if (event.seq !== ++this.seq) throw new Error('Invalid sequence');
        if (event.type === 'session.start' && JSON.stringify(event.config) !== JSON.stringify(config))
          throw new Error('Different options, model or code. Use a new run id.');
        records.push(row.data);
        this.session = event.session;
        this.accept(event);
        this.finished = event.type === 'session.end' && event.status === 'complete';
      }
      this.write('shift.jsonl',records.length ? records.join('\n')+'\n' : '');
      this.session++;
      this.config = config;
    } catch (error) {this.close(); throw error;}
  }
  accept(event) {
    const {task,type,role,attempt} = event;
    if (type === 'task.end') {
      this.done.add(task);
      this.replies.delete(task);
      if (event.plan && event.status !== 'error') {
        const counts = this.history[event.plan.target] ??= {verified:0,review:0};
        counts[event.status]++;
      }
    } else if (type === 'model.start' || type === 'model.end') {
      const responses = this.replies.get(task) ?? new Map();
      responses.set(role + attempt,event);
      this.replies.set(task,responses);
    }
  }
  emit(type, fields = {}) {
    const value = {seq:this.seq+1, at:new Date().toISOString(),session:this.session,type,...fields};
    const json = JSON.stringify(value);
    const path = join(this.folder,'shift.jsonl');
    safe(path);
    this.insert.run(value.seq,json);
    this.seq++;
    this.accept(value);
    appendFileSync(path,json+'\n',{flush:true});
    return value;
  }
  write(name, data) {
    const path = join(this.folder,name);
    safe(path); safe(path+'.tmp');
    writeFileSync(path+'.tmp',data,{flush:true});
    renameSync(path+'.tmp',path);
  }
  snapshot(summary) {
    this.write('shift.json',JSON.stringify(summary,null,2)+'\n');
    this.write('index.html',renderShift(summary));
  }
  close() { try { this.db?.close(); } finally { this.owner?.close(); } }
}
