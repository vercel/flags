import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  fixedExtension: false,
  sourcemap: true,
  minify: false,
  clean: false,
  dts: { sourcemap: false },
  deps: { neverBundle: true },
});
