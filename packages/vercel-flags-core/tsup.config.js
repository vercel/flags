import { defineConfig } from 'tsup';

export default [
  defineConfig({
    entry: ['src/index.default.ts', 'src/openfeature.default.ts'],
    format: ['esm', 'cjs'],
    splitting: true,
    sourcemap: true,
    minify: false,
    clean: true,
    skipNodeModulesBundle: true,
    // canonicalize is ESM-only: bundle it so the CJS output has no broken require.
    noExternal: ['canonicalize'],
    dts: true,
    external: [
      'node_modules',
      '@vercel/flags-definitions',
      '@vercel/flags-definitions/definitions.json',
    ],
  }),
  // Next.js-specific entry point (separate config to avoid split types)
  defineConfig({
    entry: ['src/index.next-js.ts', 'src/openfeature.next-js.ts'],
    format: ['esm', 'cjs'],
    splitting: true,
    sourcemap: true,
    minify: false,
    clean: false,
    skipNodeModulesBundle: true,
    // canonicalize is ESM-only: bundle it so the CJS output has no broken require.
    noExternal: ['canonicalize'],
    dts: true,
    external: [
      'node_modules',
      '@vercel/flags-definitions',
      '@vercel/flags-definitions/definitions.json',
    ],
  }),
];
