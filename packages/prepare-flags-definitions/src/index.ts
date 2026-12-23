import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { version as PACKAGE_VERSION } from '../package.json';
import { isSnapshotTag, verifySnapshotCandidate } from './snapshot-tag';

const FLAGS_HOST = 'https://flags.vercel.com';
const API_HOST = 'https://api.vercel.com';
const CONNECTED_SOURCES_PATH = '/v1/feature-flags/connections/sources';
const FLAGS_DEFINITIONS_VERSION = '1.0.1';

/** Number of retry attempts for transient datafile fetch failures. */
const FETCH_MAX_RETRIES = 3;
/** Base delay in milliseconds used for exponential backoff between retries. */
const FETCH_RETRY_BASE_DELAY_MS = 200;
/** Upper bound for the best-effort connections lookup. */
const CONNECTED_SOURCES_TIMEOUT_MS = 5_000;

/** Header carrying the opaque tag the server issued for a datafile response. */
const SNAPSHOT_TAG_HEADER = 'x-vercel-flags-snapshot-tag';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildUserAgent(userAgentSuffix: string | undefined): string {
  return [
    `@vercel/prepare-flags-definitions/${PACKAGE_VERSION}`,
    userAgentSuffix,
  ]
    .filter(Boolean)
    .join(' ');
}

type BundledDefinitions = Record<string, unknown>;

export interface Output {
  debug(message: string): void;
  time<T>(label: string, promise: Promise<T>): Promise<T>;
}

export type PrepareFlagsDefinitionsResult =
  | { created: false; reason: 'no-flags-entries' }
  | { created: true; entryCount: number };

/**
 * Obfuscates SDK key for logging (shows first 18 chars)
 */
function obfuscate(sdkKey: string, prefixLength = 18): string {
  if (prefixLength >= sdkKey.length) return sdkKey;
  return (
    sdkKey.slice(0, prefixLength) + '*'.repeat(sdkKey.length - prefixLength)
  );
}

/**
 * Computes a SHA-256 hex digest of the given SDK key.
 */
export function hashSdkKey(sdkKey: string): string {
  return createHash('sha256').update(sdkKey).digest('hex');
}

export function getProjectIdFromOidcToken(oidcToken: string) {
  const tokenParts = oidcToken.split('.');
  if (tokenParts.length !== 3 || !tokenParts[1]) {
    return;
  }

  const payload = JSON.parse(
    Buffer.from(tokenParts[1], 'base64url').toString('utf8'),
  ) as { project_id?: unknown };

  if (typeof payload.project_id !== 'string' || !payload.project_id) {
    return;
  }

  return payload.project_id;
}

type DefinitionsEntry = {
  key: string;
  definitions: BundledDefinitions;
};

type MapEntry = {
  key: string;
  value: string;
};

/**
 * Creates js constants pointing to memoized deduplicated flag definitions.
 * Output format:
 * ```js
 * const _d0 = memo(() => JSON.parse('...'));
 * const _d1 = memo(() => JSON.parse('...'));
 * ````
 */
function generateDefinitionConstants(
  lines: string[],
  entries: DefinitionsEntry[],
): MapEntry[] {
  const stringToConst = new Map<string, string>();

  return entries.map((entry) => {
    const stringified = JSON.stringify(entry.definitions);
    let definitionConst = stringToConst.get(stringified);

    if (!definitionConst) {
      definitionConst = `_d${stringToConst.size}`;
      stringToConst.set(stringified, definitionConst);
      lines.push(
        `const ${definitionConst} = memo(() => JSON.parse(${JSON.stringify(stringified)}));`,
      );
    }

    return { key: entry.key, value: definitionConst };
  });
}

/**
 * Creates a js map and getter function for exposing key value pairs.
 * Output format:
 * ```js
 * const map = { "<sha256_hash_or_project_id>": _d0 };
 * export function get(key) { return map[key]?.() ?? null; }
 * ````
 */
function generateMap(lines: string[], entries: MapEntry[]): void {
  lines.push('');
  lines.push('const map = {');
  for (const entry of entries) {
    lines.push(`  ${JSON.stringify(entry.key)}: ${entry.value},`);
  }
  lines.push('};');
  lines.push('');
  lines.push('export function get(key) {');
  lines.push('  return map[key]?.() ?? null;');
  lines.push('}');
}

