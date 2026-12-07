import { createRequire } from 'node:module';
import { readFileSync, existsSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
export function writeNotices() {
  const queue = [resolve('package.json')],
    seen = new Set(),
    notices = [];
  while (queue.length) {
    const manifest = queue.shift();
    if (seen.has(manifest)) continue;
    seen.add(manifest);
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    const req = createRequire(manifest);
    if (manifest !== resolve('package.json')) {
      const folder = join(manifest, '..');
      const licenseFiles = readdirSync(folder, { withFileTypes: true }).filter(
        (f) => f.isFile() && /^(licen[sc]e|copying)(?:$|[.-])/i.test(f.name),
      );
      const license = licenseFiles.map((f) => readFileSync(join(folder, f.name), 'utf8')).join('\n');
      notices.push(
        pkg.name +
          ' ' +
          pkg.version +
          ' · ' +
          (typeof pkg.license === 'string' ? pkg.license : 'see upstream package') +
          '\n' +
          license,
      );
    }
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      const file = (req.resolve.paths(name) ?? [])
        .map((p) => join(p, name, 'package.json'))
        .find(existsSync);
      if (file) queue.push(realpathSync(file));
    }
  }
  writeFileSync('dist/THIRD_PARTY_NOTICES.txt', notices.sort().join('\n\n') + '\n');
}
