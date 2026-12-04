import type { EvaluationArgs } from './define-flag';
import { FlagEvaluationError, toEvaluationError } from './errors';
import { isFrameworkSignal } from './lib/framework';
import { logger } from './logger';
import type {
  EvaluationContext,
  Logger,
  Provider,
  ResolutionDetails,
} from './provider-types';
import type { FlagsRequest } from './request';
import { callStep, type RequestScope, runtime, type Step } from './runtime';
import { isSource, type Source, type SourceInput } from './source';
import {
  type FlagOptionObject,
  type FlagType,
  type FlagValue,
  type FlagValueOf,
  hasType,
  placeholderOf,
  resolveMethodOf,
} from './value-types';

/**
 * The reason of a value which an override gives.
 */
export const OVERRIDE_REASON = 'OVERRIDE';

/**
 * The reason of a value which `decide` of an inline flag gives.
 */
export const DECIDE_REASON = 'DECIDE';

/**
 * What the runtime needs to evaluate a flag. A flag returned by `defineFlag`
 * or `source.bindFlag` is a `FlagDefinition`.
 */
export interface FlagDefinition {
  readonly key: string;
  /**
   * The middle step of the chain which creates the evaluation context.
   */
  getEvaluationContext?(
    request: FlagsRequest | undefined,
    context: unknown,
  ): unknown;
  /**
   * Returned when the evaluation fails, after logging the error. If not set,
   * the error is thrown.
   */
  readonly defaultValue?: FlagValue;
  /**
   * The type of the value. The default is `boolean`.
   */
  readonly type?: FlagType;
  /**
   * The known values of the flag, as objects with a value. Other values of
   * the type also go through.
   */
  readonly options?: readonly FlagOptionObject<FlagValue>[];
  /**
   * What the flag is for, e.g. for Flags Explorer.
   */
  readonly description?: string;
  /**
   * A source returned by `defineSource`. An evaluation without it fails.
   */
  readonly source?: Source;
  /**
   * Decides the value of an inline flag, instead of the provider of the
   * source.
   */
  readonly decide?: (
    request: FlagsRequest | undefined,
    context: unknown,
  ) => FlagValue | Promise<FlagValue>;
}

type ResolveMethod = (
  flagKey: string,
  defaultValue: FlagValue,
  context: EvaluationContext,
  logger: Logger,
) => Promise<ResolutionDetails<unknown>>;

/**
 * The options of the call side for an evaluation.
 */
interface CallOptions {
  readonly evaluationContext?: unknown;
}

function typeName(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value;
}

function formatValue(value: FlagValue): string {
  return typeof value === 'object' || typeof value === 'string'
    ? JSON.stringify(value)
    : String(value);
}

/**
 * Evaluates one flag of a source, or several flags in parallel. A flag is
 * evaluated one time for each request and input.
 *
 * @internal
 */
export function evaluateDefinitions(
  flags: FlagDefinition | readonly FlagDefinition[],
  options?: CallOptions,
): Promise<FlagValue | FlagValue[]> {
  if (Array.isArray(flags)) {
    return Promise.all(flags.map((flag) => evaluateFlag(flag, options)));
  }
  return evaluateFlag(flags as FlagDefinition, options);
}

async function evaluateFlag(
  flag: FlagDefinition,
  call: CallOptions | undefined,
): Promise<FlagValue> {
  const scope = await runtime.optionalScope();
  const evaluate = () => evaluateOnce(flag, call, scope);
  if (!scope) {
    return evaluate();
  }
  return scope.evaluate(flag, call?.evaluationContext, evaluate);
}

/**
 * Runs the chain: the call side gives `input` to the flag, the flag to the
 * source, and the source to the provider. A missing step gives its input
 * to the next step as it is.
 */
