import { globSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

// Also measure common tree-shaken imports from the larger entry points.
const named = {
  flags: [
    'flag',
    'evaluate',
    'precompute',
    'defineSource',
    'TypedInMemoryProvider',
  ],
  '@vercel/flags-core': ['createClient', 'flagsClient'],
  '@vercel/flags-core/openfeature': ['VercelProvider'],
  '@flags-sdk/next/plugin': ['withFlags'],
  '@flags-sdk/sveltekit': ['createHandle'],
};

const results = [];
const manifests = globSync(
  'packages/{flags,vercel-flags-core,framework-*}/package.json',
);
for (const file of manifests.sort()) {
  const pkg = JSON.parse(readFileSync(file, 'utf8'));
  // Some framework packages only publish a README.
  if (pkg.private || !pkg.exports) {
    continue;
  }
  for (const [key, target] of Object.entries(pkg.exports)) {
    if (!target || key.endsWith('.json') || key.includes('*')) {
      continue;
    }
    const path = `${pkg.name}${key.slice(1)}`;
    const variants = target['next-js'] ? [[], ['next-js']] : [[]];
    for (const conditions of variants) {
      for (const symbol of [null, ...(named[path] ?? [])]) {
        const dir = resolve(dirname(file));
        const input = symbol
          ? {
              stdin: {
                contents: `export { ${symbol} } from "${path}"`,
                resolveDir: dir,
              },
            }
          : { entryPoints: [path] };
        const { outputFiles } = await build({
          ...input,
          absWorkingDir: dir,
          conditions,
          platform: 'node',
          logOverride: { 'ignored-bare-import': 'silent' },
          format: 'esm',
          bundle: true,
          minify: true,
          treeShaking: true,
          write: false,
          external: [
            ...Object.keys(pkg.peerDependencies ?? {}),
            '@vercel/flags-definitions',
            '$app/*',
            '$env/*',
          ],
        });
        const name = [path, symbol, ...conditions].filter(Boolean).join(' · ');
        results.push({ name, size: gzipSync(outputFiles[0].contents).length });
      }
    }
  }
}
if (!results.length) {
  throw new Error('No package exports found');
}
console.log(JSON.stringify(results));
