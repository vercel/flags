import { inputKey } from './lib/input-key';
import type { EvaluationContextCheck, Provider } from './provider-types';
import type { FlagsRequest } from './request';
import type { RequestScope } from './runtime';
import { measurePhase } from './timings';
import type { Origin } from './types';

// All copies of the package in one process know the sources of each other,
// e.g. the copies of the layers of Next.js.
const SOURCE = Symbol.for('flags.v5.source');

/**
 * What `getEvaluationContext` of a source receives.
 *
 * @example
 * ```ts
 * // A source whose flags need the slug of the route
 * defineSource({
 *   provider,
 *   getEvaluationContext: ({ input }: GetEvaluationContextParams<{ slug: string }>) => ({
 *     page: { slug: input.slug },
 *   }),
 * });
 * ```
 */
export interface GetEvaluationContextParams<Input = undefined> {
  /**
   * The request of the evaluation, the same shape for each framework.
   */
  readonly request: FlagsRequest;
  /**
   * The input which the call gives, e.g. `flag({ input: { slug } })`, or
   * `undefined`. It can also carry settings for the provider, which
   * `getEvaluationContext` puts into the evaluation context.
   */
  readonly input: Input;
}

/**
 * Creates the evaluation context of a source from the request and the input
 * of the call. The provider of the source receives it, e.g.
 * `{ targetingKey: 'user-1' }`.
 */
export type GetEvaluationContext<EvaluationContext, Input = undefined> = (
  params: GetEvaluationContextParams<Input>,
) => EvaluationContext | undefined | PromiseLike<EvaluationContext | undefined>;

/**
 * The message of the type error for a result of `getEvaluationContext`
 * which is not an evaluation context.
 */
type InvalidEvaluationContext =
  'flags: getEvaluationContext must return an evaluation context: an object whose values are strings, numbers, booleans, null, undefined, dates, arrays or such objects, and no functions or class instances with methods.';

/**
 * Checks the result `C` of `getEvaluationContext`: it keeps its own type,
 * e.g. `{ id: string | undefined }`, but each value must be one of an
 * OpenFeature context or `undefined`. The provider receives the context
 * without the `undefined` values (see `OpenFeatureContext`).
 *
 * A guard of the options instead of a type of the function, so that the
 * type of the result is inferred as before, without literal types.
 *
 * @internal
 */
export type EvaluationContextGuard<C> = [C] extends [EvaluationContextCheck<C>]
  ? unknown
  : { getEvaluationContext: InvalidEvaluationContext };

/**
 * Where the flags of a source are managed, e.g. the URL of the dashboard,
 * or `{ provider: 'vercel', projectId }`. Flags Explorer links to it, and the
 * manifest has it. A function gives the origin of each flag by its key.
 *
 * The origin is public information: do not put credentials into it, e.g. an
 * SDK key, because the manifest of the build stores it.
 */
export type SourceOrigin =
  | string
  | Origin
  | ((flagKey: string) => string | Origin | undefined);

/**
 * The options of `defineSource`.
 */
export interface SourceOptions<EvaluationContext, Input = undefined> {
  /**
   * The OpenFeature provider which evaluates the flags of the source, e.g.
   * `new VercelProvider()` of `@vercel/flags-core/openfeature`.
   */
  provider: Provider;
  /**
   * Creates the evaluation context from the request and the input of the
   * call. The SDK calls it one time for each request and input, and all
   * flags of the source share the result. Without it, the evaluation
   * context is `undefined`.
   *
   * The type of `input` sets the input of the flags of the source. If the
   * input can not be `undefined`, each call of a flag must give it.
   */
  getEvaluationContext?: GetEvaluationContext<EvaluationContext, Input>;
  /**
   * Where the flags of the source are managed, e.g. the URL of the
   * dashboard. A flag with its own `origin` keeps it.
   */
  origin?: SourceOrigin;
}

/**
 * A source of flags: an OpenFeature provider, and the function which
 * creates the evaluation context for it. Create it with a source module or
 * with `defineSource`, and pass it to `flag({ key, source })`.
 */
export interface Source<EvaluationContext = any, Input = undefined> {
  readonly provider: Provider;
  readonly getEvaluationContext:
    | GetEvaluationContext<EvaluationContext, Input>
    | undefined;
  readonly origin: SourceOrigin | undefined;
}

/**
 * Any source, whatever its evaluation context and input.
 */
export type AnySource = Source<any, any>;

/**
 * A source module, e.g. `flags/sources/shop.ts`: it exports the `provider`
 * and, if necessary, `getEvaluationContext`. A flag gets the module
 * namespace as its source:
 *
 * ```ts
 * import * as shop from './flags/sources/shop';
 *
 * export const showBanner = flag({ key: 'show-banner', source: shop });
 * ```
 */
export type SourceModule<EvaluationContext = any, Input = undefined> = Readonly<
  SourceOptions<EvaluationContext, Input>
>;

/**
 * Defines a source: the OpenFeature provider which evaluates its flags, and
 * the function which creates the evaluation context for that provider.
 *
 * @example
 * ```ts
 * import { defineSource, flag } from 'flags';
 * import { VercelProvider } from '@vercel/flags-core/openfeature';
 *
 * export const shop = defineSource({
 *   provider: new VercelProvider(),
 *   getEvaluationContext: ({ request }) => ({
 *     targetingKey: request.cookies.get('user-id')?.value ?? 'anonymous',
 *   }),
 * });
 *
 * export const showBanner = flag({
 *   key: 'show-banner',
 *   source: shop,
 *   defaultValue: false,
 * });
 * ```
 */
