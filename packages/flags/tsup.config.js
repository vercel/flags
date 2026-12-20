import { defineConfig } from 'tsup';

/**
 * Keeps the imports of `flags/framework` and `flags/modules`, which the
 * build plugin of a framework replaces with a bundler alias. tsconfig.json maps it to the
 * source for the type check, and esbuild would follow that mapping and
 * bundle it. A bundler alias of the application can only replace an import
 * which is still there.
 */
const keepFrameworkImport = {
  name: 'keep-framework-import',
  setup(build) {
    build.onResolve({ filter: /^flags\/(framework|modules)$/ }, (args) => ({
      path: args.path,
      external: true,
    }));
  },
};

const defaultConfig = {
  format: ['esm', 'cjs'],
  splitting: true,
  sourcemap: true,
  minify: false,
  clean: true,
  skipNodeModulesBundle: true,
  // Only the CLI uses these parsers. Applications need no extra dependencies.
  noExternal: ['@babel/parser', 'get-tsconfig', 'resolve-pkg-maps'],
  dts: true,
  external: [/^node:.*/, 'node_modules'],
  esbuildPlugins: [keepFrameworkImport],
  // import.meta.url in the CommonJS build, for flags/register
  shims: true,
};

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    // A separate entry, so that a bundler can replace it with an alias
    framework: 'src/framework-module.ts',
    // The same for the list of the modules for the manifest
    modules: 'src/modules-module.ts',
    react: 'src/react/index.tsx',
    analytics: 'src/analytics.ts',
    runtime: 'src/runtime-module.ts',
    manifest: 'src/manifest.ts',
    tooling: 'src/tooling.ts',
    'jest-transform': 'src/jest-transform.ts',
    // The command `flags`, the bin of the package
    cli: 'src/cli.ts',
    // node --import flags/register: flags files without a bundler
    register: 'src/node-register.ts',
    // The hooks of flags/register, which module.register loads
    'register-hooks': 'src/register-hooks.ts',
  },
  ...defaultConfig,
});
