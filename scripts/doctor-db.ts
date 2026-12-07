import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataPath } from '../apps/runtime/server.ts';
export function databaseStatus() {
  const dir = dataPath(),
    file = join(dir, 'workbench.sqlite');
  if (!existsSync(file)) return { migration: '首次启动时创建', listener: null };
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    let listener = null;
    const port = join(dir, 'runtime.json');
    if (existsSync(port)) {
      try {
        const d = JSON.parse(readFileSync(port, 'utf8'));
        process.kill(d.pid, 0);
        listener = { pid: d.pid, port: d.port };
      } catch {
        /* Inactive or stale descriptor. */
      }
    }
    return {
      migration: db.prepare('PRAGMA user_version').get()?.user_version,
      wal: db.prepare('PRAGMA journal_mode').get()?.journal_mode,
      listener,
      recovery: db
        .prepare(
          "SELECT state,count(*) count FROM outbox WHERE state IN ('queued','leased','dispatching','accepted','unknown') GROUP BY state",
        )
        .all(),
    };
  } finally {
    db.close();
  }
}