export function defineSource<EvaluationContext = undefined, Input = undefined>(
  options: SourceOptions<EvaluationContext, Input> &
    EvaluationContextGuard<EvaluationContext>,
): Source<EvaluationContext, Input> {
  if (typeof options !== 'object' || options === null) {
    throw new TypeError('flags: defineSource() needs an options object.');
  }
  const { provider } = options;
  if (typeof provider !== 'object' || provider === null) {
    throw new TypeError(
      'flags: A source needs an OpenFeature provider, e.g. provider: new VercelProvider().',
    );
  }
  if (typeof provider.resolveBooleanEvaluation !== 'function') {
    throw new TypeError(
      'flags: The provider of a source must be an OpenFeature provider of the server, with resolveBooleanEvaluation.',
    );
  }
  const { getEvaluationContext } = options;
  if (
    getEvaluationContext !== undefined &&
    typeof getEvaluationContext !== 'function'
  ) {
    throw new TypeError(
      'flags: getEvaluationContext of a source must be a function.',
    );
  }

  const { origin } = options;
  if (
    origin !== undefined &&
    typeof origin !== 'string' &&
    typeof origin !== 'function' &&
    (typeof origin !== 'object' || origin === null || Array.isArray(origin))
  ) {
    throw new TypeError(
      'flags: The origin of a source must be a string, an object, or a function of the key of a flag.',
    );
  }

  const source = { provider, getEvaluationContext, origin };
  Object.defineProperty(source, SOURCE, { value: true });
  return Object.freeze(source);
}

/**
 * Whether a value is a source of `defineSource`.
 */
export function isSource(value: unknown): value is AnySource {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<symbol, unknown>)[SOURCE] === true
  );
}

/**
 * Whether a value has the shape of a source module: an object with a
 * `provider`.
 */
function isSourceModule(value: unknown): value is SourceModule<any, any> {
  return typeof value === 'object' && value !== null && 'provider' in value;
}

/**
 * The exports of a source module, from its module namespace.
 *
 * An ES module which imports a CommonJS module gets the namespace
 * `{ default: module.exports, 'module.exports': module.exports }`, when
 * Node.js can not find the names of the exports, e.g. for a source module
 * which `tsx` compiles to CommonJS. Then the exports are in `default`.
 *
 * @internal
 */
export function sourceModuleExports(value: unknown): unknown {
  if (isSourceModule(value) || typeof value !== 'object' || value === null) {
    return value;
  }
  const commonJs = (value as { default?: unknown }).default;
  return isSourceModule(commonJs) ? commonJs : value;
}

// The source of each source module, by its provider, its
// getEvaluationContext and its origin. By the exports and not by the module namespace,
// because a bundler can wrap the namespace in a new object. Shared by all
// copies of the package in one process.
const sourcesKey = Symbol.for('flags.v5.sourceModules');
const sourcesStore = globalThis as unknown as Record<
  symbol,
  WeakMap<object, Map<unknown, Map<unknown, AnySource>>> | undefined
>;
sourcesStore[sourcesKey] ??= new WeakMap();
const sourcesOfModules = sourcesStore[sourcesKey];

/**
 * The source of a value: a source of `defineSource`, or the source of a
 * source module, which is the same object for the same exports. Returns
 * `undefined` for other values, and throws if a source module is not valid.
 *
 * @internal
 */
export function sourceOf(value: unknown): AnySource | undefined {
  if (isSource(value)) {
    return value;
  }
  const exports = sourceModuleExports(value);
  if (!isSourceModule(exports)) {
    return undefined;
  }
  const { provider, getEvaluationContext, origin } = exports;
  if (typeof provider !== 'object' || provider === null) {
    throw new TypeError(
      'flags: The export "provider" of a source module must be an OpenFeature provider, e.g. export const provider = new VercelProvider();',
    );
  }
  let byContext = sourcesOfModules.get(provider);
  if (!byContext) {
    byContext = new Map();
    sourcesOfModules.set(provider, byContext);
  }
  let byOrigin = byContext.get(getEvaluationContext);
  if (!byOrigin) {
    byOrigin = new Map();
    byContext.set(getEvaluationContext, byOrigin);
  }
  let source = byOrigin.get(origin);
  if (!source) {
    source = defineSource({ provider, getEvaluationContext, origin });
    byOrigin.set(origin, source);
  }
  return source;
}

/**
 * The origin of a flag of a source, by the key of the flag.
 *
 * @internal
 */
export function originOfSource(
  source: AnySource,
  flagKey: string,
): string | Origin | undefined {
  const { origin } = source;
  return typeof origin === 'function' ? origin(flagKey) : origin;
}

/**
 * The origin of a source which is the same for each flag, or `undefined`
 * for an origin of each flag (a function).
 *
 * @internal
 */
export function staticOriginOf(source: AnySource): string | Origin | undefined {
  const { origin } = source;
  return typeof origin === 'function' ? undefined : origin;
}

/**
 * The evaluation context of a source for a request and an input. The SDK
 * calls `getEvaluationContext` one time for each request, function and input,
 * and all flags of the source share the result, also a failure.
 *
 * @internal
 */
export function evaluationContextOf(
  source: AnySource,
  scope: RequestScope,
  input: unknown,
): Promise<unknown> {
  return scope.evaluationContext(
    source.getEvaluationContext ?? source,
    inputKey(input),
    () => {
      const { getEvaluationContext } = source;
      if (!getEvaluationContext) {
        return undefined;
      }
      return measurePhase('identify', () =>
        getEvaluationContext({ request: scope.request, input }),
      );
    },
  );
}
