import { DatabaseSync } from 'node:sqlite';
import { mkdir, copyFile, readFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Store, id, requireThat, hash } from './store.ts';
export function requestBackup(s: Store) {
  const key = id(),
    path = join(s.dir, 'backups', key);
  s.exec('INSERT INTO backups VALUES(?,?,?)', key, path, 'pending');
  return { id: key, path };
}
export async function finishBackup(s: Store, key: string) {
  const r = s.need('SELECT * FROM backups WHERE id=?', key);
  if (r.state === 'complete') return;
  if (await stat(join(r.path, 'workbench.sqlite')).catch(() => null)) {
    s.exec("UPDATE backups SET state='complete' WHERE id=?", key);
    return;
  }
  const stage = r.path + '.' + id() + '.partial';
  await mkdir(join(stage, 'objects'), { recursive: true });
  await s.backupTo(join(stage, 'workbench.sqlite'));
  const db = new DatabaseSync(join(stage, 'workbench.sqlite'), { readOnly: true });
  try {
    requireThat(
      db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok',
      'BACKUP',
      '快照完整性检查失败',
    );
    for (const row of db.prepare('SELECT distinct hash FROM artifacts').all()) {
      const h = String(row.hash),
        src = join(s.dir, 'objects', h),
        dest = join(stage, 'objects', h);
      await copyFile(src, dest);
      requireThat(hash(await readFile(dest)) === h, 'BACKUP', '备份产物摘要不一致');
    }
    const validators = db.prepare('SELECT distinct hash FROM trusted_validators').all();
    if (validators.length) await mkdir(join(stage, 'trusted-validators'));
    for (const row of validators) {
      const digest = String(row.hash),
        file = digest + '.mjs',
        dest = join(stage, 'trusted-validators', file);
      await copyFile(join(s.dir, 'trusted-validators', file), dest);
      requireThat(hash(await readFile(dest)) === digest, 'BACKUP', '备份验证器摘要不一致');
    }
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='message_inputs'").get()) {
      const inputs = db.prepare('SELECT DISTINCT digest FROM message_inputs').all();
      if (inputs.length) await mkdir(join(stage, 'input_blobs'));
      for (const row of inputs) {
        const digest = String(row.digest);
        requireThat(/^[a-f0-9]{64}$/.test(digest), 'BACKUP', '附件摘要无效');
        const target = join(stage, 'input_blobs', digest);
        await copyFile(join(s.dir, 'input_blobs', digest), target);
        requireThat(hash(await readFile(target)) === digest, 'BACKUP', '备份附件摘要不一致');
      }
    }
  } finally {
    db.close();
  }
  await rename(stage, r.path);
  s.tx(() => {
    s.exec("UPDATE backups SET state='complete' WHERE id=?", key);
    s.event('backup.created', {}, { id: key });
  });
}
