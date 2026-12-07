import { AsyncLocalStorage } from 'node:async_hooks';
import {
  beforeSyncIO,
  loadFrameworkEnv,
  requireFramework,
} from './lib/framework';
import { findOverridesToken, getOverrides } from './lib/overrides';
import {
  createFlagsRequest,
  type FlagsRequest,
  type FlagsRequestInit,
} from './request';

/**
 * The state of one request: its standard request, the values of the flags
 * which it evaluated, and what each flag of the request shares. Nothing is
 * shared between requests.
 *
 * @internal
 */
export class RequestScope {
  /**
   * The object which identifies the request: the headers which the
   * framework gives, or else the init.
   */
  readonly key: object;
  readonly request: FlagsRequest;
  /**
   * The value of each flag, by key and by entities. The promise is kept, so
   * that concurrent calls share one evaluation, and also a failure.
   */
  readonly #values = new Map<string, Map<string, Promise<unknown>>>();
  /**
   * The argument of `identify`: the same object for all flags of the
   * request, so that an identify function of `dedupe` runs one time.
   */
  readonly identifyParams: Pick<FlagsRequest, 'headers' | 'cookies'>;
  #overrides: Promise<Record<string, unknown> | null> | undefined;
  /**
   * The evaluation context of each source, by the key of the input. The
   * promise is kept, so that the flags of a source share one call, and also
   * a failure.
   */
  readonly #contexts = new Map<object, Map<string, Promise<unknown>>>();

  /**
   * The secret for the overrides of this request, e.g. of
   * `createHandle({ secret })` of SvelteKit. It comes before `FLAGS_SECRET`.
   * Without it, the SDK reads `FLAGS_SECRET`. A state never changes its
   * secret: each secret of a request has its own state, so that no value of
   * an override of one key is used with another key.
   *
   * Private, so that it is not in a log or a serialization of the state,
   * e.g. `console.log(scope)` or `JSON.stringify(scope)`.
   */
  readonly #secret: string | undefined;

  constructor(key: object, request: FlagsRequest, secret?: string) {
    this.key = key;
    this.request = request;
    this.#secret = secret;
    this.identifyParams = {
      headers: request.headers,
      cookies: request.cookies,
    };
  }

  /**
   * The overrides of the `flag-overrides` or the `vercel-flag-overrides`
   * cookie, read one time for the request.
   */
  overrides(): Promise<Record<string, unknown> | null> {
    this.#overrides ??= readOverrides(this.request, this.#secret);
    return this.#overrides;
  }

  /**
   * The evaluation context of a source for this request. `create` runs one
   * time for each source and key of the input.
   */
  evaluationContext(
    source: object,
    inputKey: string,
    create: () => unknown,
  ): Promise<unknown> {
    let byInput = this.#contexts.get(source);
    if (!byInput) {
      byInput = new Map();
      this.#contexts.set(source, byInput);
    }
    let context = byInput.get(inputKey);
    if (!context) {
      // Also a synchronous throw of `create` becomes a rejected promise
      context = new Promise((resolve) => resolve(create()));
      byInput.set(inputKey, context);
    }
    return context;
  }

  value(key: string, entitiesKey: string): Promise<unknown> | undefined {
    return this.#values.get(key)?.get(entitiesKey);
  }

  setValue(key: string, entitiesKey: string, value: Promise<unknown>): void {
    let byEntities = this.#values.get(key);
    if (!byEntities) {
      byEntities = new Map();
      this.#values.set(key, byEntities);
    }
    byEntities.set(entitiesKey, value);
  }

  /**
   * The values of the flags which the request evaluated, by key. A flag
   * which the request evaluated with different entities has the value of
   * its first evaluation. A flag whose evaluation failed is left out.
   */
  async evaluatedValues(): Promise<Record<string, unknown>> {
    const entries = await Promise.all(
      [...this.#values].map(async ([key, byEntities]) => {
        const first = byEntities.values().next().value;
        try {
          return [key, await first] as const;
        } catch {
          return undefined;
        }
      }),
    );
    return Object.fromEntries(entries.filter((entry) => entry !== undefined));
  }
}

function readOverrides(
  request: FlagsRequest,
  secret: string | undefined,
): Promise<Record<string, unknown> | null> {
  // flag-overrides, or else vercel-flag-overrides, the cookie of v4
  const cookie = findOverridesToken(request.cookies);
  if (cookie === undefined) {
    return Promise.resolve(null);
  }
  // The secret can come from the environment of the framework
  return loadFrameworkEnv().then(() => getOverrides(cookie, secret));
}

/**
 * The options of `runtime.onInvoke`.
 */
export interface OnInvokeOptions {
  /**
   * The secret of the application for the override cookies of this request,
   * e.g. the `secret` of `createHandle` of SvelteKit. It comes before
   * `FLAGS_SECRET`: a cookie for another key is not accepted.
   */
  readonly secret?: string;
}

