/**
 * The load hook of `flags/register` for `import` of flags files. It runs in
 * the thread of the module hooks of Node.js (`module.register`).
 */
import { fileURLToPath } from 'node:url';
import { compileForNode, moduleFormatOf } from './flags-file/node';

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
  const fileName = fileURLToPath(path);
  // With the source, Node.js finds the names of the exports of a CommonJS
  // module (exports.name = …), so that import { name } works
  const format = moduleFormatOf(fileName);
  return {
    format,
    source: compileForNode(fileName, format),
    shortCircuit: true,
  };
}
