import { createHash } from 'node:crypto';
import { compileFlagsFile } from './flags-file/compile';

/** Jest supplies the project root for each test project. */
function process(
  source: string,
  fileName: string,
  { config }: { config: { rootDir: string } },
): { code: string } {
  const { code } = compileFlagsFile(source, {
    emit: ['code'],
    fileName,
    projectDir: config.rootDir,
    format: 'commonjs',
  });
  return { code };
}

// The compiler resolves import paths on disk. A module can move even when
// the flags file and the Jest configuration stay the same.
function getCacheKey(
  source: string,
  fileName: string,
  options: {
    config: { rootDir: string };
    configString: string;
    instrument: boolean;
  },
): string {
  const { code } = process(source, fileName, options);
  return createHash('sha256')
    .update(
      JSON.stringify([
        fileName,
        source,
        options.configString,
        options.instrument,
        code,
      ]),
    )
    .digest('hex');
}

export default { process, getCacheKey };
