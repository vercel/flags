import { FlagEvaluationError } from './errors';
import type {
  AnyFlag,
  FlagCallOptions,
  FlagDetails,
  FlagDetailsOptions,
  FlagRequest,
  FlagWithInput,
} from './flag-types';
import { getFramework, isFrameworkSignal } from './lib/framework';
import { getLogger, setEvaluationError } from './lib/logging';
import { internalReportValue, reportValue } from './lib/report-value';
import {
  hasTracer,
  setSpanAttribute,
  setSpanError,
  trace,
} from './lib/tracing';
import {
  initializeProvider,
  providerBatch,
  type SourceFlagType,
  toOpenFeatureContext,
} from './provider-evaluation';
import type { Provider, ResolutionDetails } from './provider-types';
import { RequestScope, runtime } from './runtime';
import { type AnySource, evaluationContextOf, type Source } from './source';
import { measurePhase } from './timings';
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
  // The runtime is shared. Use the binding of the calling layer.
  return runtime.currentScope(
    getFramework(),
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
  supplied: unknown,
): Promise<ResolvedEntities<EntitiesType>> {
  try {
    const entities = (
      supplied === undefined
        ? await evaluationContextOf(source, scope, input)
        : supplied
    ) as EntitiesType | undefined;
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
    await measurePhase('reportOverride', () =>
      provider.experimental_reportOverride!({
        key: definition.key,
        value,
        context,
        ...(definition.providerOptions && {
          providerOptions: definition.providerOptions,
        }),
      }),
    );
  }
}

function validateDecision(definition: FlagInfo<unknown>, value: unknown) {
  // A value which is not valid, e.g. not an option of a flag with
  // additionalOptions: false,
  // flag, is a type mismatch: the flag returns its defaultValue
  const problem =
    value === undefined ? undefined : definition.validate?.(value);
  if (problem) {
    throw new FlagEvaluationError(definition.key, 'TYPE_MISMATCH', problem);
  }
}

function recoverDecision<V>(
  definition: FlagInfo<V>,
  error: Error,
  capture?: Capture,
): V {
  if (isFrameworkSignal(error)) {
    throw error;
  }

  capture?.({
    reason: 'ERROR',
    errorCode: error instanceof FlagEvaluationError ? error.code : 'GENERAL',
    errorMessage: error instanceof Error ? error.message : String(error),
  });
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
}

