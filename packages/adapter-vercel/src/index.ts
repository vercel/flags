import {
  createClient,
  type experimental_EvaluationOptions,
  type FlagsClient,
  flagsClient,
  Reason,
} from '@vercel/flags-core';
import type {
  Adapter,
  FlagDeclaration,
  FlagDefinitionsType,
  FlagDefinitionType,
  ProviderData,
} from 'flags';

// The definition of a flag with its key. A type of its own, so that the
// types of the package fit flags v4 and v5: only v4 has `flags/next`.
type KeyedFlagDefinitionType = { key: string } & FlagDefinitionType;

export type VercelAdapterDeclaration<ValueType, EntitiesType> = Omit<
  FlagDeclaration<ValueType, EntitiesType>,
  'decide' | 'origin'
>;

export interface CreateVercelAdapterOptions {
  /**
   * Reads the flags of another project in the same team with this
   * deployment's OIDC token. The other project must have connected this
   * project first.
   */
  projectId: string;
}

function isAdapterOptions(
  value: FlagsClient | CreateVercelAdapterOptions,
): value is CreateVercelAdapterOptions {
  return 'projectId' in value;
}

function resolveFlagsClient(
  input: string | FlagsClient | CreateVercelAdapterOptions | undefined,
): FlagsClient {
  if (input === undefined || typeof input === 'string') {
    return createClient(input);
  }
  if (isAdapterOptions(input)) {
    return createClient({ projectId: input.projectId });
  }
  return input;
}

/**
 * Allows creating a custom Vercel adapter for feature flags
 */
export function createVercelAdapter(
  // an SDK key, a pre-configured FlagsClient, or `{ projectId }` to read a
  // connected project's flags with this deployment's OIDC token
  sdkKeyOrFlagsClientOrOptions?:
    | string
    | FlagsClient
    | CreateVercelAdapterOptions,
) {
  const flagsClient = resolveFlagsClient(sdkKeyOrFlagsClientOrOptions);

  const automatic = makeAdapter(flagsClient);
  const deferred = makeAdapter(flagsClient, {
    experimental_exposureLogging: false,
  });

  return function vercelAdapter<ValueType, EntitiesType>(
    options?: experimental_EvaluationOptions,
  ): Adapter<ValueType, EntitiesType> {
    return (
      options?.experimental_exposureLogging === false ? deferred : automatic
    ) as Adapter<ValueType, EntitiesType>;
  };
}

function makeAdapter(
  flagsClient: FlagsClient,
  options?: experimental_EvaluationOptions,
): Adapter<unknown, unknown> {
  const args: [] | [experimental_EvaluationOptions] = options ? [options] : [];
  // Stable identity for this adapter's underlying flagsClient. Captured in
  // the closure so every adapter object the factory below returns shares it,
  // letting `evaluate()` group flags from multiple `vercelAdapter()` calls
  // into a single `bulkDecide` invocation.
  const adapterId = Symbol('vercelAdapter');

  return {
    adapterId,
    origin: flagsClient.origin,
    config: { reportValue: false },
    experimental_reportOverride: options
      ? undefined
      : flagsClient.experimental_reportOverride,
    async decide({ key, entities }) {
      const evaluationResult = await flagsClient.evaluate<unknown, unknown>(
        key,
        undefined,
        entities,
        ...args,
      );

      if (evaluationResult.value === undefined) {
        // if there was no defaultValue we need to throw
        throw new Error(
          evaluationResult.reason === Reason.ERROR &&
            evaluationResult.errorMessage
            ? `flags: Could not evaluate flag "${key}". ${evaluationResult.errorMessage}`
            : `flags: Could not evaluate flag "${key}"`,
        );
      }

      // runs when the flag evaluates successfully or
      // when there was an error but the defaultValue was set
      return evaluationResult.value;
    },
    async bulkDecide({ flags, entities }) {
      // `flags` is typed `{ key: string; defaultValue?: unknown }[]` on
      // `Adapter.bulkDecide` (to keep `ValueType` covariant). The client
      // here narrows it back to `ValueType`; `defaultValue` is shuttled
      // through opaquely so the cast is safe.
      const results = await flagsClient.bulkEvaluate<unknown, unknown>(
        flags as { key: string; defaultValue?: unknown }[],
        entities,
        ...args,
      );
      const out: Record<string, unknown> = {};
      for (const key in results) {
        const r = results[key]!;
        // Omit undefined so the SDK applies the per-flag `defaultValue`
        // fallback (matches single-decide semantics).
        if (r.value !== undefined) out[key] = r.value;
      }
      return out;
    },
  };
}

