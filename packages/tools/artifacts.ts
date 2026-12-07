import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import * as AjvModule from 'ajv/dist/2020.js';
import { Store, id, hash, requireThat, type Row } from '../storage/store.ts';
import { teamSchema, defaultSchema } from '../contracts/tools.ts';
import { checkModule } from './validation.ts';
import { verifyTrusted } from './registry.ts';
const Ajv2020 = AjvModule.Ajv2020;
// JSON Schema 2020-12 permits required keys without corresponding properties.
const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  strictRequired: false,
  validateFormats: false,
  ownProperties: true,
});
export function validateSchema(schema: Row, value: unknown) {
  const check = ajv.compile(schema);
  return {
    pass: !!check(value),
    errors: (check.errors ?? []).map((e) => e.instancePath + ' ' + e.message),
  };
}
export class Artifacts {
  store: Store;
  constructor(store: Store) {
    this.store = store;
  }
  read(hashValue: string) {
    requireThat(/^[a-f\d]{64}$/.test(hashValue), 'INVALID', '内容摘要无效');
    const data = readFileSync(join(this.store.dir, 'objects', hashValue), 'utf8');
    requireThat(hash(data) === hashValue, 'HASH_MISMATCH', '产物内容校验失败');
    return JSON.parse(data);
  }
  publish(job: Row, turn: string, name: string, value: Row, parent: string, submit: boolean) {
    const s = this.store;
    const run = s.need('SELECT * FROM runs WHERE id=?', job.run);
    const spec = JSON.parse(run.spec);
    requireThat(
      value && typeof value === 'object' && !Array.isArray(value),
      'INVALID',
      '需要 JSON 对象',
    );
    const raw = JSON.stringify(value);
    requireThat(Buffer.byteLength(raw) <= 120000, 'TOO_LARGE', '产物超过 120 KB');
    const digest = hash(raw),
      dir = join(s.dir, 'objects');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, digest);
    if (!existsSync(file)) writeFileSync(file, raw, { flag: 'wx' });
    requireThat(hash(readFileSync(file)) === digest, 'HASH_MISMATCH', '产物写入校验失败');
    const checked = submit
      ? validateSchema(spec.schema ?? (run.kind === 'team' ? teamSchema : defaultSchema), value)
      : { pass: true, errors: [] as string[] };
    if (submit && value.attachments !== undefined) {
      if (!Array.isArray(value.attachments)) checked.errors.push('attachments 必须为工作台产物 ID 数组');
      else
        for (const ref of value.attachments) {
          const a =
            typeof ref === 'string' &&
            s.one('SELECT * FROM artifacts WHERE id=? AND run=?', ref, run.id);
          if (!a) checked.errors.push('附件不存在或不在本任务范围');
          else this.read(a.hash);
        }
      checked.pass = checked.errors.length === 0;
    }
    const test =
      submit && spec.validator === 'sum-module-v1'
        ? checkModule(s.dir, value, spec.validatorHash)
        : submit && spec.validator?.startsWith('local:')
          ? verifyTrusted(s, spec.validator, spec.validatorHash, value)
          : null;
    if (test && !test.verified) {
      checked.pass = false;
      checked.errors.push(test.error);
    }
    const version = Number(
      s.need('SELECT coalesce(max(version),0)+1 n FROM artifacts WHERE run=? AND name=?', run.id, name)
        .n,
    );
    const aid = id();
    const holds:string[]=[];
    if (submit && checked.pass) {
      if (spec.pauseOnDispute && Array.isArray(value.disagreements) && value.disagreements.length)
        holds.push('报告列出了分歧');
      if (spec.pauseWithoutEvidence) {
        const manifest=JSON.parse(s.one('SELECT manifest FROM model_turns WHERE id=?',turn)?.manifest ?? '{}');
        const prior=new Set<string>();
        const normalize=(v:unknown)=>String(v).trim().replace(/\s+/g,' ').toLowerCase();
        const collect=(v:Row)=>{ if (Array.isArray(v.evidence)) for (const x of v.evidence) prior.add(normalize(x)); };
        for (const d of manifest.dependencies ?? []) collect(d.value);
        const previous=s.one("SELECT hash FROM artifacts WHERE run=? AND name='交付结果' AND status='accepted' ORDER BY version DESC LIMIT 1",run.id);
        if (previous) collect(this.read(previous.hash));
        if (!Array.isArray(value.evidence) || !value.evidence.some((x:unknown)=>normalize(x) && !prior.has(normalize(x))))
          holds.push('证据字段中没有新的文字记录');
      }
    }
    const status = !submit
      ? 'published'
      : !checked.pass
        ? 'rejected'
        : spec.approval || spec.reviewer || holds.length
          ? 'approval'
          : 'accepted';
    const refs = { ...job, turn };
    const event = s.event(
      'artifact.version',
      refs,
      { artifact: aid, name, version, hash: digest, status, holds },
      [parent],
    );
    s.exec(
      'INSERT INTO artifacts VALUES(?,?,?,?,?,?,?,?,?)',
      aid,
      run.id,
      turn,
      version,
      digest,
      name,
      status,
      spec.contractHash,
      event,
    );
    if (test) {
      const evt = s.event('validator.executed', refs, { artifact: aid, ...test }, [event]);
      s.exec(
        'INSERT INTO validations VALUES(?,?,?,?,?,?)',
        id(),
        aid,
        'protected-script',
        test.verified ? 1 : 0,
        JSON.stringify(test),
        evt,
      );
    }
    if (submit) {
      const ve = s.event(
        'validation.checked',
        refs,
        { artifact: aid, passed: checked.pass, reasons: checked.errors },
        [event],
      );
      s.exec(
        'INSERT INTO validations VALUES(?,?,?,?,?,?)',
        id(),
        aid,
        'schema+integrity',
        checked.pass ? 1 : 0,
        JSON.stringify(checked.errors),
        ve,
      );
    }
    return {
      ok: checked.pass,
      artifactId: aid,
      hash: digest,
      version,
      status,
      errors: checked.errors,
      event,
    };
  }
}
