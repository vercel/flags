/**
 * The load hook of `flags/register` for `import` of flags files. It runs in
 * the thread of the module hooks of Node.js (`module.register`).
 */
import { fileURLToPath } from 'node:url';
import { compileForNode } from './flags-file/node';

interface LoadResult {
  format?: string | null;
  source?: string | ArrayBuffer | Uint8Array | null;
  shortCircuit?: boolean;
}

export async function load(
  url: string,
  context: unknown,
  nextLoad: (url: string, context?: unknown) => Promise<LoadResult>,
): Promise<LoadResult> {
  const path = url.split('?')[0] as string;
  if (!url.startsWith('file:') || !path.endsWith('.flags')) {
    return nextLoad(url, context);
  }
  // Always an ES module: its namespace has the flags in the order of their
  // names, and no default. require() gets a CommonJS module with the same
  // exports from the handler of the extension .flags.
  return {
    format: 'module',
    source: compileForNode(fileURLToPath(path), 'module'),
    shortCircuit: true,
  };
}
