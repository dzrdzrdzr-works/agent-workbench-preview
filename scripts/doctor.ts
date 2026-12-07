import { databaseStatus } from './doctor-db.ts';
import { probeMany } from '../packages/adapters/probe.ts';
import { DatabaseSync } from 'node:sqlite';
import { platform, release } from 'node:os';
const db = new DatabaseSync(':memory:');
const result = await probeMany();
console.log(
  JSON.stringify(
    {
      platform: platform(),
      os: release(),
      node: process.version,
      sqlite: db.prepare('select sqlite_version() version').get(),
      database: databaseStatus(),
      providers: result,
    },
    null,
    2,
  ),
);
db.close();
