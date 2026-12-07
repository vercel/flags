/**
 * Lets Node.js load flags files without a bundler, e.g. in a script which
 * runs with `tsx` or `node`:
 *
 * ```sh
 * node --import flags/register scripts/generate.ts
 * tsx --import flags/register scripts/generate.ts
 * ```
 *
 * A flags file becomes the same module as with a framework plugin: `flag()`
 * with the source modules of the project. The module is an ES module in a
 * package with `"type": "module"`, else CommonJS, as for a `.js` file. It
 * also writes the declaration file next to the flags file, e.g.
 * `app.flags.d.ts`, if it changed.
 *
 * - `require()` gets the module from a handler of the extension `.flags`,
 *   as `tsx` and `ts-node` do for `.ts`.
 * - `import` gets it from a load hook of `module.register` (Node.js 20.6 or
 *   newer), which works next to the hooks of `tsx`.
 */
import Module, { register } from 'node:module';
import { compileForNode } from './flags-file/node';

interface CommonJsModule {
  _compile(code: string, fileName: string): void;
}

const extensions = (
  Module as unknown as {
    _extensions: Record<
      string,
      (module: CommonJsModule, fileName: string) => void
    >;
  }
)._extensions;

extensions['.flags'] = (module, fileName) => {
  module._compile(compileForNode(fileName, 'commonjs'), fileName);
};

// The build replaces import.meta.url in the CommonJS module (shims of tsup)
register('./register-hooks.js', import.meta.url);
