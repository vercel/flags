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
 * with the source modules of the project. It also writes the declaration
 * file next to the flags file, e.g. `app.flags.d.ts`, if it changed.
 *
 * - `import` gets an ES module from a load hook of `module.register`
 *   (Node.js 20.6 or newer), which works next to the hooks of `tsx`.
 * - `require()` gets a CommonJS module from a handler of the extension
 *   `.flags`, as `tsx` and `ts-node` do for `.ts`. It has the same exports
 *   in the same order, and `__esModule`, so that `import * as flags` gives
 *   the same object in each case.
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
