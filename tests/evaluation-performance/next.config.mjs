import { join } from 'node:path';

const packages = join(process.env.BENCH_ROOT, 'packages');
const core = join(packages, 'vercel-flags-core/dist');

export default {
  cacheComponents: true,
  partialPrefetching: true,
  distDir: `.next/${process.env.BENCH_SIDE}`,
  experimental: { cpus: 2 },
  webpack(config) {
    Object.assign(config.resolve.alias, {
      'bench-sdk$':
        process.env.BENCH_V4 === 'true'
          ? join(import.meta.dirname, 'v4.mjs')
          : join(packages, 'flags/dist/index.js'),
      'bench-root$': join(packages, 'flags/dist/index.js'),
      'bench-next$': join(packages, 'flags/dist/next.js'),
      'bench-adapter$': join(packages, 'adapter-vercel/dist/index.js'),
      'bench-core$': join(core, 'index.next-js.js'),
      'bench-provider$': join(core, 'openfeature.next-js.js'),
      'flags/framework$': join(packages, 'framework-next/dist/binding.js'),
    });
    return config;
  },
};
