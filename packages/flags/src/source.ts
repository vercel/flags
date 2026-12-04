import { inputKey } from './lib/input-key';
import type { FlagsRequest } from './request';
import type { RequestScope } from './runtime';
import type { Adapter } from './types';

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
 *   adapter,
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
   * `undefined`. It can also carry settings for the adapter, which
   * `getEvaluationContext` puts into the evaluation context.
   */
  readonly input: Input;
}

/**
 * Creates the evaluation context of a source from the request and the input
 * of the call. The adapter of the source receives the evaluation context as
 * `entities`.
 */
export type GetEvaluationContext<EvaluationContext, Input = undefined> = (
  params: GetEvaluationContextParams<Input>,
) => EvaluationContext | undefined | PromiseLike<EvaluationContext | undefined>;

/**
 * The adapter of a source. The source creates the entities, so the adapter
 * must accept the evaluation context in `decide`, and its own `identify` is
 * not used.
 */
export type SourceAdapter<EvaluationContext> = Omit<
  Adapter<any, EvaluationContext>,
  'identify'
> & {
  identify?: unknown;
};

/**
 * The options of `defineSource`.
 */
export interface SourceOptions<EvaluationContext, Input = undefined> {
  /**
   * The adapter which evaluates the flags of the source, or a function
   * without arguments which returns it, e.g. `vercelAdapter`.
   */
  adapter:
    | SourceAdapter<NoInfer<EvaluationContext>>
    | (() => SourceAdapter<NoInfer<EvaluationContext>>);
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
}

/**
 * A source of flags: an adapter, and the function which creates the
 * evaluation context for it. Create it with `defineSource`, and pass it to
 * `flag({ key, source })`.
 */
export interface Source<EvaluationContext = any, Input = undefined> {
  readonly adapter: Adapter<any, EvaluationContext>;
  readonly getEvaluationContext:
    | GetEvaluationContext<EvaluationContext, Input>
    | undefined;
}

/**
 * Any source, whatever its evaluation context and input.
 */
export type AnySource = Source<any, any>;

/**
 * A source module, e.g. `flags/sources/shop.ts`: it exports the `adapter`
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
 * Defines a source: the adapter which evaluates its flags, and the function
 * which creates the evaluation context for that adapter.
 *
 * @example
 * ```ts
 * import { defineSource, flag } from 'flags';
 * import { vercelAdapter } from '@flags-sdk/vercel';
 *
 * export const shop = defineSource({
 *   adapter: vercelAdapter(),
 *   getEvaluationContext: ({ request }) => ({
 *     user: { id: request.cookies.get('user-id')?.value },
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
  options: SourceOptions<EvaluationContext, Input>,
): Source<EvaluationContext, Input> {
  if (typeof options !== 'object' || options === null) {
    throw new TypeError('flags: defineSource() needs an options object.');
  }
  const adapter =
    typeof options.adapter === 'function' ? options.adapter() : options.adapter;
  if (typeof adapter !== 'object' || adapter === null) {
    throw new TypeError('flags: A source needs an adapter.');
  }
  if (typeof adapter.decide !== 'function') {
    throw new TypeError(
      'flags: The adapter of a source must have a "decide" method.',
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

  const source = {
    adapter: adapter as Adapter<any, EvaluationContext>,
    getEvaluationContext,
  };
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
 * Whether a value has the shape of a source module: an object with an
 * `adapter`.
 */
function isSourceModule(value: unknown): value is SourceModule<any, any> {
  return typeof value === 'object' && value !== null && 'adapter' in value;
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

// The source of each source module, by its adapter and its
// getEvaluationContext. By the exports and not by the module namespace,
// because a bundler can wrap the namespace in a new object. Shared by all
// copies of the package in one process.
const sourcesKey = Symbol.for('flags.v5.sourceModules');
const sourcesStore = globalThis as unknown as Record<
  symbol,
  WeakMap<object, Map<unknown, AnySource>> | undefined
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
  const { adapter, getEvaluationContext } = exports;
  if (
    (typeof adapter !== 'object' && typeof adapter !== 'function') ||
    adapter === null
  ) {
    throw new TypeError(
      'flags: The export "adapter" of a source module must be an adapter.',
    );
  }
  let byContext = sourcesOfModules.get(adapter);
  if (!byContext) {
    byContext = new Map();
    sourcesOfModules.set(adapter, byContext);
  }
  let source = byContext.get(getEvaluationContext);
  if (!source) {
    source = defineSource({ adapter, getEvaluationContext });
    byContext.set(getEvaluationContext, source);
  }
  return source;
}

/**
 * The evaluation context of a source for a request and an input. The SDK
 * calls `getEvaluationContext` one time for each request, source and input,
 * and all flags of the source share the result, also a failure.
 *
 * @internal
 */
export function evaluationContextOf(
  source: AnySource,
  scope: RequestScope,
  input: unknown,
): Promise<unknown> {
  return scope.evaluationContext(source, inputKey(input), () => {
    const { getEvaluationContext } = source;
    if (!getEvaluationContext) {
      return undefined;
    }
    return getEvaluationContext({ request: scope.request, input });
  });
}
