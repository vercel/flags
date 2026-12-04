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
