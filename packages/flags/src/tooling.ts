/**
 * Functions for framework packages and build tools, e.g. `@flags-sdk/next`
 * and `@flags-sdk/sveltekit`. Applications do not use them. They run in
 * Node.js, at build time or in the dev server.
 *
 * They are a public contract: a framework which provides the binding of the
 * Flags SDK itself uses them in the same way.
 */

export {
  type CompiledFlagsFile,
  type CompileFlagsFileOptions,
  compileFlagsFile,
  declarationFileOf,
  FlagsFileError,
  findSourceModule,
  formatDiagnostic,
  removeFlagsFileDeclaration,
  writeFlagsFileDeclaration,
  writeFlagsFilesDeclarations,
} from './flags-file/compile';
export {
  DiagnosticCode,
  type FlagsFileDiagnostic,
  type FlagsFileDocument,
  type FlagsFileFlag,
  parseFlagsFile,
} from './flags-file/document';
export {
  generateFlagsFileTypes,
  type ResolveResult,
  resolveFlagsFileTypeConflicts,
  type TypegenOptions,
  type TypegenResult,
} from './flags-file/typegen';
export { MANIFEST_FILE, writeManifestFromBuild } from './lib/build-manifest';
export {
  createFlagsModulesIndex,
  describeConflicts,
  type FlagsModuleConflict,
  FlagsModuleConflictError,
  type FlagsModulesIndex,
  findFlagsFileDeclarations,
  findFlagsModules,
  isFlagsModuleName,
  watchFlagsModules,
} from './lib/find-flags-modules';
export { isSourceModuleId, sourceNameOf } from './lib/source-modules';
