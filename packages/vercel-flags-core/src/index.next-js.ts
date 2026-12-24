/**
 * Exports for Next.js App Router
 *
 * There is also index.default.ts which targets Next.js specifically.
 * If you update this file, please update index.default.ts as well.
 *
 * Try keeping this file small. Export through index.common and index.make.
 *
 * This file should stay equivalent to index.default.ts, except that it
 * declares Cache Components I/O boundaries (via `io()` on Next.js 16.3+,
 * falling back to `"use cache"` on older Next.js versions).
 */

import * as nextCache from 'next/cache';
import { after } from 'next/server';
import * as fns from './controller-fns';
import { createCreateRawClient } from './create-raw-client';
import { make } from './index.make';

const nextIO: (() => Promise<void>) | undefined =
  typeof (nextCache as { io?: unknown }).io === 'function'
    ? (nextCache as { io: () => Promise<void> }).io
    : undefined;

function setCacheLife(): void {
  try {
    // Working around a limitation of cacheLife in older Next.js versions
    // where stale was required to be greater than expire if set concurrently.
    // Instead we do this over two calls.
    nextCache.cacheLife({ revalidate: 0, expire: 0 });
    nextCache.cacheLife({ stale: 60 });
  } catch {
    // if we error setting cache life it means we are not in a cache scope
    // The only time that might happen is if next-js entrypoint is used
    // in a context that doesn't process the "use cache" directive.
    // In these contexts we don't really need the cache life to be set because there
    // is no Cache Component semantics
  }
}

function callNextIO(io: () => Promise<void>): Promise<void> | undefined {
  try {
    return io();
  } catch (error) {
    // `io()` throws inside Next.js `after()`, which already runs outside
    // rendering/prerendering and does not need a dynamic boundary.
    if (error instanceof Error && error.message.includes('inside `after()`')) {
      return undefined;
    }
    throw error;
  }
}

function createIOFns(
  io: () => Promise<void>,
): Parameters<typeof createCreateRawClient>[0] {
  return {
    initialize: async (...args) => {
      const pending = callNextIO(io);
      if (pending !== undefined) {
        await pending;
      }
      return fns.initialize(...args);
    },
    shutdown: async (...args) => {
      const pending = callNextIO(io);
      if (pending !== undefined) {
        await pending;
      }
      return fns.shutdown(...args);
    },
    getDatafile: async (...args) => {
      const pending = callNextIO(io);
      if (pending !== undefined) {
        await pending;
      }
      return fns.getDatafile(...args);
    },
    getFallbackDatafile: async (...args) => {
      const pending = callNextIO(io);
      if (pending !== undefined) {
        await pending;
      }
      return fns.getFallbackDatafile(...args);
    },
    evaluate: async (...args) => {
      const pending = callNextIO(io);
      if (pending !== undefined) {
        await pending;
      }
      return fns.evaluate(...args);
    },
    bulkEvaluate: async (...args) => {
      const pending = callNextIO(io);
      if (pending !== undefined) {
        await pending;
      }
      return fns.bulkEvaluate(...args);
    },
  };
}

const cachedFns: Parameters<typeof createCreateRawClient>[0] = {
  initialize: async (...args) => {
    'use cache';
    setCacheLife();

    return fns.initialize(...args);
  },
  shutdown: async (...args) => {
    'use cache';
    setCacheLife();
    return fns.shutdown(...args);
  },
  getDatafile: async (...args) => {
    'use cache';
    setCacheLife();
    return fns.getDatafile(...args);
  },
  getFallbackDatafile: async (...args) => {
    'use cache';
    setCacheLife();
    return fns.getFallbackDatafile(...args);
  },
  evaluate: async (...args) => {
    'use cache';
    setCacheLife();
    return fns.evaluate(...args);
  },
  bulkEvaluate: async (...args) => {
    'use cache';
    setCacheLife();
    return fns.bulkEvaluate(...args);
  },
};

export * from './index.common';

// no JSDoc needed here since editors will use the one if index.default.ts
export const { flagsClient, resetDefaultFlagsClient, createClient } = make(
  createCreateRawClient(nextIO ? createIOFns(nextIO) : cachedFns),
  { waitUntil: after },
);
