import { defineConfig } from 'tsdown';

const entry = ['src/index.ts', 'src/provider/index.ts'];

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
    clean: false,
    deps: { neverBundle: true },
  },
  // Emit ESM declarations separately until sxzz/rolldown-plugin-dts#419 is fixed.
  {
    entry,
    format: ['esm'],
    fixedExtension: false,
    clean: false,
    dts: { dtsOnly: true, sourcemap: false },
    deps: { neverBundle: true },
  },
]);
