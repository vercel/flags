import { defineConfig } from 'tsdown';

const entry = {
  index: 'src/index.ts',
  next: 'src/next/index.ts',
  sveltekit: 'src/sveltekit/index.ts',
  react: 'src/react/index.tsx',
  analytics: 'src/analytics.ts',
};

export default defineConfig([
  {
    entry,
    format: {
      esm: { dts: false },
      cjs: { dts: { sourcemap: false } },
    },
    fixedExtension: false,
    sourcemap: true,
    minify: false,
    clean: true,
    // Keep bare builtin imports for Next.js 15 Edge Middleware.
    nodeProtocol: 'strip',
    deps: { neverBundle: true },
  },
  // Emit ESM declarations separately until sxzz/rolldown-plugin-dts#419 is fixed.
  {
    entry,
    format: ['esm'],
    fixedExtension: false,
    clean: false,
    nodeProtocol: 'strip',
    dts: { dtsOnly: true, sourcemap: false },
    deps: { neverBundle: true },
  },
]);
