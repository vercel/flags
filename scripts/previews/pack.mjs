import { execFileSync } from 'node:child_process';
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// pnpm pack handles publish files, catalogs, and workspace peer ranges.
// Point siblings at their tarballs before packing, as pkg.pr.new does.
const [base, output] = process.argv.slice(2);
const prefix = new URL(base);
const packages = new Map();
for (const file of globSync('packages/*/package.json')) {
  const original = readFileSync(file, 'utf8');
  const manifest = JSON.parse(original);
  if (!manifest.private) {
    const path = `${manifest.name.replace(/^@/, '')}.tgz`;
    packages.set(manifest.name, { path, manifest, original, file });
  }
}

for (const { path, manifest, original, file } of packages.values()) {
  for (const deps of [
    manifest.dependencies,
    manifest.optionalDependencies,
    manifest.devDependencies,
  ]) {
    for (const name of Object.keys(deps ?? {})) {
      const sibling = packages.get(name);
      if (sibling) {
        deps[name] = new URL(sibling.path, prefix).href;
      }
    }
  }

  const tarball = resolve(output, path);
  mkdirSync(dirname(tarball), { recursive: true });
  try {
    writeFileSync(file, JSON.stringify(manifest));
    execFileSync('pnpm', ['pack', '--out', tarball], {
      cwd: dirname(file),
      stdio: 'inherit',
    });
  } finally {
    writeFileSync(file, original);
  }
}
