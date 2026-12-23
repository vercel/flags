import { compileFlagsFile } from './flags-file/compile';

/** Compile .flags imports in Vite and Vitest using the resolved project root. */
export function flags() {
  let projectDir: string;
  return {
    name: 'flags:files',
    enforce: 'pre' as const,
    configResolved(config: { root: string }) {
      projectDir = config.root;
    },
    transform(code: string, id: string, options?: { ssr?: boolean }) {
      const fileName = id.split(/[?#]/, 1)[0];
      if (!fileName?.endsWith('.flags') || id.startsWith('\0')) {
        return null;
      }
      return {
        code: compileFlagsFile(code, {
          emit: ['code'],
          fileName,
          projectDir,
          target: options?.ssr ? 'server' : 'browser',
        }).code,
        map: null,
      };
    },
  };
}