/**
 * The runtime of the Flags SDK: one instance for each application, for all
 * frameworks. It gives each evaluation the state of its request.
 *
 * A flag gets its request in this order:
 *
 * 1. The request which the call passes, e.g. `flag(request)` in the Pages
 *    Router of Next.js or in routing middleware.
 * 2. The request of `runtime.onInvoke`, for frameworks with a middleware
 *    which wraps the handler, e.g. the handle hook of SvelteKit.
 * 3. The current request of the framework binding, e.g. `headers()` and
 *    `cookies()` of Next.js, or `getRequestEvent()` of SvelteKit.
 *
 * The SDK identifies a request by its `headers` object. All three ways give
 * the same state for the same headers.
 */
class RuntimeImpl {
  readonly #storage = new AsyncLocalStorage<RequestScope>();
  /**
   * The state of each request, by its headers, and then by the secret for
   * its overrides ('' for FLAGS_SECRET).
   */
  readonly #scopes = new WeakMap<object, Map<string, RequestScope>>();

  /**
   * Call for each request. Pass the request of your framework, and the
   * function which continues to handle the request, e.g. `next` of a
   * middleware. Returns the result of `next`.
   *
   * Flags which are evaluated while `next` runs belong to this request, also
   * work which `next` starts and which ends later.
   *
   * @example
   * ```ts
   * // A middleware which wraps the handler
   * app.use((c, next) => runtime.onInvoke(c.req.raw, next));
   * ```
   */
  onInvoke<T>(
    request: FlagsRequestInit,
    next: () => T | Promise<T>,
    options: OnInvokeOptions = {},
  ): Promise<T> {
    // Its own state for its secret: no value, evaluation context or
    // override of the state without the secret is used
    const scope = this.scopeOf(request, options.secret);
    return this.#storage.run(scope, async () => next());
  }

  /**
   * The state of the request which the given headers or init identify.
   *
   * @internal
   */
  scopeOf(init: FlagsRequestInit, secret?: string): RequestScope {
    const key = init.headers ?? init;
    let bySecret = this.#scopes.get(key);
    if (!bySecret) {
      bySecret = new Map();
      this.#scopes.set(key, bySecret);
    }
    let scope = bySecret.get(secret ?? '');
    if (!scope) {
      scope = new RequestScope(
        key,
        createFlagsRequest(init),
        secret || undefined,
      );
      bySecret.set(secret ?? '', scope);
    }
    return scope;
  }

  /**
   * The state of the current request: of the passed request, of
   * `onInvoke`, or of the framework binding. Throws if there is none.
   *
   * @internal
   */
  async currentScope(
    request?: FlagsRequestInit,
    secret?: string,
  ): Promise<RequestScope> {
    const stored = this.#storage.getStore();
    if (request) {
      // The same request as the one of onInvoke: its state, with its secret
      if (
        stored &&
        stored.key === (request.headers ?? request) &&
        secret === undefined
      ) {
        return stored;
      }
      return this.scopeOf(request, secret);
    }
    if (stored) {
      return stored;
    }
    // Each call reads the request of the framework, e.g. headers() of
    // Next.js, which makes the page dynamic, as expected for a flag
    const scope = this.scopeOf(await requireFramework().getRequest());
    // The code of the flag runs after the request: decide, identify,
    // getEvaluationContext and the provider. It can read the clock or
    // randomness, e.g. Math.random(), which aborts a runtime prerender of
    // Next.js with Cache Components. The framework can suspend the
    // prerender here instead, e.g. with io() of Next.js.
    await beforeSyncIO();
    return scope;
  }

  /**
   * The object which identifies the current request: the key of its state.
   * Cheaper than `currentScope`, e.g. only `headers()` in Next.js.
   *
   * @internal
   */
  async currentKey(): Promise<object> {
    const stored = this.#storage.getStore();
    if (stored) {
      return stored.key;
    }
    return requireFramework().getHeaders();
  }

  /**
   * Runs `fn` with the state of a request, so that the flags which `fn`
   * evaluates without a request use it.
   *
   * @internal
   */
  runInScope<T>(scope: RequestScope, fn: () => Promise<T>): Promise<T> {
    if (this.#storage.getStore() === scope) {
      return fn();
    }
    return this.#storage.run(scope, fn);
  }
}

/**
 * The type of the `runtime`. Only a type, so that an application can not
 * create a second runtime.
 */
export type Runtime = RuntimeImpl;

// All copies of the package in one process share the runtime, e.g. the
// copies of the layers of Next.js. The key contains the major version.
const key = Symbol.for('flags.v5.runtime');
const store = globalThis as unknown as Record<symbol, Runtime | undefined>;
store[key] ??= new RuntimeImpl();

/**
 * The runtime of the application.
 */
export const runtime: Runtime = store[key];
