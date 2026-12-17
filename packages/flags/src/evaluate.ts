import { FlagEvaluationError } from './errors';
import type {
  AnyFlag,
  FlagCallOptions,
  FlagDetails,
  FlagDetailsOptions,
  FlagRequest,
  FlagWithInput,
} from './flag-types';
import { isFrameworkSignal } from './lib/framework';
import { setEvaluationError } from './lib/logging';
import { internalReportValue, reportValue } from './lib/report-value';
import { setSpanAttribute, setSpanError, trace } from './lib/tracing';
import {
  initializeProvider,
  toOpenFeatureContext,
} from './provider-evaluation';
import type { Provider, ResolutionDetails } from './provider-types';
import { RequestScope, runtime } from './runtime';
import { type AnySource, evaluationContextOf, type Source } from './source';
import type { Decide, ResolvedFlagDeclaration } from './types';

/**
 * The state of the request of a call: of the passed request, or else of the
 * runtime. Only the headers of a passed request count: the cookies of a
 * Pages Router request are a plain object, so the SDK reads the `Cookie`
 * header.
 */
function scopeOf(
  request: { readonly headers: unknown } | undefined,
  secret?: string,
) {
  return runtime.currentScope(
    request
      ? ({ headers: request.headers } as Parameters<typeof runtime.scopeOf>[0])
      : undefined,
    secret,
  );
}

/**
 * The values of the flags which a request evaluated, by key. For framework
 * packages, e.g. to put the values into the page for Flags Explorer. A flag
 * which the request evaluated with different entities has the value of its
 * first evaluation. A flag whose evaluation failed is left out.
 *
 * @param request - The request, e.g. where the framework gives no current
 * request any more, as SvelteKit while it renders the response. Without
 * it, the current request of the framework.
 * @param options - `secret`: the secret of `runtime.onInvoke` for the
 * request, e.g. of `createHandle`, whose state has the values.
 */
export async function getEvaluatedFlagValues(
  request?: { readonly headers: unknown },
  options: { readonly secret?: string } = {},
): Promise<Record<string, unknown>> {
  return (await scopeOf(request, options.secret)).evaluatedValues();
}

/**
 * The `entitiesKey` of the flags whose source could not create the
 * evaluation context. `JSON.stringify` never returns it.
 */
const CONTEXT_ERROR_KEY = '#context-error';

type ResolvedEntities<EntitiesType> = {
  entities: EntitiesType | undefined;
  entitiesKey: string;
  /** The error of `getEvaluationContext` of the source, if it failed */
  contextError: { error: unknown } | undefined;
};

/**
 * The entities of a flag: the evaluation context of its source, and its
 * key in the cache of the request.
 *
 * If the source of the flag can not create the evaluation context, the
 * flag goes on without entities, so that an override still applies, and
 * the flag returns its defaultValue. The signals of the framework are
 * thrown.
 */
async function resolveEntities<EntitiesType>(
  source: AnySource,
  scope: RequestScope,
  input: unknown,
): Promise<ResolvedEntities<EntitiesType>> {
  try {
    const entities = (await evaluationContextOf(source, scope, input)) as
      | EntitiesType
      | undefined;
    return {
      entities,
      entitiesKey: JSON.stringify(entities) ?? '',
      contextError: undefined,
    };
  } catch (error) {
    if (isFrameworkSignal(error)) {
      throw error;
    }
    return {
      entities: undefined,
      entitiesKey: CONTEXT_ERROR_KEY,
      contextError: { error },
    };
  }
}

/**
 * The fields of a flag declaration which `applyResult` reads.
 */
type FlagInfo<ValueType> = {
  key: string;
  defaultValue?: ValueType;
  config?: { reportValue?: boolean };
  providerOptions?: Readonly<Record<string, unknown>>;
  source: { readonly provider: Provider };
  validate?: (value: unknown) => string | undefined;
};

/**
 * Whether the overrides of the token have a value for the key. Only an own
 * property counts: an inherited one, e.g. `constructor` or `toString` of
 * `Object.prototype`, is not in the signed token.
 */
