import type {
  AnyFlag,
  FlagCallOptions,
  FlagRequest,
  FlagWithInput,
} from './flag-types';
import { isFrameworkSignal } from './lib/framework';
import { logEvaluation, setEvaluationError } from './lib/logging';
import { internalReportValue, reportValue } from './lib/report-value';
import { setSpanAttribute, setSpanError, trace } from './lib/tracing';
import {
  initializeProvider,
  toOpenFeatureContext,
} from './provider-evaluation';
import type { Provider } from './provider-types';
import { type RequestScope, runtime } from './runtime';
import {
  type AnySource,
  evaluationContextOf,
  isSource,
  type Source,
} from './source';
import type {
  Adapter,
  Decide,
  FlagDeclaration,
  FlagParamsType,
  ResolvedFlagDeclaration,
} from './types';

// Internal markers stamped on the flag api by `flag()`. Read by `evaluate()`
// to partition flags into adapter groups.
//
// - BULK_IDENTIFY_REF: the raw identify source for reference-equality
//   comparison across flags: the source of the flag, or else its identify.
//   The wrapped `api.identify` is created per `flag()` call, so it can't be
//   used for grouping.
// - BULKABLE: whether the flag can participate in adapter-level bulk
//   evaluation. An inline `definition.decide` disqualifies the flag
//   because `getDecide` prefers it over the adapter's decide.
export const BULK_IDENTIFY_REF = Symbol('flags.bulkIdentifyRef');
export const BULKABLE = Symbol('flags.bulkable');

const adapterInitializationCache = new WeakMap<object, Promise<void>>();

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

async function ensureAdapterInitialized(
  adapter: Pick<Adapter<unknown, unknown>, 'initialize'>,
): Promise<void> {
  if (!adapter.initialize) return;

  let initialization = adapterInitializationCache.get(adapter);
  if (!initialization) {
    initialization = adapter.initialize();
    adapterInitializationCache.set(adapter, initialization);
  }

  try {
    await initialization;
  } catch (error) {
    adapterInitializationCache.delete(adapter);
    throw error;
  }
}

function isIdentifyFunction<ValueType, EntitiesType>(
  identify: FlagDeclaration<ValueType, EntitiesType>['identify'] | EntitiesType,
): identify is FlagDeclaration<ValueType, EntitiesType>['identify'] {
  return typeof identify === 'function';
}