async function evaluationContext(
  flag: FlagDefinition,
  source: Source,
  input: unknown,
  scope: RequestScope | undefined,
): Promise<EvaluationContext> {
  const run = (step: Step, owner: object, value: unknown) => {
    if (scope) {
      return scope.run(step, owner, value);
    }
    return callStep(step, owner, value, undefined);
  };

  let context = input;
  if (flag.getEvaluationContext) {
    context = await run(flag.getEvaluationContext, flag, context);
  }
  if (source.getEvaluationContext) {
    context = await run(source.getEvaluationContext as Step, source, context);
  }
  return (context ?? {}) as EvaluationContext;
}

async function evaluateOnce(
  flag: FlagDefinition,
  call: CallOptions | undefined,
  scope: RequestScope | undefined,
): Promise<FlagValue> {
  const { key, defaultValue } = flag;
  const type = flag.type ?? 'boolean';
  try {
    return await resolveValue(flag, type, call, scope);
  } catch (error) {
    // A signal of the framework, e.g. a redirect, must reach the framework
    // unchanged
    if (isFrameworkSignal(error)) {
      throw error;
    }
    const evaluationError = toEvaluationError(key, error);
    if (defaultValue === undefined) {
      throw evaluationError;
    }
    // One line for each evaluation, so that a broken flag does not fill the
    // logs
    logger.error(
      `${evaluationError.message.replace(/\.$/, '')}. Returned the default value: ${formatValue(defaultValue)}.`,
    );
    logger.debug(evaluationError);
    return defaultValue;
  }
}

async function resolveValue(
  flag: FlagDefinition,
  type: FlagType,
  call: CallOptions | undefined,
  scope: RequestScope | undefined,
): Promise<FlagValue> {
  const { key, source } = flag;
  if (source === undefined) {
    throw new Error(
      `flags: Flag "${key}" has no source. Declare it with source.bindFlag(key).`,
    );
  }
  if (!isSource(source)) {
    throw new Error(
      `flags: The source of flag "${key}" must be returned by defineSource.`,
    );
  }

  // An override skips the provider and its initialization
  const overrides = scope ? await scope.overrides() : null;
  if (overrides && Object.hasOwn(overrides, key)) {
    const override = overrides[key];
    if (hasType(override, type)) {
      return override as FlagValue;
    }
    logger.warn(
      `flags: The override of flag "${key}" was ignored, because it is not a ${type}.`,
    );
  }

  const { decide } = flag;
  if (decide) {
    // decide receives the context of the call side as it is, not the
    // context for a provider
    const value = await decide(scope?.request, call?.evaluationContext);
    return checkValue(key, type, { value, reason: DECIDE_REASON });
  }

  const { provider } = source;
  const resolve = resolveMethod(key, provider, type);
  const initialization = runtime.initializeProvider(provider);
  // It is awaited below. An early error must not make it unhandled.
  initialization.catch(() => {});
  const context = await evaluationContext(
    flag,
    source,
    call?.evaluationContext,
    scope,
  );
  await initialization;
  // OpenFeature requires a default of the correct type, and providers
  // examine it. Without one, the SDK passes a placeholder.
  const resolution = await resolve.call(
    provider,
    key,
    flag.defaultValue ?? placeholderOf(type),
    context,
    logger,
  );
  return checkValue(key, type, resolution);
}

function resolveMethod(
  key: string,
  provider: Provider,
  type: FlagType,
): ResolveMethod {
  const resolve = provider[resolveMethodOf[type]] as ResolveMethod | undefined;
  if (!resolve) {
    throw new FlagEvaluationError(
      key,
      'GENERAL',
      `The provider "${provider.metadata.name}" does not support ${type} flags.`,
    );
  }
  return resolve;
}

/**
 * Checks the result of a provider or of `decide`. A value which is not one
 * of the options goes through: the system can add a variant after the
 * deployment, and options are only for tools.
 */
