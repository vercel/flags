import { compileFlagsFile } from './flags-file/compile';

/** Jest supplies the project root for each test project. */
function process(
  source: string,
  fileName: string,
  { config }: { config: { rootDir: string } },
): { code: string } {
  const { code } = compileFlagsFile(source, {
    fileName,
    projectDir: config.rootDir,
    format: 'commonjs',
  });
  return { code };
}

export default { process };
