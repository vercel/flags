import { AsyncLocalStorage } from 'node:async_hooks';
import { error } from '@sveltejs/kit';
import type { FrameworkBinding } from '../lib/framework';
import { sealCookies, sealHeaders } from '../lib/request';
import type { JsonValue } from '../types';
import { getPrecomputeSecret, getSecret } from './env';
import { isSvelteKitControlFlow } from './is-sveltekit-control-flow';

/**
 * The state of one request: the request, and the flags
 * which it used.
 *
 * @internal
 */
export interface FlagsRequestContext {
  request: Request;
  secret: string | undefined;
  params: Record<string, string>;
  usedFlags: Record<string, Promise<JsonValue>>;
}

/**
 * The scope of the current request. `createHandle` sets it for each request
 * of SvelteKit.
 *
 * @internal
 */
export const flagStorage = new AsyncLocalStorage<FlagsRequestContext>();

function currentRequest(): Request {
  const store = flagStorage.getStore();
  if (!store) {
    throw new Error('flags: Neither context found nor Request provided');
  }
  return store.request;
}

/**
 * The binding of SvelteKit: the request of the scope which `createHandle`
 * sets for each request.
 *
 * @internal
 */
export const svelteKitBinding: FrameworkBinding = {
  name: 'sveltekit',
  cacheIdentifiers: true,
  preserveDecision: true,
  unauthorized: () => error(401),
  getPrecomputeSecret: (secret) =>
    getPrecomputeSecret(secret ?? flagStorage.getStore()?.secret),
  getSecret: (secret) => getSecret(secret ?? flagStorage.getStore()?.secret),
  recordValue(headers, key, value) {
    const store = flagStorage.getStore();
    if (store && headers === sealHeaders(store.request.headers)) {
      store.usedFlags[key] = Promise.resolve(value as JsonValue);
    }
  },
  async getHeaders() {
    return sealHeaders(currentRequest().headers);
  },
  async getRequest() {
    const { headers } = currentRequest();
    return { headers: sealHeaders(headers), cookies: sealCookies(headers) };
  },
  isFrameworkSignal: isSvelteKitControlFlow,
};
