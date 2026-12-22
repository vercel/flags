import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

function measure(cwd) {
  const paths = [];
  for (const file of globSync('packages/*/package.json', { cwd })) {
    const manifest = JSON.parse(readFileSync(join(cwd, file), 'utf8'));
    if (!manifest.private) {
      paths.push(`./${dirname(file)}`);
    }
  }
  if (!paths.length) {
    throw new Error(`No public packages in ${cwd}`);
  }
  const packages = JSON.parse(
    execFileSync(
      'npm',
      ['pack', '--dry-run', '--ignore-scripts', '--json', ...paths],
      { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    ),
  );
  return new Map(packages.map((pkg) => [pkg.name, pkg]));
}

function difference(before, after, field) {
  if (!before) {
    return `New: ${after[field].toLocaleString('en-US')}`;
  }
  if (!after) {
    return 'Removed';
  }
  const delta = after[field] - before[field];
  const sign = delta > 0 ? '+' : '';
  return `${after[field].toLocaleString('en-US')} (${sign}${delta.toLocaleString('en-US')})`;
}

const base = measure(process.argv[2]);
const candidate = measure(process.argv[3]);
const names = new Set([...base.keys(), ...candidate.keys()]);
console.log('## npm package sizes');
console.log('Bytes after merge (change from base). Excludes dependencies.');
console.log('\n| Package | Tarball | Unpacked |\n|---|---:|---:|');
for (const name of [...names].sort()) {
  const before = base.get(name);
  const after = candidate.get(name);
  console.log(
    `| \`${name}\` | ${difference(before, after, 'size')} | ${difference(before, after, 'unpackedSize')} |`,
  );
}
