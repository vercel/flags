/**
 * Evaluates a flag of a source with the OpenFeature provider of the source.
 */

import { FlagEvaluationError } from './errors';
import { type FlagType, hasFlagType } from './lib/flag-type';
import type {
  EvaluationContext,
  Logger,
  OpenFeatureContext,
  Provider,
  ResolutionDetails,
} from './provider-types';
import { measurePhase, observeInitialization } from './timings';

/** The type of the values of a flag of a source */
export type SourceFlagType = FlagType;

export { hasFlagType };

/**
 * The logger which providers receive. As the default logger of OpenFeature,
 * it writes errors and warnings to the console, and ignores the rest.
 */
const logger: Logger = {
  error: (...args) => console.error(...args),
  warn: (...args) => console.warn(...args),
  info: () => {},
  debug: () => {},
};

const METHODS = {
  boolean: 'resolveBooleanEvaluation',
  string: 'resolveStringEvaluation',
  number: 'resolveNumberEvaluation',
  // The object evaluation of OpenFeature resolves any JSON value
  json: 'resolveObjectEvaluation',
} as const;

/**
 * The default value for the provider when the flag has none. The SDK does
 * not return it: a failed evaluation without a defaultValue throws.
 */
const PLACEHOLDERS = {
  boolean: false,
  string: '',
  number: 0,
  json: null,
} as const;

/**
 * The evaluation context for a provider, from the result of
 * `getEvaluationContext`: the same data, without the `undefined` values,
 * which an OpenFeature context can not have. A property whose value is
 * `undefined` is left out, and an `undefined` in an array becomes `null`, as
 * in JSON. Without a context, it is `{}`.
 *
 * @internal
 */
export function toOpenFeatureContext<C>(
  value: C,
): OpenFeatureContext<C> & EvaluationContext {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {} as OpenFeatureContext<C> & EvaluationContext;
  }
  return omitUndefined(value) as OpenFeatureContext<C> & EvaluationContext;
}

function omitUndefined(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) =>
      item === undefined ? null : omitUndefined(item),
    );
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  // Only plain objects. A Date stays, and so does an instance of a class.
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) {
      result[key] = omitUndefined(item);
    }
  }
  return result;
}

// The initialization of each provider. Shared by all copies of the package
// in one process, as the providers are.
const key = Symbol.for('flags.v5.providerInitializations');
const store = globalThis as unknown as Record<
  symbol,
  WeakMap<Provider, Promise<void>> | undefined
>;
store[key] ??= new WeakMap();
const initializations = store[key];
const pendingKey = Symbol.for('flags.v5.pendingInitializations');
const pendingStore = globalThis as unknown as Record<
  symbol,
  WeakSet<Provider> | undefined
>;
pendingStore[pendingKey] ??= new WeakSet<Provider>();
const pending = pendingStore[pendingKey];

function isFatal(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'PROVIDER_FATAL'
  );
}

/**
 * Initializes a provider one time. Concurrent calls share one call of
 * `initialize`. After a failure, the next call tries again, except after an
 * error with the code `PROVIDER_FATAL`.
 *
 * @internal
 */
export function initializeProvider(
  provider: Provider,
  context: EvaluationContext,
): Promise<void> {
  if (!provider.initialize) {
    return Promise.resolve();
  }
  let initialization = initializations.get(provider);
  if (!initialization) {
    pending.add(provider);
    initialization = Promise.resolve()
      .then(() => provider.initialize?.(context))
      .then(
        () => {
          pending.delete(provider);
        },
        (error: unknown) => {
          pending.delete(provider);
          if (!isFatal(error)) {
            initializations.delete(provider);
          }
          throw error;
        },
      );
    initializations.set(provider, initialization);
  }
  if (pending.has(provider)) {
    observeInitialization(initialization);
  }
  return initialization;
}

/**
 * Evaluates a flag with a provider, and returns its value. Throws a
 * `FlagEvaluationError` when the provider fails, returns an error code, or
 * returns a value of another type. The SDK then returns the defaultValue of
 * the flag, or throws if the flag has none.
 *
 * @internal
 */
