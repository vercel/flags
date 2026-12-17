import type { RequestEvent } from '@sveltejs/kit';
import {
  type ApiData,
  type FlagDefinitionsType,
  safeJsonStringify,
  verifyAccess,
  version,
} from '../core';
import {
  decryptFlagDefinitions as _decryptFlagDefinitions,
  decryptFlagValues as _decryptFlagValues,
  decryptOverrides as _decryptOverrides,
  encryptFlagDefinitions as _encryptFlagDefinitions,
  encryptFlagValues as _encryptFlagValues,
  encryptOverrides as _encryptOverrides,
  type ExpirationTime,
} from '../lib/crypto';
import {
  isFlagOverridesFromPlatform,
  verifyFlagOverridesFromPlatform,
} from '../lib/flag-overrides-platform';
import { warnFlagValuesLeftOut } from '../lib/flag-values-platform';
import { normalizeOptions } from '../lib/normalize-options';
import type { Flag } from '../runtime/types';
import type { FlagOverridesType, FlagValuesType } from '../types';
import { type FlagsRequestContext, flagStorage } from './binding';
import { getSecret, loadEnv, tryGetSecret } from './env';

export { svelteKitBinding as binding } from './binding';

type PromisesMap<T> = {
  [K in keyof T]: Promise<T[K]>;
};

async function resolveObjectPromises<T>(obj: PromisesMap<T>): Promise<T> {
  // Convert the object into an array of [key, promise] pairs
  const entries = Object.entries(obj) as [keyof T, Promise<any>][];

  // Use Promise.all to wait for all the promises to resolve
  const resolvedEntries = await Promise.all(
    entries.map(async ([key, promise]) => {
      const value = await promise;
      return [key, value] as [keyof T, T[keyof T]];
    }),
  );

  // Convert the array of resolved [key, value] pairs back into an object
  return Object.fromEntries(resolvedEntries) as T;
}

function getProviderData(flags: Record<string, Flag<any>>): ApiData {
  const definitions = Object.values(flags).reduce<FlagDefinitionsType>(
    (acc, d) => {
      acc[d.key] = {
        options: normalizeOptions(d.options),
        origin: d.origin,
        description: d.description,
      };
      return acc;
    },
    {},
  );

  return { definitions, hints: [] };
}

function createContext(
  request: Request,
  secret: string | undefined,
  params?: Record<string, string>,
): FlagsRequestContext {
  return {
    request,
    secret,
    params: params ?? {},
    usedFlags: Object.create(null),
  };
}

type MaybePromise<T> = T | Promise<T>;

/**
 * The options of `resolve` that `createHandle` uses.
 */
interface ResolveOptions {
  transformPageChunk?: (input: {
    html: string;
    done: boolean;
  }) => MaybePromise<string | undefined>;
}

/**
 * The type of the SvelteKit `handle` hook.
 *
 * SvelteKit 2 exports `Handle` from `@sveltejs/kit`. SvelteKit 3 exports it
 * from `@sveltejs/kit/hooks`. This type is compatible with the two versions,
 * thus the types of `flags` do not depend on the location of `Handle`.
 */
type Handle = (input: {
  event: RequestEvent;
  resolve: (
    event: RequestEvent,
    opts?: ResolveOptions,
  ) => MaybePromise<Response>;
}) => MaybePromise<Response>;

/**
 * Establishes context for flags, so they have access to the
 * request and cookie.
 *
 * Also registers evaluated flags, except for flags used only after `resolve` calls in other handlers.
 *
 * @example Usage example in src/hooks.server.ts
 *
 * ```ts
 * import { createHandle } from 'flags';
 * import * as flags from '$lib/flags';
 *
 * export const handle = createHandle({ flags });
 * ```
 *
 * @example Usage example in src/hooks.server.ts with other handlers
 *
 * Note that when composing `createHandle` with `sequence` then `createHandle` should come first. Only handlers after it will be able to access feature flags.
 */
export function createHandle({
  secret,
  flags,
}: {
  secret?: string;
  flags?: Record<string, Flag<any>>;
}): Handle {
  return async function handle({ event, resolve }) {
    // Also loads the environment of SvelteKit when there is a secret
    secret = await getSecret(secret);

    if (
      flags &&
      // avoid creating the URL object for every request by checking with includes() first
      event.request.url.includes('/.well-known/') &&
      new URL(event.request.url).pathname === '/.well-known/vercel/flags'
    ) {
      return handleWellKnownFlagsRoute(event, secret, flags);
    }

    const flagContext = createContext(
      event.request,
      secret,
      event.params as Record<string, string>,
    );
    return flagStorage.run(flagContext, () =>
      resolve(event, {
        transformPageChunk: async ({ html }) => {
          const store = flagStorage.getStore();
          if (!store || Object.keys(store.usedFlags).length === 0) return html;

          // This is for reporting which flags were used when this page was generated,
          // so the value shows up in Vercel Toolbar, without the client ever being
          // aware of this feature flag.
          const flagValues = await resolveObjectPromises(store.usedFlags);
          let encryptedFlagValues: string;
          try {
            encryptedFlagValues = await _encryptFlagValues(flagValues, secret);
          } catch (cause) {
            if (secret) {
              throw cause;
            }
            // Without a secret, the project can be missing. The values are
            // only for the Vercel Toolbar, so the page renders without them.
            warnFlagValuesLeftOut(cause);
            return html;
          }
          // Empty when the public key of Vercel did not load
          if (!encryptedFlagValues) return html;

          return html.replace(
            '</body>',
            `<script type="application/json" data-flag-values>${safeJsonStringify(encryptedFlagValues)}</script></body>`,
          );
        },
      }),
    );
  };
}

async function handleWellKnownFlagsRoute(
  event: RequestEvent<Record<string, string>, string | null>,
  secret: string | undefined,
  flags: Record<string, Flag<any>>,
) {
  const access = await verifyAccess(
    event.request.headers.get('Authorization'),
    secret,
  );
  if (!access) return new Response(null, { status: 401 });
  const providerData = getProviderData(flags);
  return Response.json(providerData, {
    headers: {
      'x-flags-sdk-version': version,
      'cache-control': 'no-store',
    },
  });
}

export async function encryptFlagValues(
  value: FlagValuesType,
  secret?: string,
  expirationTime?: ExpirationTime,
) {
  return _encryptFlagValues(value, await getSecret(secret), expirationTime);
}

export async function decryptFlagValues(
  encryptedData: string,
  secret?: string,
) {
  return _decryptFlagValues(encryptedData, await tryGetSecret(secret));
}

export async function encryptOverrides(
  overrides: FlagOverridesType,
  secret?: string,
  expirationTime?: ExpirationTime,
) {
  return _encryptOverrides(
    overrides,
    await tryGetSecret(secret),
    expirationTime,
  );
}

export async function decryptOverrides(encryptedData: string, secret?: string) {
  // The check of the token needs the environment of SvelteKit
  await loadEnv();
  if (isFlagOverridesFromPlatform(encryptedData)) {
    return verifyFlagOverridesFromPlatform(encryptedData);
  }
  return _decryptOverrides(encryptedData, await tryGetSecret(secret));
}

export async function encryptFlagDefinitions(
  value: FlagDefinitionsType,
  secret?: string,
  expirationTime?: ExpirationTime,
) {
  return _encryptFlagDefinitions(
    value,
    await tryGetSecret(secret),
    expirationTime,
  );
}

export async function decryptFlagDefinitions(
  encryptedData: string,
  secret?: string,
) {
  return _decryptFlagDefinitions(encryptedData, await tryGetSecret(secret));
}
