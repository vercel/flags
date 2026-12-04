import { AsyncLocalStorage } from 'node:async_hooks';
import {
  getFramework,
  loadFrameworkEnv,
  requireFramework,
} from './lib/framework';
import { findOverridesToken, getOverrides } from './lib/overrides';
import type { Provider } from './provider-types';
import {
  createFlagsRequest,
  type FlagsRequest,
  type FlagsRequestInit,
} from './request';
import { stableStringify } from './stable-stringify';

/**
 * A step of the chain which creates the evaluation context, e.g.
 * `getEvaluationContext` of a flag or of a source.
 *
 * @internal
 */
export type Step = (
  request: FlagsRequest | undefined,
  context: unknown,
) => unknown;

/**
 * Whether a value is plain data: primitives, arrays and plain objects. Only
 * plain data can be compared by its content. A `Date`, a `Map`, an instance
 * of a class, a function or a circular object is not plain data.
 */
function isPlainData(value: unknown, parents = new Set<object>()): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return true;
  }
  if (typeof value !== 'object' || parents.has(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  if (
    !Array.isArray(value) &&
    prototype !== Object.prototype &&
    prototype !== null
  ) {
    return false;
  }
  parents.add(value);
  const plain = Object.values(value).every((item) =>
    isPlainData(item, parents),
  );
  parents.delete(value);
  return plain;
}

function cached<K>(
  map: {
    get(key: K): Promise<unknown> | undefined;
    set(key: K, value: Promise<unknown>): unknown;
  },
  key: K,
  create: () => Promise<unknown>,
): Promise<unknown> {
  const existing = map.get(key);
  if (existing) {
    return existing;
  }
  const result = create();
  map.set(key, result);
  return result;
}

/**
 * Results for one owner, e.g. one step, by their input. Plain data is
 * compared by its content: `{ x: 1 }` and a different `{ x: 1 }` are the same
 * input, also with the keys in a different order. Other objects are compared
 * by identity.
 */
class ResultsByInput {
  readonly #objects = new WeakMap<object, Promise<unknown>>();
  readonly #values = new Map<unknown, Promise<unknown>>();
  readonly #contents = new Map<string, Promise<unknown>>();

  get(input: unknown, create: () => Promise<unknown>): Promise<unknown> {
    if (typeof input !== 'object' || input === null) {
      return cached(this.#values, input, create);
    }
    if (isPlainData(input)) {
      return cached(this.#contents, stableStringify(input), create);
    }
    return cached(this.#objects, input, create);
  }
}

/**
 * Calls a step. A synchronous error becomes a rejected promise.
 *
 * @internal
 */
export function callStep(
  step: Step,
  owner: object,
  input: unknown,
  request: FlagsRequest | undefined,
): Promise<unknown> {
  return new Promise((resolve) => resolve(step.call(owner, request, input)));
}

function isFatal(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'PROVIDER_FATAL'
  );
}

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
  /** The results of the steps of the context chain, by step and input */
  readonly #steps = new Map<Step, ResultsByInput>();
  /** The results of the flags of sources, by flag and input */
  readonly #definitions = new WeakMap<object, ResultsByInput>();
  #overrides: Promise<Record<string, unknown> | null> | undefined;

  constructor(key: object, request: FlagsRequest) {
    this.key = key;
    this.request = request;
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
    this.#overrides ??= readOverrides(this.request);
    return this.#overrides;
  }

  /**
   * Runs a step of the context chain one time for each input in this
   * request.
   */
  run(step: Step, owner: object, input: unknown): Promise<unknown> {
    let results = this.#steps.get(step);
    if (!results) {
      results = new ResultsByInput();
      this.#steps.set(step, results);
    }
    return results.get(input, () => callStep(step, owner, input, this.request));
  }

  /**
   * Returns the result of a flag of a source for this input in this
   * request, or evaluates the flag. Also a failure is kept, so that the
   * request gets the same result each time.
   */
  evaluate<T>(
    flag: object,
    input: unknown,
    evaluate: () => Promise<T>,
  ): Promise<T> {
    let results = this.#definitions.get(flag);
    if (!results) {
      results = new ResultsByInput();
      this.#definitions.set(flag, results);
    }
    return results.get(input, evaluate) as Promise<T>;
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
): Promise<Record<string, unknown> | null> {
  // flag-overrides, or else vercel-flag-overrides, the cookie of v4
  const cookie = findOverridesToken(request.cookies);
  if (cookie === undefined) {
    return Promise.resolve(null);
  }
  // The secret can come from the environment of the framework
  return loadFrameworkEnv().then(() => getOverrides(cookie));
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
  readonly #scopes = new WeakMap<object, RequestScope>();
  readonly #initializations = new Map<Provider, Promise<void>>();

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
  ): Promise<T> {
    return this.#storage.run(this.scopeOf(request), async () => next());
  }

  /**
   * The state of the request which the given headers or init identify.
   *
   * @internal
   */
  scopeOf(init: FlagsRequestInit): RequestScope {
    const key = init.headers ?? init;
    let scope = this.#scopes.get(key);
    if (!scope) {
      scope = new RequestScope(key, createFlagsRequest(init));
      this.#scopes.set(key, scope);
    }
    return scope;
  }

  /**
   * The state of the current request: of the passed request, of
   * `onInvoke`, or of the framework binding. Throws if there is none.
   *
   * @internal
   */
  async currentScope(request?: FlagsRequestInit): Promise<RequestScope> {
    if (request) {
      return this.scopeOf(request);
    }
    const stored = this.#storage.getStore();
    if (stored) {
      return stored;
    }
    // Each call reads the request of the framework, e.g. headers() of
    // Next.js, which makes the page dynamic, as expected for a flag
    return this.scopeOf(await requireFramework().getRequest());
  }

  /**
   * The state of the current request: of `onInvoke`, or of the framework
   * binding. `undefined` without both, e.g. in a script. An error of the
   * framework, e.g. a call outside of a request, reaches the caller.
   *
   * @internal
   */
  async optionalScope(): Promise<RequestScope | undefined> {
    const stored = this.#storage.getStore();
    if (stored) {
      return stored;
    }
    const framework = getFramework();
    if (!framework) {
      return undefined;
    }
    return this.scopeOf(await framework.getRequest());
  }

  /**
   * Initializes a provider one time. Concurrent callers share the same
   * initialization. A failed initialization is tried again on the next
   * call, except after a fatal error (`PROVIDER_FATAL` of OpenFeature).
   */
  initializeProvider(provider: Provider): Promise<void> {
    const existing = this.#initializations.get(provider);
    if (existing) {
      return existing;
    }

    let started: Promise<void>;
    try {
      // Call synchronously, so that the work starts at once
      started = Promise.resolve(provider.initialize?.());
    } catch (error) {
      started = Promise.reject(error);
    }

    const initialization: Promise<void> = started.catch((error: unknown) => {
      // Only forget this attempt, not a newer one
      if (
        this.#initializations.get(provider) === initialization &&
        !isFatal(error)
      ) {
        this.#initializations.delete(provider);
      }
      throw error;
    });
    this.#initializations.set(provider, initialization);
    return initialization;
  }

  /**
   * Forgets the initializations of the providers. Only for tests.
   *
   * @internal
   */
  reset(): void {
    this.#initializations.clear();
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