/**
 * Finalize a flag evaluation given an already-computed `entitiesKey`.
 *
 * After the cache lookup: override → produce → defaultValue/error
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
  capture?: (result: Partial<ResolutionDetails<unknown>>) => void;
  cachedValue?: Promise<unknown>;
  produce: () => ValueType | PromiseLike<ValueType>;
}): Promise<ValueType> {
  const { definition, scope, entitiesKey, entities, overrides, produce } = args;

  const cachedValue = args.cachedValue;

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
    args.capture?.({ reason: 'OVERRIDE' });
    if (cachedValue !== undefined) {
      return (await cachedValue) as ValueType;
    }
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
      validateDecision(definition, value);
      return value;
    })
    .then<ValueType, ValueType>(
      (value) => {
        if (value !== undefined) {
          return value;
        }
        args.capture?.({
          reason: 'ERROR',
          errorCode: 'TYPE_MISMATCH',
          errorMessage: 'Missing value',
        });
        if (definition.defaultValue !== undefined) {
          setSpanAttribute('method', 'fallback');
          return definition.defaultValue;
        }
        throw new Error(
          `flags: Flag "${definition.key}" must have a defaultValue or a decide function that returns a value`,
        );
      },
      (error: Error) => {
        return recoverDecision(definition, error, args.capture);
      },
    );

  // A detailed read after a value-only read needs metadata. Preserve
  // the first value and avoid a second SDK report.
  if (cachedValue !== undefined) {
    return decisionPromise;
  }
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

type Capture = (details: Partial<ResolutionDetails<unknown>>) => void;

type ReadProvider = () => Promise<ResolutionDetails<unknown>> | undefined;
type ProviderBatches = Map<Provider, ReturnType<typeof providerBatch>>;

function batchesFor(
  providers: Map<ResolvedEntities<unknown>, ProviderBatches>,
  resolved: ResolvedEntities<unknown>,
) {
  let group = providers.get(resolved);
  if (!group) {
    group = new Map();
    providers.set(resolved, group);
  }
  return group;
}

// Keep batch state private to the call options created by evaluate().
type Batch = {
  scope: RequestScope;
  overrides: Record<string, unknown> | null;
  contexts: Map<unknown, Promise<ResolvedEntities<unknown>>>;
  providers: Map<ResolvedEntities<unknown>, ProviderBatches>;
};
type BulkFlag = {
  definition: FlagInfo<unknown> & { source: AnySource };
  type: SourceFlagType;
};

const bulkFlags = new WeakMap<object, BulkFlag>();

export function registerBulkFlag(
  flag: object,
  definition: BulkFlag['definition'],
  type: SourceFlagType,
) {
  bulkFlags.set(flag, { definition, type });
}

const batches = new WeakMap<object, Batch>();

// Only join reads that are already waiting on the same request context.
// Remove the group before any provider runs: later reads cannot join a
// provider call that has already started.
type PendingReads = {
  context: Promise<ResolvedEntities<unknown>>;
  first: Provider;
  counts?: Map<Provider, number>;
  providers?: ProviderBatches;
};
const pendingReads = new WeakMap<RequestScope, Map<unknown, PendingReads>>();

/** Both call forms use the same request, targeting and decision pipeline. */
export function getRun<V, E>(
  definition: ResolvedFlagDeclaration<V, E>,
  createDecide: (
    capture?: Capture,
    readProvider?: ReadProvider,
  ) => Decide<V, E>,
  bulkType?: SourceFlagType,
  hasResolver = false,
) {
  const decide = createDecide();
  let cache:
    | WeakMap<RequestScope, Map<string, Promise<FlagDetails<V>>>>
    | undefined;

  async function run(options: FlagCallOptions<unknown>): Promise<V>;
  async function run(
    options: FlagCallOptions<unknown>,
    detailed: true,
  ): Promise<FlagDetails<V>>;
  async function run(
    options: FlagCallOptions<unknown>,
    detailed = false,
  ): Promise<V | FlagDetails<V>> {
    if (
      options.input !== undefined &&
      options.evaluationContext !== undefined
    ) {
      throw new TypeError('Use input or evaluationContext');
    }
    const batch = batches.get(options);
    const requestScope = batch ? batch.scope : await scopeOf(options.request);
    const scope = options.ignoreOverrides
      ? directScope(requestScope)
      : requestScope;
    let overrides: Batch['overrides'];
    let resolved: ResolvedEntities<E>;
    let reads: PendingReads | undefined;
    if (batch) {
      overrides = batch.overrides;
      const key =
        options.evaluationContext === undefined
          ? definition.source.getEvaluationContext
          : undefined;
      let context = batch.contexts.get(key);
      if (!context) {
        context = resolveEntities(
          definition.source,
          requestScope,
          options.input,
          options.evaluationContext,
        );
        batch.contexts.set(key, context);
      }
      resolved = (await context) as ResolvedEntities<E>;
    } else {
      overrides = options.ignoreOverrides ? null : await scope.overrides();
      const source = definition.source;
      const provider = source.provider;
      if (
        !detailed &&
        bulkType &&
        options.input === undefined &&
        options.evaluationContext === undefined &&
        typeof provider.experimental_resolveBulkEvaluation === 'function' &&
        !hasOverride(overrides, definition.key)
      ) {
        let groups = pendingReads.get(scope);
        if (!groups) {
          groups = new Map();
          pendingReads.set(scope, groups);
        }
        const key = source.getEvaluationContext;
        reads = groups.get(key);
        if (!reads) {
          reads = {
            context: resolveEntities(
              source,
              requestScope,
              undefined,
              undefined,
            ),
            first: provider,
          };
          groups.set(key, reads);
        } else {
          // Avoid allocating provider maps for an isolated read.
          reads.counts ??= new Map([[reads.first, 1]]);
          reads.counts.set(provider, (reads.counts.get(provider) ?? 0) + 1);
        }
        try {
          resolved = (await reads.context) as ResolvedEntities<E>;
        } finally {
          if (groups.get(key) === reads) {
            groups.delete(key);
          }
        }
      } else {
        resolved = await resolveEntities<E>(
          source,
          requestScope,
          options.input,
          options.evaluationContext,
        );
      }
    }
    const { entities, entitiesKey, contextError } = resolved;
    const cached = scope.value(definition.key, entitiesKey);
    if (!detailed && cached) {
      setSpanAttribute('method', 'cached');
      return cached as Promise<V>;
    }
    let providers: ProviderBatches | undefined;
    if (batch && bulkType && !contextError) {
      providers = batchesFor(batch.providers, resolved);
    } else if (
      reads &&
      !contextError &&
      (reads.counts?.get(definition.source.provider) ?? 0) > 1
    ) {
      providers = reads.providers ??= new Map();
    }
    const provider = definition.source.provider;
    if (
      providers &&
      bulkType &&
      typeof provider.experimental_resolveBulkEvaluation === 'function'
    ) {
      if (hasResolver) {
        return evaluate(undefined, () => {
          return getProviderBatch(providers, provider, entities).details({
            key: definition.key,
            type: bulkType,
            defaultValue: definition.defaultValue,
            providerOptions: definition.providerOptions,
          });
        });
      }
      if (hasOverride(overrides, definition.key)) {
        const problem = definition.validate?.(overrides[definition.key]);
        if (!problem) {
          return evaluate();
        }
        console.warn(`flags: Ignoring the override. ${problem}`);
      }
      return enqueueDecision(
        { definition, type: bulkType },
        providers,
        scope,
        resolved,
        options.ignoreOverrides,
        hasTracer() || !!getLogger(),
      ) as Promise<V>;
    }

    function evaluate(capture?: Capture, readProvider?: ReadProvider) {
      return applyResult({
        definition,
        scope,
        entitiesKey,
        entities,
        overrides,
        cachedValue: cached,
        capture,
        ignoreOverrides: options.ignoreOverrides,
        produce: () => {
          if (contextError) {
            throw contextError.error;
          }
          const resolve =
            capture || readProvider
              ? createDecide(capture, readProvider)
              : decide;
          return resolve({
            headers: requestScope.request.headers,
            cookies: requestScope.request.cookies,
            entities,
          });
        },
      });
    }

    if (!detailed) {
      return evaluate();
    }
    // Only detailed reads retain provider metadata.
    cache ??= new WeakMap();
    let entries = cache.get(scope);
    if (!entries) {
      entries = new Map();
      cache.set(scope, entries);
    }
    const hit = entries.get(entitiesKey);
    if (hit) {
      return hit;
    }
    let resolution: Partial<ResolutionDetails<unknown>> = {};
    const pending = evaluate((result) => {
      resolution = result;
    }).then((value) => ({
      flagKey: definition.key,
      value,
      reason: resolution.reason,
      variant: resolution.variant,
      errorCode: resolution.errorCode,
      errorMessage: resolution.errorMessage,
      flagMetadata: resolution.flagMetadata ?? {},
    }));
    entries.set(entitiesKey, pending);
    return pending;
  }

  function details(options?: FlagRequest | FlagDetailsOptions<unknown>) {
    return run(optionsOf(options), true);
  }
  return { run, details };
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
// Distribute over flag unions before intersecting their context requirements.
type ContextParameter<F> = F extends { source?: Source<infer E, any> }
  ? (context: E) => void
  : (context: unknown) => void;
type Contexts<F> = IntersectParams<ContextParameter<F>>;
type EvaluateArgs<I, E> = undefined extends I
  ? [requestOrOptions?: EvaluateRequest | FlagDetailsOptions<I, E>]
  : [options: FlagDetailsOptions<I, E>];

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
 * batch. Direct flags with the same provider and context share one call
 * when the provider implements experimental_resolveBulkEvaluation.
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
  ...args: EvaluateArgs<EvaluateInput<InputsOfArray<T>>, Contexts<T[number]>>
): Promise<{ [K in keyof T]: BulkValue<T[K]> }>;
export function evaluate<T extends Record<string, AnyFlag>>(
  flags: T,
  ...args: EvaluateArgs<EvaluateInput<InputsOfRecord<T>>, Contexts<T[keyof T]>>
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

function getProviderBatch(
  providers: ProviderBatches,
  provider: Provider,
  entities: unknown,
) {
  let group = providers.get(provider);
  if (!group) {
    group = providerBatch(
      provider,
      provider.experimental_resolveBulkEvaluation!,
      entities,
    );
    providers.set(provider, group);
  }
  return group;
}

function enqueueDecision(
  { definition, type }: BulkFlag,
  providers: ProviderBatches,
  scope: RequestScope,
  { entities, entitiesKey }: ResolvedEntities<unknown>,
  ignoreOverrides?: boolean,
  instrumented = false,
) {
  const provider = definition.source.provider;
  const { enqueue } = getProviderBatch(providers, provider, entities);
  const read = enqueue(
    {
      key: definition.key,
      type,
      defaultValue: definition.defaultValue,
      providerOptions: definition.providerOptions,
    },
    {
      instrumented,
      validate: (value) => validateDecision(definition, value),
      recover: (error) => recoverDecision(definition, error),
      report: (value) => {
        if (!ignoreOverrides && shouldReportValue(definition)) {
          reportValue(definition.key, value);
        }
      },
    },
  );
  scope.setValue(definition.key, entitiesKey, read);
  return read;
}

// Keep one promise per cache miss so concurrent reads can join a pending
// decision. Only the group waits for context and provider initialization.
async function evaluateGroup(
  group: Map<number, BulkFlag>,
  batch: Batch,
  context: Promise<ResolvedEntities<unknown>>,
  scope: RequestScope,
  values: unknown[],
  ignoreOverrides?: boolean,
) {
  // The caller adds all flags synchronously before this continuation runs.
  const resolved = await context;
  const { entitiesKey, contextError } = resolved;
  const providers = batchesFor(batch.providers, resolved);
  const reads: Promise<unknown>[] = [];
  for (const { definition, type } of group.values()) {
    const cached = scope.value(definition.key, entitiesKey);
    if (cached) {
      reads.push(cached);
      continue;
    }
    if (contextError) {
      reads.push(
        applyResult({
          definition,
          scope,
          entitiesKey,
          overrides: null,
          ignoreOverrides,
          produce: () => {
            throw contextError.error;
          },
        }),
      );
      continue;
    }
    reads.push(
      enqueueDecision(
        { definition, type },
        providers,
        scope,
        resolved,
        ignoreOverrides,
      ),
    );
  }
  const results = await Promise.all(reads);
  let position = 0;
  for (const index of group.keys()) {
    values[index] = results[position++];
  }
}

async function evaluateImpl(
  flags: Record<string, AnyFlag> | readonly AnyFlag[],
  {
    request,
    input,
    evaluationContext,
    ignoreOverrides,
  }: FlagCallOptions<unknown>,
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
  const overrides = ignoreOverrides ? null : await scope.overrides();

  return runtime.runInScope(scope, async () => {
    if (input !== undefined && evaluationContext !== undefined) {
      throw new TypeError('Use input or evaluationContext');
    }
    const entries = Object.entries(flags);
    const batch: Batch = {
      scope,
      overrides,
      contexts: new Map(),
      providers: new Map(),
    };
    const values: unknown[] = [];
    const individual = new Map<number, number>();
    const groups = new Map<unknown, Map<number, BulkFlag>>();
    const pending: Promise<unknown>[] = [];
    // The flag wrapper owns per-flag telemetry. Keep it for instrumented
    // requests and for overrides (including provider override reports).
    const fast = !getLogger() && !hasTracer();
    entries.forEach(([, flagFn], index) => {
      const candidate = fast && bulkFlags.get(flagFn);
      if (
        candidate &&
        !hasOverride(overrides, candidate.definition.key) &&
        typeof candidate.definition.source.provider
          .experimental_resolveBulkEvaluation === 'function'
      ) {
        const source = candidate.definition.source;
        const key =
          evaluationContext === undefined
            ? source.getEvaluationContext
            : undefined;
        let group = groups.get(key);
        if (!group) {
          group = new Map();
          groups.set(key, group);
          let context = batch.contexts.get(key);
          if (!context) {
            context = resolveEntities(source, scope, input, evaluationContext);
            batch.contexts.set(key, context);
          }
          pending.push(
            evaluateGroup(
              group,
              batch,
              context,
              ignoreOverrides ? directScope(scope) : scope,
              values,
              ignoreOverrides,
            ),
          );
        }
        group.set(index, candidate);
        return;
      }
      const options = {
        ...(evaluationContext === undefined
          ? { input }
          : { evaluationContext }),
        ignoreOverrides,
      };
      batches.set(options, batch);
      try {
        individual.set(index, pending.length);
        pending.push(
          (flagFn as FlagWithInput<unknown, unknown, unknown>)(options),
        );
      } finally {
        batches.delete(options);
      }
    });
    const resolved = await Promise.all(pending);
    const result: any = Array.isArray(flags) ? new Array(entries.length) : {};
    entries.forEach(([name], i) => {
      const slot = individual.get(i);
      result[name] = slot === undefined ? values[i] : resolved[slot];
    });
    return result;
  });
}