function checkValue(
  key: string,
  type: FlagType,
  resolution: ResolutionDetails<unknown>,
): FlagValue {
  if (resolution.errorCode) {
    throw new FlagEvaluationError(
      key,
      resolution.errorCode,
      resolution.errorMessage ?? resolution.errorCode,
    );
  }
  if (resolution.reason === 'ERROR') {
    throw new FlagEvaluationError(
      key,
      'GENERAL',
      resolution.errorMessage ?? 'The provider reported an error.',
    );
  }
  if (!hasType(resolution.value, type)) {
    throw new FlagEvaluationError(
      key,
      'TYPE_MISMATCH',
      `Expected a ${type}, got ${typeName(resolution.value)}`,
    );
  }
  return resolution.value as FlagValue;
}

type UnionToIntersection<U> = (
  U extends unknown
    ? (value: U) => void
    : never
) extends (value: infer I) => void
  ? I
  : never;

/**
 * The evaluation context which the call side gives to a flag. It is the type
 * of `context` of `getEvaluationContext` of the flag. If the flag has none,
 * it is the type of the source.
 */
export type FlagEvaluationContext<F extends FlagDefinition> = F extends {
  getEvaluationContext?(
    request: FlagsRequest | undefined,
    context: infer In,
  ): unknown;
}
  ? unknown extends In
    ? SourceInput<SourceOf<F>>
    : In
  : SourceInput<SourceOf<F>>;

/**
 * The source of a flag.
 */
type SourceOf<F extends FlagDefinition> = F extends {
  readonly source: infer C extends Source;
}
  ? C
  : Source;

/**
 * The evaluation context which `evaluate` accepts for a list of flags.
 *
 * The call side gives the same object to each flag. Thus, it must be valid
 * for each flag: it is the overlap (intersection) of their evaluation
 * contexts.
 */
export type EvaluateContext<F extends readonly FlagDefinition[]> =
  F extends readonly []
    ? undefined
    : UnionToIntersection<
          F[number] extends infer G
            ? G extends FlagDefinition
              ? { context: FlagEvaluationContext<G> }
              : never
            : never
        > extends { context: infer C }
      ? C
      : never;

/**
 * The value of a flag: the value of a flag of `defineFlag`, or the value of
 * the `type` of a plain definition.
 */
export type FlagValueOfFlag<F> = F extends (
  ...args: never[]
) => Promise<infer V>
  ? V
  : F extends { readonly type: infer T extends FlagType }
    ? FlagValueOf<T>
    : boolean;

/**
 * The values of a list of flags, in the order of the list.
 */
export type EvaluateResults<F extends readonly FlagDefinition[]> = {
  -readonly [K in keyof F]: FlagValueOfFlag<F[K]>;
};

export interface Evaluate {
  /**
   * Evaluates one flag.
   */
  <const F extends FlagDefinition>(
    flag: F,
    ...args: EvaluationArgs<FlagEvaluationContext<F>>
  ): Promise<FlagValueOfFlag<F>>;
  /**
   * Evaluates several flags. Returns their values in the order of `flags`.
   */
  <const F extends readonly FlagDefinition[]>(
    flags: F,
    ...args: EvaluationArgs<EvaluateContext<F>>
  ): Promise<EvaluateResults<F>>;
}

/**
 * Evaluates one flag or several flags.
 *
 * `evaluationContext` is the first input of the chain which creates the
 * evaluation context of each flag: it goes to `getEvaluationContext` of the
 * flag, then of the source, and then to the provider. For several flags,
 * each flag receives the same object, so each step runs once per request for
 * all of them.
 *
 * Each flag which fails returns its `defaultValue`, after logging the error.
 * If a flag without `defaultValue` fails, the call rejects with its
 * `FlagEvaluationError`.
 *
 * @internal Exported as `evaluate` when the `flag` function of v4 is removed.
 *
 * @example
 * ```ts
 * const [showBanner, newCheckout] = await evaluate([showBannerFlag, newCheckoutFlag]);
 * const enabled = await evaluate(teamFlag, { evaluationContext: { teamId: 'team-1' } });
 * ```
 */
export const evaluateFlags: Evaluate = ((
  flags: FlagDefinition | readonly FlagDefinition[],
  options?: CallOptions,
) => evaluateDefinitions(flags, options)) as Evaluate;
