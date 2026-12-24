import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    binding: 'src/binding.ts',
    'binding.shared': 'src/binding.shared.ts',
    manifest: 'src/manifest.ts',
    modules: 'src/modules.ts',
    'manifest-loader': 'src/manifest-loader.ts',
    'flags-file-loader': 'src/flags-file-loader.ts',
    plugin: 'src/plugin.ts',
  },
  format: ['esm', 'cjs'],
  splitting: true,
  sourcemap: true,
  clean: true,
  skipNodeModulesBundle: true,
  dts: true,
  external: [/^node:.*/],
});