function hasOverride(
  overrides: Record<string, any> | null,
  key: string,
): overrides is Record<string, any> {
  return (
    overrides !== null &&
    Object.hasOwn(overrides, key) &&
    overrides[key] !== undefined
  );
}

function shouldReportValue(definition: FlagInfo<any>): boolean {
  return (
    (definition.config?.reportValue ??
      definition.source.provider.config?.reportValue) !== false
  );
}

/**
 * Reports an override to the provider of the source of a flag.
 */
async function reportOverride(
  definition: FlagInfo<any>,
  value: unknown,
  entities: unknown,
): Promise<void> {
  const provider = definition.source.provider;
  if (provider.experimental_reportOverride) {
    const context = toOpenFeatureContext(entities);
    await initializeProvider(provider, context);
    await provider.experimental_reportOverride({
      key: definition.key,
      value,
      context,
      ...(definition.providerOptions && {
        providerOptions: definition.providerOptions,
      }),
    });
  }
}

/**
 * Finalize a flag evaluation given an already-computed `entitiesKey`.
 *
 * Handles, in order: cache hit → override → produce → defaultValue/error
 * normalization → cache write → reportValue. Override and cache writes go to
 * the state of the request (`RequestScope`), so a later call of the flag in
 * the same request, also in `evaluate()`, hits the cache.
 */
async function applyResult<ValueType>(args: {
  definition: FlagInfo<ValueType>;
  scope: RequestScope;
  entitiesKey: string;
  entities?: unknown;
  overrides: Record<string, unknown> | null;
  ignoreOverrides?: boolean;
  produce: () => ValueType | PromiseLike<ValueType>;
}): Promise<ValueType> {
  const { definition, scope, entitiesKey, entities, overrides, produce } = args;

  const cachedValue = scope.value(definition.key, entitiesKey);
  if (cachedValue !== undefined) {
    setSpanAttribute('method', 'cached');
    return (await cachedValue) as ValueType;
  }

  // An override which is not a valid value, e.g. not an option of an
  // flag with additionalOptions: false, is ignored, so that the type of the
  // flag holds
  const overrideProblem = hasOverride(overrides, definition.key)
    ? definition.validate?.(overrides[definition.key])
    : undefined;
  if (overrideProblem) {
    console.warn(`flags: Ignoring the override. ${overrideProblem}`);
  }

  if (hasOverride(overrides, definition.key) && !overrideProblem) {
    setSpanAttribute('method', 'override');
    const decision = overrides[definition.key] as ValueType;
    scope.setValue(definition.key, entitiesKey, Promise.resolve(decision));
    internalReportValue(definition.key, decision, {
      reason: 'override',
    });
    try {
      await reportOverride(definition, decision, entities);
    } catch (error) {
      console.error('flags: Failed to report flag override', error);
    }
    return decision;
  }

  // Normalize the result of produce() into a promise. produce() may return
  // synchronously or asynchronously, and may also throw synchronously.
  // Fall back to defaultValue when produce returns undefined or throws.
  let decisionResult: ValueType | PromiseLike<ValueType>;
  try {
    decisionResult = produce();
  } catch (error) {
    decisionResult = Promise.reject(error);
  }

  const decisionPromise = Promise.resolve(decisionResult)
    .then((value) => {
      // A value which is not valid, e.g. not an option of a flag with
      // additionalOptions: false,
      // flag, is a type mismatch: the flag returns its defaultValue
      const problem =
        value === undefined ? undefined : definition.validate?.(value);
      if (problem) {
        throw new FlagEvaluationError(definition.key, 'TYPE_MISMATCH', problem);
      }
      return value;
    })
    .then<ValueType, ValueType>(
      (value) => {
        if (value !== undefined) return value;
        if (definition.defaultValue !== undefined) {
          setSpanAttribute('method', 'fallback');
          return definition.defaultValue;
        }
        throw new Error(
          `flags: Flag "${definition.key}" must have a defaultValue or a decide function that returns a value`,
        );
      },
      (error: Error) => {
        if (isFrameworkSignal(error)) throw error;

        // try to recover if defaultValue is set
        if (definition.defaultValue !== undefined) {
          setSpanAttribute('method', 'fallback');
          setSpanAttribute('error.type', 'general');
          setSpanError(error);
          setEvaluationError();
          if (process.env.NODE_ENV === 'development') {
            console.info(
              `flags: Flag "${definition.key}" is falling back to its defaultValue`,
            );
          } else {
            console.warn(
              `flags: Flag "${definition.key}" is falling back to its defaultValue after catching the following error`,
              error,
            );
          }
          return definition.defaultValue;
        }
        console.warn(`flags: Flag "${definition.key}" could not be evaluated`);
        throw error;
      },
    );

  scope.setValue(definition.key, entitiesKey, decisionPromise);

  const decision = await decisionPromise;

  if (!args.ignoreOverrides && shouldReportValue(definition)) {
    // Overrides return before this point and report with `reason: "override"`.
    reportValue(definition.key, decision);
  }

  return decision;
}

