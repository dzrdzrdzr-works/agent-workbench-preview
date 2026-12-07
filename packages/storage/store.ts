import { DatabaseSync, backup, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { schema } from './schema.ts';

export type Row = Record<string, any>;
export const id = () => randomUUID();
export const now = () => new Date().toISOString();
export const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export class Fault extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
export function requireThat(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new Fault(code, message);
}
export class Store {
  db: DatabaseSync;
  dir: string;
  private committed: Array<Array<() => void>> = [];
  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(join(dir, 'workbench.sqlite'));
    this.db.exec('PRAGMA busy_timeout=5000');
    const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
    requireThat(
      version === 0 || version === 1 || version === 2 || version === 3 || version === 4 || version === 5 || version === 6 || version === 7,
      'DATABASE_VERSION',
      '数据库版本高于应用支持的版本',
    );
    this.db.exec(schema);
    if (!this.one('SELECT id FROM events LIMIT 1'))
      this.event('workspace.created', {}, { name: '本地工作区' });
  }
  exec(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args);
  }
  all(sql: string, ...args: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...args);
  }
  one(sql: string, ...args: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...args);
  }
  need(sql: string, ...args: SQLInputValue[]): Row {
    const row = this.one(sql, ...args);
    requireThat(row, 'NOT_FOUND', '记录不存在');
    return row;
  }
  tx<T>(work: () => T): T {
    if (this.db.isTransaction) {
      const point = 'sp_' + id().replaceAll('-', '');
      this.db.exec('SAVEPOINT ' + point);
      this.committed.push([]);
      try {
        const value = work();
        this.db.exec('RELEASE ' + point);
        const callbacks = this.committed.pop()!;
        this.committed.at(-1)!.push(...callbacks);
        return value;
      } catch (err) {
        this.db.exec('ROLLBACK TO ' + point);
        this.db.exec('RELEASE ' + point);
        this.committed.pop();
        throw err;
      }
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.committed.push([]);
    try {
      const value = work();
      this.db.exec('COMMIT');
      for (const callback of this.committed.pop()!) queueMicrotask(callback);
      return value;
    } catch (err) {
      this.db.exec('ROLLBACK');
      this.committed.pop();
      throw err;
    }
  }
  afterCommit(callback: () => void) {
    if (this.committed.length) this.committed.at(-1)!.push(callback);
    else {
      requireThat(!this.db.isTransaction, 'TRANSACTION_SCOPE', '操作必须通过工作区事务保存');
      queueMicrotask(callback);
    }
  }
  event(type: string, refs: Row, body: Row = {}, parents: string[] = []) {
    const event = id();
    this.exec(
      'INSERT INTO events(id,type,root,run,session,turn,generation,contract,observed,source,body) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      event,
      type,
      refs.root ?? null,
      refs.run ?? null,
      refs.session ?? null,
      refs.turn ?? null,
      refs.generation ?? null,
      refs.contract ?? null,
      now(),
      refs.source ?? null,
      JSON.stringify(body),
    );
    for (const parent of new Set(parents.filter(Boolean)))
      this.exec('INSERT INTO causes VALUES(?,?)', event, parent);
    return event;
  }
  revision() {
    return Number(this.need('SELECT coalesce(max(revision),0) AS n FROM commands').n);
  }
  command(key: string, expected: number, request: Row, perform: () => Row): Row {
    requireThat(
      typeof key === 'string' && key.length >= 8 && key.length <= 128,
      'KEY_REQUIRED',
      '需要有效的命令幂等键',
    );
    return this.tx(() => {
      const digest = hash(JSON.stringify(request));
      const prev = this.one('SELECT * FROM commands WHERE id=?', key);
      if (prev) {
        requireThat(prev.fingerprint === digest, 'KEY_CONFLICT', '同一幂等键对应不同操作');
        return JSON.parse(prev.result);
      }
      const revision = this.revision();
      requireThat(expected === revision, 'STALE_VERSION', '工作区版本已更新，请刷新后重试');
      const result = { ...perform(), revision: revision + 1 };
      this.exec(
        'INSERT INTO commands VALUES(?,?,?,?)',
        key,
        digest,
        revision + 1,
        JSON.stringify(result),
      );
      return result;
    });
  }
  events(after = 0, root?: string, limit = 1000): Row[] {
    const sql =
      'SELECT e.*,(SELECT json_group_array(parent) FROM causes WHERE child=e.id) AS parents FROM events e WHERE seq>?' +
      (root ? ' AND root=?' : '') +
      ' ORDER BY seq LIMIT ?';
    return this.all(sql, ...(root ? [after, root, limit] : [after, limit])).map((e) => ({
      ...e,
      body: JSON.parse(e.body),
      parents: JSON.parse(e.parents),
    }));
  }
  async backupTo(file: string) {
    return backup(this.db, file);
  }
  close() {
    this.db.close();
  }
}
