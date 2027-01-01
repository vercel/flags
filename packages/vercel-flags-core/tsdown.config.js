import { defineConfig } from 'tsdown';

/**
 * @param {string[]} entry
 * @param {boolean} clean
 */
function entryConfigs(entry, clean) {
  return defineConfig([
    {
      entry,
      format: {
        esm: { dts: false },
        cjs: { dts: { sourcemap: false } },
      },
      fixedExtension: false,
      sourcemap: true,
      minify: false,
      clean,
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
}

export default defineConfig([
  ...entryConfigs(['src/index.default.ts', 'src/openfeature.default.ts'], true),
  // Next.js-specific entry point (separate config to avoid split types)
  ...entryConfigs(
    ['src/index.next-js.ts', 'src/openfeature.next-js.ts'],
    false,
  ),
]);