// Direct reads share the original evaluation context, but must never replace
// the displayed values in getEvaluatedFlagValues or a later Toolbar read.
const directScopes = new WeakMap<RequestScope, RequestScope>();
function directScope(scope: RequestScope): RequestScope {
  let direct = directScopes.get(scope);
  if (!direct) {
    direct = new RequestScope(scope.key, scope.request);
    directScopes.set(scope, direct);
  }
  return direct;
}

// A value-only evaluation does not ask the provider for metadata. Keep
// detailed reads separate so a value hit cannot hide the assignment.
export function getDetails<V, E>(
  definition: ResolvedFlagDeclaration<V, E>,
  decide: Decide<V, E> | undefined,
  provider: (
    capture: (details: ResolutionDetails<unknown>) => void,
  ) => Decide<V, E>,
) {
  let cache:
    | WeakMap<RequestScope, Map<string, Promise<FlagDetails<V>>>>
    | undefined;
  return async function details(
    options?: FlagRequest | FlagDetailsOptions<unknown>,
  ): Promise<FlagDetails<V>> {
    const call =
      options && 'headers' in options ? { request: options } : options;
    const scope = await scopeOf(call?.request);
    const overrides = call?.ignoreOverrides ? null : await scope.overrides();
    const { entities, entitiesKey, contextError } = await resolveEntities<E>(
      definition.source,
      scope,
      call?.input,
    );
    const flagKey = definition.key;
    const overridden =
      hasOverride(overrides, flagKey) &&
      !definition.validate?.(overrides[flagKey]);
    const valueScope = call?.ignoreOverrides ? directScope(scope) : scope;
    const key = entitiesKey;
    cache ??= new WeakMap();
    let entries = cache.get(valueScope);
    if (!entries) {
      entries = new Map();
      cache.set(valueScope, entries);
    }
    const hit = entries.get(key);
    if (hit) {
      return hit;
    }
    const evaluation = async (): Promise<FlagDetails<V>> => {
      if (overridden) {
        const value = await applyResult<V>({
          definition,
          scope,
          entitiesKey,
          entities,
          overrides,
          produce: () => overrides[flagKey] as V,
        });
        return { flagKey, value, reason: 'OVERRIDE', flagMetadata: {} };
      }
      let resolution: ResolutionDetails<unknown> | undefined;
      const resolve =
        decide ??
        provider((result) => {
          resolution = result;
        });
      try {
        if (contextError) {
          throw contextError.error;
        }
        const value = await resolve({
          headers: scope.request.headers,
          cookies: scope.request.cookies,
          entities,
        });
        const problem =
          value === undefined ? 'Missing value' : definition.validate?.(value);
        if (problem) {
          throw new FlagEvaluationError(flagKey, 'TYPE_MISMATCH', problem);
        }
        return {
          flagKey,
          value,
          reason: resolution?.reason,
          variant: resolution?.variant,
          flagMetadata: resolution?.flagMetadata ?? {},
        };
      } catch (error) {
        if (isFrameworkSignal(error) || definition.defaultValue === undefined) {
          throw error;
        }
        return {
          flagKey,
          value: definition.defaultValue,
          reason: 'ERROR',
          errorCode:
            error instanceof FlagEvaluationError ? error.code : 'GENERAL',
          errorMessage: error instanceof Error ? error.message : String(error),
          flagMetadata: {},
        };
      }
    };
    const pending = evaluation();
    entries.set(key, pending);
    if (!overridden && !valueScope.value(flagKey, entitiesKey)) {
      const value = pending.then((result) => result.value);
      valueScope.setValue(flagKey, entitiesKey, value);
      // The details caller handles failures even if no one reads the value.
      void value.catch(() => {});
      if (!call?.ignoreOverrides && shouldReportValue(definition)) {
        reportValue(flagKey, (await pending).value);
      }
    }
    return pending;
  };
}