/**
 * Determines whether an HTTP status is worth retrying. Transient server-side
 * failures (5xx) and rate limiting (429) are retryable; other 4xx responses
 * indicate a client error that won't be fixed by retrying.
 */
function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

async function fetchDatafile(
  token: string,
  env: Record<string, string | undefined>,
  fetchFn: typeof globalThis.fetch,
  userAgentSuffix?: string,
  output?: Output,
  sourceProjectId?: string,
): Promise<BundledDefinitions | undefined> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    'user-agent': buildUserAgent(userAgentSuffix),
  };

  if (sourceProjectId) {
    headers['x-vercel-flags-project-id'] = sourceProjectId;
  }
  const label = sourceProjectId
    ? `project ${sourceProjectId}`
    : obfuscate(token);

  // Add Vercel metadata headers if available
  if (env.VERCEL_PROJECT_ID) {
    headers['x-vercel-project-id'] = env.VERCEL_PROJECT_ID;
  }
  if (env.VERCEL_ENV) {
    headers['x-vercel-env'] = env.VERCEL_ENV;
  }
  if (env.VERCEL_DEPLOYMENT_ID) {
    headers['x-vercel-deployment-id'] = env.VERCEL_DEPLOYMENT_ID;
  }
  if (env.VERCEL_REGION) {
    headers['x-vercel-region'] = env.VERCEL_REGION;
  }

  let lastError: unknown;

  for (let attempt = 0; attempt <= FETCH_MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      // Exponential backoff: 200ms, 400ms, 800ms, ...
      const delay = FETCH_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1);
      output?.debug(
        `vercel-flags: retrying datafile fetch for ${label} (attempt ${attempt}/${FETCH_MAX_RETRIES}) after ${delay}ms`,
      );
      await wait(delay);
    }

    let res: Response;
    try {
      res = await fetchFn(`${FLAGS_HOST}/v1/datafile`, { headers });
    } catch (error) {
      // Network-level failure (DNS, connection reset, etc.) — retryable.
      lastError = error;
      continue;
    }

    if (res.ok) {
      // No fetch time is embedded, so the output only changes when the
      // datafile does and builds stay deterministic.
      // The tag comes from the response header only. A v2 tag has to match
      // the content of the response: a corrupt snapshot is never bundled and
      // its tag is never stripped to bundle the data anyway. A tag in the body
      // and a header of another version (legacy) are dropped, without hashing.
      const { fetchedAt: _fetchedAt, ...received } =
        (await res.json()) as BundledDefinitions;
      const { snapshotTag: _bodyTag, ...definitions } = received;
      const snapshotTag = res.headers?.get(SNAPSHOT_TAG_HEADER);
      if (typeof snapshotTag === 'string' && snapshotTag.startsWith('v2:')) {
        if (
          !isSnapshotTag(snapshotTag) ||
          !verifySnapshotCandidate(definitions, snapshotTag)
        ) {
          lastError = new Error(
            `Rejected corrupt flag definitions for ${label}: snapshot tag does not match the content`,
          );
          continue;
        }
        return { ...definitions, snapshotTag };
      }
      return definitions;
    }

    if (res.status === 404) {
      return undefined;
    }

    const error = new Error(
      `Failed to fetch flag definitions for ${label}: ${res.status} ${res.statusText}`,
    );

    if (!isRetryableStatus(res.status)) {
      throw error;
    }

    lastError = error;
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(
        `Failed to fetch flag definitions for ${label} after ${FETCH_MAX_RETRIES} retries`,
      );
}

/**
 * Generates a JS module with deduplicated, lazily-parsed definitions.
 *
 * The map keys of SDK key entries are SHA-256 hashes of the SDK keys so that
 * raw keys are not embedded in the output. OIDC entries have two keys,
 * `<project_id>:<environment>` (a project has one datafile per environment)
 * and the bare `<project_id>` for older SDK versions.
 *
 * Output format:
 * ```js
 * const memo = (fn) => { let cached; return () => (cached ??= fn()); };
 * const _d0 = memo(() => JSON.parse('...'));
 * const _d1 = memo(() => JSON.parse('...'));
 * const map = { "<sha256_hash>": _d0, "project_id": _d1, "project_id:production": _d1 };
 * export function get(key) { return map[key]?.() ?? null; }
 * ```
 */