let defaultVercelAdapter: ReturnType<typeof createVercelAdapter> | undefined;

/**
 * Internal function for testing purposes
 */
export function resetDefaultVercelAdapter() {
  defaultVercelAdapter = undefined;
}

/**
 * A default Vercel adapter for feature flags
 *
 */
// This is initialized lazily to avoid warning when it is not actually used and env vars are missing.
export function vercelAdapter<ValueType, EntitiesType>(
  options?: experimental_EvaluationOptions,
): Adapter<ValueType, EntitiesType> {
  if (!defaultVercelAdapter) {
    defaultVercelAdapter = createVercelAdapter(flagsClient);
  }

  return defaultVercelAdapter<ValueType, EntitiesType>(options);
}

const flagsClients = new Map<string | undefined, FlagsClient>();

/**
 * Ensures we only ever create a single client per SDK Key
 * When undefined is passed, due to OIDC being used, then we return a single client too.
 **/
function getOrCreateClient(sdkKey?: string): FlagsClient {
  let client = flagsClients.get(sdkKey);
  if (!client) {
    client = createClient(sdkKey);
    flagsClients.set(sdkKey, client);
  }
  return client;
}

function isVercelOrigin(
  origin: unknown,
): origin is { provider: 'vercel'; sdkKey?: string; projectId?: string } {
  return (
    typeof origin === 'object' &&
    origin !== null &&
    'provider' in origin &&
    (origin as Record<string, unknown>).provider === 'vercel'
  );
}

/**
 * The `project_id` claim of the `VERCEL_OIDC_TOKEN` of `vercel env pull`.
 * The token is not verified: the ID only labels the origin of the flags.
 */
function projectIdFromOidcToken(): string | undefined {
  const payload = process.env.VERCEL_OIDC_TOKEN?.split('.')[1];
  if (!payload) return undefined;
  try {
    const { project_id } = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as { project_id?: unknown };
    return typeof project_id === 'string' && project_id
      ? project_id
      : undefined;
  } catch {
    return undefined;
  }
}

export async function getProviderData(
  flags: Record<
    string,
    // accept an unknown array
    KeyedFlagDefinitionType | readonly unknown[]
  >,
): Promise<ProviderData> {
  const flagDefs = Object.values(flags)
    // filter out precomputed arrays
    .filter((i): i is KeyedFlagDefinitionType => !Array.isArray(i));

  // Collect unique sdkKeys and resolve their projectIds. Origins that already
  // name a project need no lookup.
  const sdkKeys = new Set<string | undefined>();
  for (const d of flagDefs) {
    if (isVercelOrigin(d.origin) && !d.origin.projectId) {
      sdkKeys.add(d.origin.sdkKey);
    }
  }

  const projectIdBySdkKey = new Map<string | undefined, string>();
  await Promise.all(
    Array.from(sdkKeys).map(async (sdkKey) => {
      const client = getOrCreateClient(sdkKey);
      try {
        const fallback = await client.getFallbackDatafile();
        projectIdBySdkKey.set(sdkKey, fallback.projectId);
      } catch {
        try {
          const datafile = await client.getDatafile();
          projectIdBySdkKey.set(sdkKey, datafile.projectId);
        } catch (error) {
          // Fallback: a project has no datafile until Vercel Flags is
          // activated, which happens when its first flag is created. Without
          // this, the discovery endpoint fails before that in local
          // development, so Flags Explorer shows an error. On Vercel, the
          // origin already names the project (from VERCEL_PROJECT_ID), so
          // this lookup does not run there. Locally, `vercel env pull` only
          // writes VERCEL_OIDC_TOKEN, so the project comes from its claims.
          // A client without an SDK key uses OIDC for the host project, so
          // that is the project of its flags.
          const projectId =
            sdkKey === undefined ? projectIdFromOidcToken() : undefined;
          if (!projectId) throw error;
          projectIdBySdkKey.set(sdkKey, projectId);
        }
      }
    }),
  );

  const definitions = flagDefs.reduce<FlagDefinitionsType>((acc, d) => {
    if (!isVercelOrigin(d.origin)) return acc;

    const projectId =
      d.origin.projectId ?? projectIdBySdkKey.get(d.origin.sdkKey)!;
    acc[d.key] = {
      options: d.options,
      origin: {
        provider: 'vercel',
        projectId,
      },
      description: d.description,
      defaultValue: d.defaultValue,
      declaredInCode: true,
    } satisfies FlagDefinitionType;

    return acc;
  }, {});

  return { definitions, hints: [] };
}