type Run<ValueType> = (options: FlagCallOptions<unknown>) => Promise<ValueType>;

/**
 * Builds the runtime function used by a single flag. Handles Pages Router,
 * App Router, and reuse of pre-read data when called from inside `evaluate()`.
 */
export function getRun<ValueType, EntitiesType>(
  definition: ResolvedFlagDeclaration<ValueType, EntitiesType>,
  decide: Decide<ValueType, EntitiesType>,
): Run<ValueType> {
  // use cache to guarantee flags only decide once per request
  return async function run(options): Promise<ValueType> {
    // The passed request, e.g. in the Pages Router, or else the request of
    // the runtime: of evaluate(), of onInvoke, or of the framework
    const scope = await scopeOf(options.request);
    const overrides = options.ignoreOverrides ? null : await scope.overrides();

    // The evaluation context of the source
    const { entities, entitiesKey, contextError } =
      await resolveEntities<EntitiesType>(
        definition.source,
        scope,
        options.input,
      );

    return applyResult({
      definition,
      scope: options.ignoreOverrides ? directScope(scope) : scope,
      entitiesKey,
      ignoreOverrides: options.ignoreOverrides,
      entities,
      overrides,
      produce: () => {
        if (contextError) {
          throw contextError.error;
        }
        return decide({
          headers: scope.request.headers,
          cookies: scope.request.cookies,
          entities,
        });
      },
    });
  };
}

// Distributive value extraction. `Flag` is itself a union
// (AppRouterFlag | PagesRouterFlag | PrecomputedFlag), so inferring V against
// a union element type only works when the conditional's check type is a
// naked type parameter — hence the helper. Each kind of flag has the
// `defaultValue` of its type of values.
type BulkValue<F> = F extends { defaultValue?: infer V } ? V : never;

type EvaluateRequest = FlagRequest;

/** `unknown` for a flag without an input, so that the input adds nothing */
type NoInputAsUnknown<I> = [I] extends [undefined] ? unknown : I;

/** The input of a flag, from its source */
type InputOf<F> = F extends { source?: Source<any, infer I> }
  ? NoInputAsUnknown<I>
  : unknown;

/** The intersection of the parameters of a union of functions */
type IntersectParams<Fns> = [Fns] extends [(input: infer I) => void]
  ? I
  : never;

/** `undefined` if no flag takes an input */
type UnknownAsNoInput<I> = unknown extends I ? undefined : I;

/**
 * The input of `evaluate()`: one object which fits the input of each flag.
 */
type EvaluateInput<Fns> = UnknownAsNoInput<IntersectParams<Fns>>;

type InputsOfArray<T extends readonly unknown[]> = {
  [K in keyof T]: (input: InputOf<T[K]>) => void;
}[number];

type InputsOfRecord<T> = {
  [K in keyof T]: (input: InputOf<T[K]>) => void;
}[keyof T];

/**
 * The arguments of `evaluate()` after the flags: a request or options, and
 * the options with `input` when a flag needs an input.
 */
type EvaluateArgs<I> = undefined extends I
  ? [requestOrOptions?: EvaluateRequest | FlagCallOptions<I>]
  : [options: FlagCallOptions<I> & { input: I }];

