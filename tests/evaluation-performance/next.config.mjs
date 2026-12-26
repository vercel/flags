import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

const packages = join(process.env.BENCH_ROOT, 'packages');
const core = join(packages, 'vercel-flags-core/dist');

// The baseline can still have separate Next.js entry points.
const coreEntry = existsSync(join(core, 'index.js')) ? 'js' : 'next-js.js';

// Turbopack must be able to resolve both checkouts, including sibling worktrees.
let root = import.meta.dirname;
while (relative(root, packages).startsWith('../')) {
  root = dirname(root);
}
const alias = (file) => `./${relative(import.meta.dirname, file)}`;

export default {
  cacheComponents: true,
  partialPrefetching: true,
  distDir: `.next/${process.env.BENCH_SIDE}`,
  experimental: { cpus: 2 },
  turbopack: {
    root,
    resolveAlias: {
      'bench-sdk':
        process.env.BENCH_V4 === 'true'
          ? alias(join(import.meta.dirname, 'v4.mjs'))
          : alias(join(packages, 'flags/dist/index.js')),
      'bench-root': alias(join(packages, 'flags/dist/index.js')),
      'bench-next': alias(join(packages, 'flags/dist/next.js')),
      'bench-adapter': alias(join(packages, 'adapter-vercel/dist/index.js')),
      'bench-core': alias(join(core, `index.${coreEntry}`)),
      'bench-provider': alias(join(core, `openfeature.${coreEntry}`)),
      'flags/framework': alias(
        join(packages, 'framework-next/dist/binding.js'),
      ),
    },
  },
};