export function generateDefinitionsModule(
  entries: DefinitionsEntry[],
  output: Output | undefined,
): string {
  output?.debug(
    `vercel-flags: writing flag definitions for "${entries.map(({ key }) => obfuscate(key)).join(', ')}"`,
  );

  // generate shared js
  const lines: string[] = [
    'const memo = (fn) => { let cached; return () => (cached ??= fn()); };',
    '',
  ];

  // generate js const and capture the const names
  const generatedDefinitions = generateDefinitionConstants(lines, entries);

  // generate a map wiring keys to const names
  generateMap(lines, generatedDefinitions);

  lines.push(
    '',
    `export const version = ${JSON.stringify(FLAGS_DEFINITIONS_VERSION)};`,
  );

  return lines.join('\n');
}

type FlagEntry =
  | { type: 'oidcToken' | 'sdkKey'; key: string }
  | { type: 'sourceProject'; key: string; projectId: string };

/**
 * Regex to match valid Vercel Flags SDK keys.
 * SDK keys must follow the format: vf_server_* or vf_client_*
 * This avoids false positives with third-party identifiers that happen
 * to start with 'vf_' (e.g., Stripe identity flow IDs like 'vf_1PyH...').
 */
const SDK_KEY_REGEX = /^vf_(?:server|client)_/;

/** Same shape the flags service accepts: `prj_…` or legacy `Qm…` ids. */
const PROJECT_ID_REGEX = /^[A-Za-z0-9_]{1,64}$/;
/** Project IDs and SDK key hashes; anything else is unsafe as a file name. */
const SNAPSHOT_KEY_REGEX = /^[A-Za-z0-9_]{1,64}$/;

/**
 * Asks the API which projects granted this deployment's project access to
 * their flags. Best effort: a connection that is not embedded still works at
 * runtime, so any failure only costs the offline fallback.
 */
async function fetchConnectedSourceProjectIds(
  oidcToken: string,
  fetchFn: typeof globalThis.fetch,
  userAgentSuffix: string | undefined,
  output: Output | undefined,
): Promise<string[]> {
  try {
    const res = await fetchFn(`${API_HOST}${CONNECTED_SOURCES_PATH}`, {
      headers: {
        authorization: `Bearer ${oidcToken}`,
        'user-agent': buildUserAgent(userAgentSuffix),
      },
      signal: AbortSignal.timeout(CONNECTED_SOURCES_TIMEOUT_MS),
    });
    if (!res.ok) {
      output?.debug(
        `vercel-flags: could not list connected projects (${res.status})`,
      );
      return [];
    }
    const body = (await res.json()) as { data?: unknown };
    const rows: { sourceProjectId?: unknown }[] = Array.isArray(body.data)
      ? body.data
      : [];
    return rows
      .map((c) => c.sourceProjectId)
      .filter(
        (id): id is string =>
          typeof id === 'string' && PROJECT_ID_REGEX.test(id),
      );
  } catch (error) {
    output?.debug(
      `vercel-flags: could not list connected projects (${error instanceof Error ? error.message : String(error)})`,
    );
    return [];
  }
}

/**
 * A connected project's definitions are an optimization for the consumer, so
 * a failed fetch (for example a grant that is not in place yet) must not fail
 * the build. The consumer falls back to fetching that project at runtime.
 */
async function fetchSourceProjectDatafile(
  entry: { key: string; projectId: string },
  env: Record<string, string | undefined>,
  fetchFn: typeof globalThis.fetch,
  userAgentSuffix: string | undefined,
  output: Output | undefined,
): Promise<BundledDefinitions | undefined> {
  try {
    return await fetchDatafile(
      entry.key,
      env,
      fetchFn,
      userAgentSuffix,
      output,
      entry.projectId,
    );
  } catch (error) {
    output?.debug(
      `vercel-flags: skipping connected project ${entry.projectId} (${error instanceof Error ? error.message : String(error)})`,
    );
    return undefined;
  }
}