function optionsOf(
  requestOrOptions: EvaluateRequest | FlagCallOptions<unknown> | undefined,
): FlagCallOptions<unknown> {
  if (!requestOrOptions) {
    return {};
  }
  if ('headers' in requestOrOptions) {
    return { request: requestOrOptions };
  }
  return requestOrOptions;
}

/**
 * Resolves a set of flags in a single call.
 *
 * Pre-reads headers, cookies, and the override cookie once for the whole
 * batch. Then the provider of the source evaluates each flag. The flags of a
 * source share one evaluation context.
 *
 * Accepts either an array of flags (positional results) or an object whose
 * values are flags (keyed results).
 *
 * Pass a `request` as the second argument when calling outside App Router —
 * an `IncomingMessage` from Pages Router (`getServerSideProps`, API routes)
 * or a `NextRequest` / Web `Request` from routing middleware. Without it,
 * `evaluate()` reads from `next/headers`, which is only available in App
 * Router and routing middleware.
 *
 * Pass `{ input }` for the sources of the flags, e.g.
 * `evaluate([a, b], { input: { slug } })`. All flags get the same input, so
 * it must fit the input of each flag: its type is the intersection of their
 * inputs. A flag without an input adds nothing. A flag whose input is
 * `{ locale: string } | undefined` gets the input too, so it needs a
 * `locale` next to a flag with a required input; with
 * `{ locale?: string } | undefined`, it does not. Add `request` to the
 * options where a request is necessary.
 */
export function evaluate<const T extends readonly AnyFlag[]>(
  flags: T,
  ...args: EvaluateArgs<EvaluateInput<InputsOfArray<T>>>
): Promise<{ [K in keyof T]: BulkValue<T[K]> }>;
export function evaluate<T extends Record<string, AnyFlag>>(
  flags: T,
  ...args: EvaluateArgs<EvaluateInput<InputsOfRecord<T>>>
): Promise<{ [K in keyof T]: BulkValue<T[K]> }>;
export function evaluate(
  flags: Record<string, AnyFlag> | readonly AnyFlag[],
  requestOrOptions?: EvaluateRequest | FlagCallOptions<unknown>,
): Promise<any> {
  // Non-async wrapper so the returned promise is the traced one verbatim — no
  // extra microtask. `trace` short-circuits to `evaluateImpl` when no tracer
  // is registered.
  return tracedEvaluate(flags, optionsOf(requestOrOptions));
}

const tracedEvaluate = trace(evaluateImpl, {
  name: 'evaluate',
  isVerboseTrace: false,
  isIgnoredError: isFrameworkSignal,
  attributesSuccess: (result) => ({
    flagCount: Array.isArray(result)
      ? result.length
      : Object.keys(result).length,
  }),
});

async function evaluateImpl(
  flags: Record<string, AnyFlag> | readonly AnyFlag[],
  { request, input, ignoreOverrides }: FlagCallOptions<unknown>,
): Promise<any> {
  // Skip the `next/headers` read when there's nothing to evaluate. This also
  // lets `precompute([])` return `__no_flags__` outside a request scope (e.g.
  // during static generation), which is the documented behavior of an empty
  // precompute group.
  if (
    Array.isArray(flags) ? flags.length === 0 : Object.keys(flags).length === 0
  ) {
    return Array.isArray(flags) ? [] : {};
  }

  // Read the request and the overrides one time for all flags. The flags
  // which run below without a request use the same state.
  const scope = await scopeOf(request);
  if (!ignoreOverrides) {
    await scope.overrides();
  }

  return runtime.runInScope(scope, async () => {
    const entries = Object.entries(flags);
    const values = await Promise.all(
      entries.map(([, flagFn]) =>
        (flagFn as FlagWithInput<unknown, unknown, unknown>)({
          input,
          ignoreOverrides,
        }),
      ),
    );
    const result: any = Array.isArray(flags) ? new Array(entries.length) : {};
    entries.forEach(([name], i) => {
      result[name] = values[i];
    });
    return result;
  });
}