export async function resolveWithProvider(options: {
  readonly capture?: (details: ResolutionDetails<unknown>) => void;
  readonly provider: Provider;
  readonly providerOptions?: Readonly<Record<string, unknown>>;
  readonly flagKey: string;
  readonly type: SourceFlagType;
  readonly defaultValue: unknown;
  readonly context: unknown;
}): Promise<unknown> {
  const { provider, flagKey, type } = options;
  const context = toOpenFeatureContext(options.context);
  const method = provider[METHODS[type]] as
    | ((
        flagKey: string,
        defaultValue: unknown,
        context: EvaluationContext,
        logger: Logger,
        providerOptions?: Readonly<Record<string, unknown>>,
      ) => Promise<ResolutionDetails<unknown>> | ResolutionDetails<unknown>)
    | undefined;
  if (typeof method !== 'function') {
    throw new FlagEvaluationError(
      flagKey,
      'GENERAL',
      `The provider "${provider.metadata?.name}" has no ${METHODS[type]}, so it can not evaluate flags of the type ${type}.`,
    );
  }
  await initializeProvider(provider, context);
  const defaultValue =
    options.defaultValue === undefined
      ? PLACEHOLDERS[type]
      : options.defaultValue;
  const { providerOptions } = options;
  const details = await measurePhase('evaluate', () =>
    method.call(
      provider,
      flagKey,
      defaultValue,
      context,
      logger,
      ...(providerOptions ? ([providerOptions] as const) : ([] as const)),
    ),
  );
  const value = checkedValue(flagKey, type, details);
  options.capture?.(details);
  return value;
}

function checkedValue(
  flagKey: string,
  type: SourceFlagType,
  details: ResolutionDetails<unknown>,
) {
  if (details.errorCode) {
    throw new FlagEvaluationError(
      flagKey,
      details.errorCode,
      details.errorMessage || details.errorCode,
    );
  }
  if (!hasFlagType(details.value, type)) {
    throw new FlagEvaluationError(
      flagKey,
      'TYPE_MISMATCH',
      `The provider returned ${JSON.stringify(details.value)}, but the flag has the type ${type}.`,
    );
  }
  return details.value;
}

type BulkMethod = NonNullable<Provider['experimental_resolveBulkEvaluation']>;
type Item = Parameters<BulkMethod>[0][number];

// All callers waiting on the same context resume together. Collect their
// cache misses before starting one provider call in the next microtask.
export function providerBatch(
  provider: Provider,
  method: BulkMethod,
  entities: unknown,
) {
  const items: Item[] = [];
  let dispatched = false;
  type Results = Awaited<ReturnType<BulkMethod>>;
  const readers: Array<(read: () => Results) => void> = [];
  // Run all result handlers in the same microtask. Each cache entry still
  // needs its own promise, since a sibling may fail or be read separately.
  function finish(read: () => Results) {
    for (const reader of readers) {
      reader(read);
    }
  }
  void Promise.resolve()
    .then(async () => {
      // Close before initialization: it can reject before the provider runs.
      dispatched = true;
      const context = toOpenFeatureContext(entities);
      if (provider.initialize) {
        await initializeProvider(provider, context);
      }
      return measurePhase('evaluate', () =>
        method.call(provider, items, context, logger),
      );
    })
    .then(
      (results) => finish(() => results),
      (error) =>
        finish(() => {
          throw error;
        }),
    );

  function add(item: Item) {
    const index = items.length;
    items.push({
      ...item,
      defaultValue:
        item.defaultValue === undefined
          ? PLACEHOLDERS[item.type]
          : item.defaultValue,
    });
    return index;
  }

  function resultAt(read: () => Results, index: number, item: Item) {
    const details = read()[index];
    if (!details) {
      throw new FlagEvaluationError(
        item.key,
        'GENERAL',
        'Missing bulk evaluation result',
      );
    }
    checkedValue(item.key, item.type, details);
    return details;
  }

  // Resolvers need the raw details. Only their final value belongs in
  // the request cache, and they may handle a provider error themselves.
  function details(item: Item) {
    if (dispatched) {
      return undefined;
    }
    const index = add(item);
    return new Promise<() => Results>((resolve) => {
      readers.push(resolve);
    }).then((read) => resultAt(read, index, item));
  }

  function enqueue(
    item: Item,
    handlers: {
      validate(value: unknown): void;
      recover(error: Error): unknown;
      report(value: unknown): void;
      instrumented: boolean;
    },
  ) {
    const index = add(item);
    function decide(read: () => Results) {
      try {
        const value = resultAt(read, index, item).value;
        handlers.validate(value);
        return value;
      } catch (error) {
        return handlers.recover(error as Error);
      }
    }
    function complete(read: () => Results) {
      const value = decide(read);
      handlers.report(value);
      return value;
    }
    if (handlers.instrumented) {
      // Run recovery and reporting in the calling flag's active span and
      // log context, not the context that started the shared provider call.
      return new Promise<() => Results>((resolve) => {
        readers.push(resolve);
      }).then(complete);
    }
    return new Promise<unknown>((resolve, reject) => {
      readers.push((read) => {
        try {
          resolve(complete(read));
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  return { enqueue, details };
}
