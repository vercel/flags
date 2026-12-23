import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  splitting: true,
  sourcemap: true,
  minify: false,
  clean: true,
  skipNodeModulesBundle: true,
  // canonicalize is ESM-only: bundle it so the CJS output has no broken require.
  noExternal: ['canonicalize'],
  dts: true,
  external: ['node_modules'],
});
