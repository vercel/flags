// Bundled definitions are a fallback so the app can always use a build-time
// version of the definitions, even if the flags network is degraded or
// unavailable. The Vercel runtime provides the datafiles embedded in the
// function through `getBundledDefinitions` on the flags context. During a
// build, Vercel CLI provides the same datafiles in the directory named by
// `VERCEL_SNAPSHOTS_DIR`. Otherwise the @vercel/flags-definitions module that
// Vercel CLI creates in node_modules/ at build time is used.
//

import type { Auth, BundledDefinitionsLookup } from '../controller/auth';
import type { BundledDefinitions, BundledDefinitionsResult } from '../types';

type GetBundledDefinitions = (key: string) => BundledDefinitions | null;

const FLAGS_CONTEXT_SYMBOL = Symbol.for('@vercel/flags-context');
const SNAPSHOT_KEY_REGEX = /^(prj_[A-Za-z0-9]+|[a-f0-9]{64})$/;

type NodeFs = { readFileSync(path: string, encoding: 'utf8'): string };

/** In-memory cache of SDK key to its hashed value, so we don't re-hash repeatedly. */
const sdkKeyHashCache = new Map<string, Promise<string>>();

/** Computes a SHA-256 hex digest of the given SDK key. */
async function computeHash(sdkKey: string): Promise<string> {
  const hashBuffer = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(sdkKey),
  );
  const hashArray = new Uint8Array(hashBuffer);
  return Array.from(hashArray)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Returns a cached promise for the SHA-256 hash of the given SDK key. */
function hashSdkKey(sdkKey: string): Promise<string> {
  const cached = sdkKeyHashCache.get(sdkKey);
  if (cached) return cached;

  const promise = computeHash(sdkKey);
  sdkKeyHashCache.set(sdkKey, promise);
  return promise;
}

/** Returns the lookup for embedded datafiles provided by the runtime, if any. */
function getRuntimeBundledDefinitions(): GetBundledDefinitions | undefined {
  try {
    const context = (
      globalThis as typeof globalThis & {
        [key: symbol]: { getBundledDefinitions?: unknown } | undefined;
      }
    )[FLAGS_CONTEXT_SYMBOL];

    return typeof context?.getBundledDefinitions === 'function'
      ? (context.getBundledDefinitions as GetBundledDefinitions)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Returns `node:fs` without importing it, so bundles for other runtimes are unaffected. */
function getNodeFs(): NodeFs | undefined {
  try {
    const getBuiltinModule = (
      process as { getBuiltinModule?: (id: string) => unknown }
    ).getBuiltinModule;
    return typeof getBuiltinModule === 'function'
      ? (getBuiltinModule('node:fs') as NodeFs)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Returns a lookup for the datafile snapshots Vercel CLI prepares for the build, if any. */
function getBuildSnapshotDefinitions(): GetBundledDefinitions | undefined {
  const dir =
    typeof process !== 'undefined'
      ? process.env?.VERCEL_SNAPSHOTS_DIR
      : undefined;
  if (!dir) return undefined;

  const fs = getNodeFs();
  if (!fs) return undefined;

  return (key) => {
    if (!SNAPSHOT_KEY_REGEX.test(key)) return null;
    try {
      const parsed: unknown = JSON.parse(
        fs.readFileSync(`${dir}/vercel-flags/${key}.json`, 'utf8'),
      );
      return typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed)
        ? (parsed as BundledDefinitions)
        : null;
    } catch {
      return null;
    }
  };
}

/**
 * Reads the local definitions that get bundled at build time.
 */
export async function readBundledDefinitions(
  auth: Auth,
): Promise<BundledDefinitionsResult> {
  let lookupPromise: Promise<BundledDefinitionsLookup> | undefined;
  const resolveLookup = () =>
    (lookupPromise ??= auth.resolveBundledDefinitionsLookup());

  for (const localGet of [
    getRuntimeBundledDefinitions(),
    getBuildSnapshotDefinitions(),
  ]) {
    if (!localGet) continue;
    const result = await findBundledDefinitions(localGet, resolveLookup);
    if (result.state !== 'missing-entry') return result;
  }

  let get: GetBundledDefinitions;
  try {
    const module = await import(
      /* turbopackOptional: true */
      '@vercel/flags-definitions'
    );
    get = module.get as GetBundledDefinitions;
  } catch (error) {
    // If the module doesn't exist, the prepare script didn't run
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'MODULE_NOT_FOUND'
    ) {
      return { definitions: null, state: 'missing-file' };
    }

    return { definitions: null, state: 'unexpected-error', error };
  }

  if (typeof get !== 'function') {
    return { definitions: null, state: 'missing-file' };
  }

  return findBundledDefinitions(get, resolveLookup);
}

async function findBundledDefinitions(
  get: GetBundledDefinitions,
  resolveLookup: () => Promise<BundledDefinitionsLookup>,
): Promise<BundledDefinitionsResult> {
  let lookup: BundledDefinitionsLookup;
  try {
    lookup = await resolveLookup();
  } catch (error) {
    return { definitions: null, state: 'unexpected-error', error };
  }

  if (lookup.type === 'project-id') {
    const entry = get(lookup.projectId);
    return entry
      ? { definitions: entry, state: 'ok' }
      : { definitions: null, state: 'missing-entry' };
  }

  // Try plain sdk key first for bundles created by older CLI versions.
  const entry = get(lookup.sdkKey);
  if (entry) return { definitions: entry, state: 'ok' };

  // try hashed key but catch any errors
  try {
    const hashedKey = await hashSdkKey(lookup.sdkKey);
    // try original key (older cli versions) and hashed key (newer cli versions)
    const hashedEntry = get(hashedKey);
    if (hashedEntry) return { definitions: hashedEntry, state: 'ok' };
  } catch (error) {
    return { definitions: null, state: 'unexpected-error', error };
  }

  return { definitions: null, state: 'missing-entry' };
}
