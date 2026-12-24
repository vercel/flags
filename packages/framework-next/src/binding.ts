/**
 * The framework binding of the Flags SDK for Next.js. `withFlags` of
 * `@flags-sdk/next/plugin` points the alias `flags/framework` to this
 * module. The application does not import it.
 *
 * It must not import `flags` at runtime, because `flags` imports this
 * module. Type imports are removed by the build.
 */
import type {
  FrameworkBinding,
  ReadonlyHeaders,
  ReadonlyRequestCookies,
} from 'flags';
import { unstable_rethrow } from 'next/navigation';
import { isInternalNextError } from './is-internal-next-error';

// An async import, because the alias puts this module into each bundle,
// also of the Pages Router, and Turbopack fails there when next/headers is
// imported at the top level. The module is kept, so that each later call
// needs no extra await.
let headersModulePromise: Promise<typeof import('next/headers')> | undefined;
let headersModule: typeof import('next/headers') | undefined;

/**
 * `io` of `next/cache`, which Next.js has since 16.3.0. It is loaded with
 * `next/headers`, so only in the App Router, and is not known before then.
 */
let ioOfNext: (() => Promise<void>) | undefined;

type RequestPair = {
  headers: ReadonlyHeaders;
  cookies: ReadonlyRequestCookies;
};

let cachedGetHeaders: (() => Promise<ReadonlyHeaders>) | undefined;
let cachedGetRequest: (() => Promise<RequestPair>) | undefined;

const resolvedVoid: Promise<void> = Promise.resolve();

function createRequestReaders(mod: typeof import('next/headers')) {
  const readHeaders = (): Promise<ReadonlyHeaders> => {
    return readRequest(() => mod.headers() as Promise<ReadonlyHeaders>);
  };
  const readRequestPair = (): Promise<RequestPair> => {
    return readRequest(async () => {
      const [headersStore, cookiesStore] = await Promise.all([
        mod.headers(),
        mod.cookies(),
      ]);
      return {
        headers: headersStore as ReadonlyHeaders,
        cookies: cookiesStore as ReadonlyRequestCookies,
      };
    });
  };
  return { readHeaders, readRequestPair };
}

async function loadHeadersModule(): Promise<typeof import('next/headers')> {
  if (!headersModulePromise) {
    // Load together so io and React.cache are ready before the first request is read
    headersModulePromise = Promise.all([
      import('next/headers'),
      import('next/cache'),
      // @ts-expect-error -- react is provided by the Next.js runtime when available
      import('react').catch(() => undefined) as Promise<
        { cache?: <T extends () => unknown>(fn: T) => T } | undefined
      >,
    ]).then(([headersOfNext, cache, react]) => {
      // Next.js before 16.3.0 has no io
      const io: unknown = cache.io;
      if (typeof io === 'function') {
        ioOfNext = io as () => Promise<void>;
      }
      const { readHeaders, readRequestPair } =
        createRequestReaders(headersOfNext);
      const reactCache: unknown = react?.cache;
      if (typeof reactCache === 'function') {
        const cacheFn = reactCache as <T extends () => unknown>(fn: T) => T;
        cachedGetHeaders = cacheFn(readHeaders);
        cachedGetRequest = cacheFn(readRequestPair);
      } else {
        cachedGetHeaders = readHeaders;
        cachedGetRequest = readRequestPair;
      }
      headersModule = headersOfNext;
      return headersOfNext;
    });
  }
  if (!headersModule) {
    headersModule = await headersModulePromise;
  }
  return headersModule;
}

/**
 * The error for a flag in a cache scope, e.g. `'use cache'`. A flag value
 * depends on the request, so it must not be cached.
 *
 * @internal
 */
export class FlagInCacheError extends Error {
  constructor(cause: unknown) {
    super(
      'flags: A flag can not be evaluated inside a cache scope, e.g. "use cache", because a flag value must not be cached. Evaluate the flag outside of the cached function, and pass the value in as an argument.',
      { cause },
    );
    this.name = 'FlagInCacheError';
  }
}

/**
 * Whether Next.js rejected `headers()` or `cookies()` because of a cache
 * scope. Next.js has no public API for it, so the message is the signal. The
 * wording changes between versions, e.g. `inside "use cache"` before 16.4.6,
 * and ``inside `"use cache"` `` since, so the check only looks for the name
 * of the scope.
 *
 * @internal
 */
export function isCacheScopeError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  // "use cache", "use cache: private", "use cache: remote"
  return (
    error.message.includes('"use cache') ||
    error.message.includes('unstable_cache()')
  );
}

/**
 * Calls a function of `next/headers`, and replaces the error of a cache
 * scope with a clear error. Other errors stay as they are.
 */
async function readRequest<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isCacheScopeError(error)) {
      throw new FlagInCacheError(error);
    }
    throw error;
  }
}

/**
 * Whether an error is an internal error of Next.js, e.g. of `redirect()` or
 * `notFound()`, which the SDK must throw again: `unstable_rethrow`, and also
 * `isInternalNextError`, so an error is never caught which Next.js must
 * receive.
 *
 * @internal
 */
export function isNextSignal(error: unknown): boolean {
  if (isInternalNextError(error)) {
    return true;
  }
  try {
    unstable_rethrow(error);
    return false;
  } catch {
    return true;
  }
}

/**
 * Call and await it before a synchronous read of the clock or of randomness
 * which follows the request data, e.g. `Date.now()` after `cookies()`.
 *
 * With Cache Components, Next.js prerenders a page also at runtime, for a
 * prefetch, and `cookies()` resolves there. A read of the clock after it
 * aborts that prerender. `io()` of Next.js suspends the prerender instead,
 * so only the code after it is left out. In a real request it resolves
 * immediately.
 *
 * It does nothing before the request was read from `next/headers`, and in
 * Next.js before 16.3.0. Only a render of the App Router can be such a
 * prerender, and it reads the request from `next/headers` first.
 *
 * @internal
 */
export function beforeSyncIO(): Promise<void> {
  if (ioOfNext) {
    return ioOfNext();
  }
  return resolvedVoid;
}

/**
 * The binding of Next.js: the request of `headers()` and `cookies()` of
 * `next/headers`, in the App Router. A call outside of a request throws the
 * error of Next.js. In the Pages Router and in routing middleware, the
 * application passes the request, e.g. `flag(request)`.
 */
export const binding: FrameworkBinding = {
  name: 'next',
  getHeaders() {
    if (cachedGetHeaders) {
      return cachedGetHeaders();
    }
    return loadHeadersModule().then(() => {
      return cachedGetHeaders!();
    });
  },
  getRequest() {
    if (cachedGetRequest) {
      return cachedGetRequest();
    }
    return loadHeadersModule().then(() => {
      return cachedGetRequest!();
    });
  },
  isFrameworkSignal: isNextSignal,
  beforeSyncIO,
};