/**
 * Keys a project's datafile by `<projectId>:<environment>`, using the
 * `environment` of the datafile (production, preview or development), so the
 * SDK never reads a bundle built for another environment. The bare project ID
 * is kept as a second key for SDK versions that look up by project ID alone,
 * and as the snapshot file name (":" is not allowed there).
 */
function projectEntries(
  projectId: string,
  definitions: BundledDefinitions,
  output: Output | undefined,
): DefinitionsEntry[] {
  const entries: DefinitionsEntry[] = [{ key: projectId, definitions }];
  const environment = definitions.environment;
  if (typeof environment === 'string' && environment) {
    entries.push({ key: `${projectId}:${environment}`, definitions });
  } else {
    output?.debug(
      `vercel-flags: the datafile of project ${projectId} has no environment, writing the project key only`,
    );
  }
  return entries;
}

/**
 * Collect all possible flag entries the need embedding from the environment
 * and from the project's connections.
 */
async function collectFlagEntries(
  env: Record<string, string | undefined>,
  fetchFn: typeof globalThis.fetch,
  userAgentSuffix: string | undefined,
  output: Output | undefined,
): Promise<FlagEntry[]> {
  const entries: FlagEntry[] = [];

  // Collect unique SDK keys from environment variables
  // Supports both direct SDK keys (vf_server_*/vf_client_*) and flags: format
  const sdkKeys = new Set<string>();
  for (const value of Object.values(env)) {
    if (typeof value !== 'string') continue;
    if (SDK_KEY_REGEX.test(value)) {
      sdkKeys.add(value);
    } else if (value.startsWith('flags:')) {
      const params = new URLSearchParams(value.slice('flags:'.length));
      const sdkKey = params.get('sdkKey');
      if (sdkKey && SDK_KEY_REGEX.test(sdkKey)) {
        sdkKeys.add(sdkKey);
      }
    }
  }

  if (sdkKeys.size > 0) {
    output?.debug(`vercel-flags: found ${sdkKeys.size} SDK keys`);

    for (const key of Array.from(sdkKeys)) {
      entries.push({ type: 'sdkKey', key });
    }
  }

  const oidcToken = env.VERCEL_OIDC_TOKEN;
  if (oidcToken && oidcToken?.length > 0) {
    output?.debug(`vercel-flags: found OIDC token`);

    entries.push({ type: 'oidcToken', key: oidcToken });

    const ownProjectId = getProjectIdFromOidcToken(oidcToken);
    const sourceProjectIds = new Set(
      await fetchConnectedSourceProjectIds(
        oidcToken,
        fetchFn,
        userAgentSuffix,
        output,
      ),
    );
    if (ownProjectId) sourceProjectIds.delete(ownProjectId);
    for (const projectId of Array.from(sourceProjectIds)) {
      entries.push({ type: 'sourceProject', key: oidcToken, projectId });
    }
    if (sourceProjectIds.size > 0) {
      output?.debug(
        `vercel-flags: found ${sourceProjectIds.size} connected projects`,
      );
    }
  }

  return entries;
}

/**
 * Prepares flag definitions by reading SDK keys from environment variables,
 * fetching definitions from flags.vercel.com, and writing them into a
 * synthetic `@vercel/flags-definitions` package inside `node_modules/`.
 */
