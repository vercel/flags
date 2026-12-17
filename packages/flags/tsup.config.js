import { defineConfig } from 'tsup';

const defaultConfig = {
  format: ['esm', 'cjs'],
  splitting: true,
  sourcemap: true,
  minify: false,
  clean: true,
  skipNodeModulesBundle: true,
  dts: true,
  // The source path in tsconfig lets tsc run before dist exists. Keep the
  // import external in both esbuild and the declaration bundler so the
  // application can still select its framework.
  esbuildOptions(options) {
    options.external = [...(options.external ?? []), 'flags/framework'];
  },
  external: ['flags/framework', /^node:.*/, 'node_modules'],
};

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    framework: 'src/framework.ts',
    next: 'src/next/index.ts',
    sveltekit: 'src/sveltekit/index.ts',
    react: 'src/react/index.tsx',
    analytics: 'src/analytics.ts',
  },
  ...defaultConfig,
});