async function getEntities<ValueType, EntitiesType>(
  identify:
    | FlagDeclaration<ValueType, EntitiesType>['identify']
    | AnySource
    | EntitiesType,
  scope: RequestScope,
  input: unknown,
): Promise<EntitiesType | undefined> {
  if (!identify) return undefined;
  if (isSource(identify)) {
    return evaluationContextOf(identify, scope, input) as Promise<
      EntitiesType | undefined
    >;
  }
  const given = identify as
    | FlagDeclaration<ValueType, EntitiesType>['identify']
    | EntitiesType;
  if (!isIdentifyFunction(given)) return given;
  // The same argument for each flag of the request
  return given!(scope.identifyParams as FlagParamsType);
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
 * The entities of a flag, and their key in the cache of the request.
 *
 * If the source of the flag can not create the evaluation context, the
 * flag goes on without entities, so that an override still applies, and
 * the flag returns its defaultValue. A failure of `identify` and the signals
 * of the framework are thrown, as before.
 */
async function resolveEntities<ValueType, EntitiesType>(
  from:
    | FlagDeclaration<ValueType, EntitiesType>['identify']
    | AnySource
    | EntitiesType,
  scope: RequestScope,
  input: unknown,
): Promise<ResolvedEntities<EntitiesType>> {
  try {
    // Skip the microtask if there are no entities
    const entities = from
      ? ((await getEntities(from, scope, input)) as EntitiesType | undefined)
      : undefined;
    return {
      entities,
      entitiesKey: JSON.stringify(entities) ?? '',
      contextError: undefined,
    };
  } catch (error) {
    if (!isSource(from) || isFrameworkSignal(error)) {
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
 * Subset of a flag declaration / flag function that `applyResult` reads.
 * `FlagDeclaration` (passed from `getRun`) and the `api` (passed from
 * `evaluate()`) both satisfy this shape after `flag()` stamps `config` onto
 * the api.
 */
type FlagInfo<ValueType> = {
  key: string;
  defaultValue?: ValueType;
  config?: { reportValue?: boolean };
  adapter?: Pick<
    Adapter<ValueType, any>,
    'config' | 'initialize' | 'experimental_reportOverride'
  >;
  source?: { readonly provider: Provider };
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
      definition.adapter?.config?.reportValue ??
      definition.source?.provider.config?.reportValue) !== false
  );
}

/**
 * Reports an override to the adapter of a flag, or to the provider of its
 * source.
 */
async function reportOverride(
  definition: FlagInfo<any>,
  value: unknown,
  entities: unknown,
): Promise<void> {
  const adapter = definition.adapter;
  if (adapter?.experimental_reportOverride) {
    await ensureAdapterInitialized(adapter);
    await adapter.experimental_reportOverride({
      key: definition.key,
      value,
      entities,
    });
    return;
  }
  const provider = definition.source?.provider;
  if (provider?.experimental_reportOverride) {
    const context = toOpenFeatureContext(entities);
    await initializeProvider(provider, context);
    await provider.experimental_reportOverride({
      key: definition.key,
      value,
      context,
    });
  }
}

/**
 * Finalize a flag evaluation given an already-computed `entitiesKey`.
 *
 * Shared by `getRun` (single-flag path) and `evaluate()` (group path). Handles,
 * in order: cache hit → override → produce → defaultValue/error normalization
 * → cache write → reportValue. Override and cache writes go to the state of
 * the request (`RequestScope`) which both paths use, so a subsequent
 * `flagFn()` in the same request hits cache regardless of which path
 * populated it.
 */
async function applyResult<ValueType>(args: {
  definition: FlagInfo<ValueType>;
  scope: RequestScope;
  entitiesKey: string;
  entities?: unknown;
  overrides: Record<string, unknown> | null;
  produce: () => ValueType | PromiseLike<ValueType>;
}): Promise<ValueType> {
  const { definition, scope, entitiesKey, entities, overrides, produce } = args;

  const cachedValue = scope.value(definition.key, entitiesKey);
  if (cachedValue !== undefined) {
    setSpanAttribute('method', 'cached');
    return (await cachedValue) as ValueType;
  }

  if (hasOverride(overrides, definition.key)) {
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

  const decisionPromise = Promise.resolve(decisionResult).then<
    ValueType,
    ValueType
  >(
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

  if (shouldReportValue(definition)) {
    // Overrides return before this point and report with `reason: "override"`.
    reportValue(definition.key, decision);
  }

  return decision;
}

type Run<ValueType, EntitiesType> = (options: {
  entities?: EntitiesType;
  identify?:
    | FlagDeclaration<ValueType, EntitiesType>['identify']
    | EntitiesType;
  /**
   * For use outside App Router only, e.g. Pages Router or routing middleware
   */
  request?: FlagRequest;
  /**
   * The input of the call for `getEvaluationContext` of the source
   */
  input?: unknown;
}) => Promise<ValueType>;

/**
 * Builds the runtime function used by a single flag. Handles Pages Router,
 * App Router, and reuse of pre-read data when called from inside `evaluate()`.
 */
export function getRun<ValueType, EntitiesType>(
  definition: ResolvedFlagDeclaration<ValueType, EntitiesType>,
  decide: Decide<ValueType, EntitiesType>,
): Run<ValueType, EntitiesType> {
  // use cache to guarantee flags only decide once per request
  return async function run(options): Promise<ValueType> {
    // The passed request, e.g. in the Pages Router, or else the request of
    // the runtime: of evaluate(), of onInvoke, or of the framework
    const scope = await scopeOf(options.request);
    const overrides = await scope.overrides();

    // The entities which the call passes, or else the evaluation context of
    // the source
    const { entities, entitiesKey, contextError } = await resolveEntities(
      options.identify ?? definition.source,
      scope,
      options.input,
    );

    return applyResult({
      definition,
      scope,
      entitiesKey,
      entities,
      overrides,
      produce: () => {
        if (contextError) {
          throw contextError.error;
        }
        return decide({
          // @ts-expect-error TypeScript will not be able to process `getPrecomputed` when added to `Decide`. It is, however, part of the `Adapter` type
          defaultValue: definition.defaultValue,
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
// naked type parameter — hence the helper. `run` has one signature for each
// kind of flag, also for a flag with an input.
type BulkValue<F> = F extends { run: (...args: any[]) => Promise<infer V> }
  ? V
  : never;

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
 * batch, then partitions flags by `(source or adapterId, identify)` so
 * adapters that implement `bulkDecide` can evaluate an entire group through
 * a single call.
 * Flags whose adapters don't opt into bulk evaluation (no `adapterId` or no
 * `bulkDecide`) and flags with an inline `decide` fall back to the per-flag
 * path — they still benefit from the shared pre-read of headers, cookies, and
 * overrides.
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
  { request, input }: FlagCallOptions<unknown>,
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
  const overrides = await scope.overrides();

  return runtime.runInScope(scope, async () => {
    const entries = Object.entries(flags);

    const standalone: { name: string; flagFn: AnyFlag }[] = [];
    // source or adapterId -> identifyRef -> { adapter, entries }
    const groups = new Map<
      unknown,
      Map<
        unknown,
        {
          adapter: Adapter<any, any>;
          entries: { name: string; flagFn: AnyFlag }[];
        }
      >
    >();

    for (const [name, flagFn] of entries) {
      const entry = { name, flagFn };
      if (!(flagFn as any)[BULKABLE]) {
        standalone.push(entry);
        continue;
      }
      const adapter = flagFn.adapter as Adapter<any, any>;
      // The flags of a source share its adapter
      const groupId = flagFn.source ?? adapter.adapterId;
      const identifyRef = (flagFn as any)[BULK_IDENTIFY_REF] ?? null;
      let byIdentify = groups.get(groupId);
      if (!byIdentify) {
        byIdentify = new Map();
        groups.set(groupId, byIdentify);
      }
      let bucket = byIdentify.get(identifyRef);
      if (!bucket) {
        // Capture the first adapter for this group — any adapter with the
        // same adapterId must wrap the same underlying resource.
        bucket = { adapter, entries: [] };
        byIdentify.set(identifyRef, bucket);
      }
      bucket.entries.push(entry);
    }

    const valuesByName: Record<string, any> = {};
    const groupPromises: Promise<unknown>[] = [];

    for (const byIdentify of groups.values()) {
      for (const [identifyRef, { adapter, entries: list }] of byIdentify) {
        groupPromises.push(
          // One `batch` span per bulk-evaluated group (a batch being a single
          // group within the overall `evaluate()` bulk), replacing the
          // per-flag `run` span that bulkable flags would otherwise get via
          // `flagFn()`. A per-flag span here would reintroduce the per-flag
          // instrumentation overhead (closure + span + microtask) that bulk
          // evaluation exists to avoid, so the batch reports an aggregate
          // `method`/count summary instead. Standalone flags still emit their
          // own `flag` span.
          trace(
            async () => {
              // Resolve entities once for the entire group. The state of the
              // request is the same one `getRun` uses, so any flag called
              // individually before/after `evaluate()` gets the same identify
              // argument.
              const { entities, entitiesKey, contextError } =
                await resolveEntities(identifyRef as any, scope, input);

              // Skip flags already resolved this request — `applyResult` would
              // discard the bulk result for them anyway.
              const uncached = list.filter(
                ({ flagFn }) =>
                  scope.value(flagFn.key, entitiesKey) === undefined,
              );
              const undecided = uncached.filter(
                ({ flagFn }) => !hasOverride(overrides, flagFn.key),
              );

              // Call bulkDecide only for flags that are neither cached nor
              // overridden. If it throws, every undecided flag still goes
              // through `applyResult` — its producer just rethrows, so the
              // catch arm handles the per-flag defaultValue fallback (or
              // rejects for flags without a defaultValue).
              let bulkResult: Record<string, any> | null = null;
              let bulkError: unknown = contextError ? contextError.error : null;
              if (undecided.length > 0 && !contextError) {
                try {
                  bulkResult = await adapter.bulkDecide!({
                    flags: undecided.map(({ flagFn }) => ({
                      key: flagFn.key,
                      defaultValue: flagFn.defaultValue,
                    })),
                    entities,
                    headers: scope.request.headers,
                    cookies: scope.request.cookies,
                  });
                } catch (err) {
                  bulkError = err;
                }
              }

              await Promise.all(
                list.map(async ({ name, flagFn }) => {
                  valuesByName[name] = await logEvaluation(
                    flagFn.key,
                    flagFn.options,
                    isFrameworkSignal,
                    () =>
                      applyResult({
                        definition: flagFn,
                        scope,
                        entitiesKey,
                        entities,
                        overrides,
                        produce: () => {
                          if (bulkError) throw bulkError;
                          return bulkResult![flagFn.key];
                        },
                      }),
                  );
                }),
              );

              // `applyResult` stamps a per-flag `method` onto the active span;
              // here that span is shared by the whole group, so overwrite it
              // with `bulk`. `trace` flushes the span-context store last, so
              // this final write wins over the per-flag ones. The per-flag
              // breakdown is reported as counts via `attributesSuccess`.
              setSpanAttribute('method', 'bulk');

              // Returned so the span can derive aggregate counts lazily —
              // `attributesSuccess` only runs when a tracer is registered, so
              // nothing here costs anything on the untraced hot path.
              return { uncached, undecided };
            },
            {
              name: 'batch',
              isVerboseTrace: false,
              isIgnoredError: isFrameworkSignal,
              attributes: { adapterId: String(adapter.adapterId) },
              attributesSuccess: ({ uncached, undecided }) => {
                const cachedCount = list.length - uncached.length;
                const overrideCount = uncached.length - undecided.length;
                return {
                  keys: list.map(({ flagFn }) => flagFn.key),
                  cachedCount,
                  overrideCount,
                  decidedCount: undecided.length,
                };
              },
            },
          )(),
        );
      }
    }

    if (standalone.length > 0) {
      groupPromises.push(
        (async () => {
          const values = await Promise.all(
            standalone.map(({ flagFn }) =>
              (flagFn as FlagWithInput<unknown, unknown, unknown>)({ input }),
            ),
          );
          standalone.forEach(({ name }, i) => {
            valuesByName[name] = values[i];
          });
        })(),
      );
    }

    await Promise.all(groupPromises);

    const result: any = Array.isArray(flags) ? new Array(entries.length) : {};
    for (const [name] of entries) {
      result[name] = valuesByName[name];
    }
    return result;
  });
}