export async function prepareFlagsDefinitions(options: {
  cwd: string;
  env: Record<string, string | undefined>;
  /**
   * Appended to the user-agent header to identify the caller.
   * Example: `"vercel-cli/35.0.0"`
   */
  userAgentSuffix?: string;
  fetch?: typeof globalThis.fetch;
  output?: Output;
  /**
   * When set, each datafile is also written to `<snapshotsDir>/<key>.json`,
   * named by project ID or SDK key hash, so build
   * tools can embed it into the deployment's functions.
   *
   * The datafiles are authenticated. Use a directory owned by the build that
   * other users cannot read or modify, including its parent directories, such
   * as `.vercel/output/snapshots/vercel-flags` inside the project.
   */
  snapshotsDir?: string;
}): Promise<PrepareFlagsDefinitionsResult> {
  const {
    cwd,
    env,
    userAgentSuffix,
    fetch: fetchFn = globalThis.fetch,
    output,
    snapshotsDir,
  } = options;

  output?.debug('vercel-flags: checking env vars for SDK Keys and OIDC Token');

  const entries = await collectFlagEntries(
    env,
    fetchFn,
    userAgentSuffix,
    output,
  );
  if (entries.length === 0) {
    return { created: false, reason: 'no-flags-entries' };
  }

  // fetch all datafiles for sdk keys and oidc tokens
  const resolvedEntries = await Promise.all(
    entries.map(async (entry) => {
      if (entry.type === 'sourceProject') {
        const definitions = await fetchSourceProjectDatafile(
          entry,
          env,
          fetchFn,
          userAgentSuffix,
          output,
        );
        return definitions
          ? projectEntries(entry.projectId, definitions, output)
          : undefined;
      }

      const definitions = await fetchDatafile(
        entry.key,
        env,
        fetchFn,
        userAgentSuffix,
        output,
      );
      if (!definitions) {
        return;
      }

      if (entry.type === 'oidcToken') {
        const projectId = getProjectIdFromOidcToken(entry.key);

        if (projectId) {
          return projectEntries(projectId, definitions, output);
        }
      }

      if (entry.type === 'sdkKey') {
        return {
          key: hashSdkKey(entry.key),
          definitions,
        };
      }
    }),
  );

  const validEntries = resolvedEntries.flat().filter((entry) => !!entry);

  const definitionsJs = generateDefinitionsModule(validEntries, output);

  // Write to node_modules/@vercel/flags-definitions/
  const storageDir = join(cwd, 'node_modules', '@vercel', 'flags-definitions');
  const indexPath = join(storageDir, 'index.js');
  const dtsPath = join(storageDir, 'index.d.ts');
  const packageJsonPath = join(storageDir, 'package.json');

  const dts = [
    'export function get(key: string): Record<string, unknown> | null;',
    'export const version: string;',
    '',
  ].join('\n');

  const packageJson = {
    name: '@vercel/flags-definitions',
    version: FLAGS_DEFINITIONS_VERSION,
    type: 'module',
    main: './index.js',
    types: './index.d.ts',
    exports: {
      '.': {
        types: './index.d.ts',
        import: './index.js',
      },
    },
  };

  await mkdir(storageDir, { recursive: true });
  await Promise.all([
    writeFile(indexPath, definitionsJs),
    writeFile(dtsPath, dts),
    writeFile(packageJsonPath, JSON.stringify(packageJson, null, 2)),
  ]);

  output?.debug('vercel-flags: created module');
  output?.debug(`  → ${indexPath}`);
  output?.debug(`  → ${dtsPath}`);
  output?.debug(`  → ${packageJsonPath}`);

  if (snapshotsDir) {
    await writeSnapshots(snapshotsDir, validEntries, output);
  }

  return { created: true, entryCount: entries.length };
}

async function writeSnapshots(
  snapshotsDir: string,
  entries: DefinitionsEntry[],
  output: Output | undefined,
): Promise<void> {
  await mkdir(snapshotsDir, { recursive: true });
  const stats = await lstat(snapshotsDir);
  if (!stats.isDirectory()) {
    output?.debug(
      `vercel-flags: skipping snapshots, ${snapshotsDir} is not a directory`,
    );
    return;
  }

  await Promise.all(
    entries
      .filter((entry) => SNAPSHOT_KEY_REGEX.test(entry.key))
      .map(async (entry) => {
        const snapshotPath = join(snapshotsDir, `${entry.key}.json`);
        await writeFileAtomically(
          snapshotPath,
          JSON.stringify(entry.definitions),
        );
        output?.debug(`  → ${snapshotPath}`);
      }),
  );
}

/**
 * Writes to a new owner-only file and renames it into place, so an existing
 * file or symlink at `path` is replaced instead of written through, and the
 * authenticated datafile is never readable by other users.
 */
async function writeFileAtomically(
  path: string,
  content: string,
): Promise<void> {
  const tempPath = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, content, { flag: 'wx', mode: 0o600 });
    await rename(tempPath, path);
  } finally {
    await rm(tempPath, { force: true });
  }
}
