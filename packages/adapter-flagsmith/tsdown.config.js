import { defineConfig } from 'tsdown';

// eslint-disable-next-line import/no-default-export -- [@vercel/style-guide@5 migration]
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
