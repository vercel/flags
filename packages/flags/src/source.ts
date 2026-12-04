import { type BindFlagOptions, bindFlagTo, type Flag } from './define-flag';
import type { EvaluationContext, Provider } from './provider-types';
import type { FlagsRequest } from './request';
import { sharedState } from './shared-state';
import type { FlagOptionsOf, FlagType, FlagValueFrom } from './value-types';

/**
 * The fields of the flag project which each supported flag management
 * system (system) expects.
 */
export interface ProjectFieldsBySystem {
  'in-memory': Record<never, never>;
  /**
   * Vercel Flags. Without fields, it uses the platform project of Vercel as
   * its flag project, so the fields come from the environment. Set
   * `projectId`, and `teamId` for a project of a different team, to use the
   * flags of a different project.
   */
  'vercel-flags': { projectId?: string; teamId?: string };
  /**
   * `projectId` is the key of the project in LaunchDarkly, and
   * `environment` the key of its environment.
   */
  launchdarkly: { projectId: string; teamId?: string; environment?: string };
}

/**
 * A flag management system (OpenFeature): the source of truth of the flags,
 * e.g. LaunchDarkly or Vercel Flags. The short form is "system".
 */
export type FlagManagementSystem = keyof ProjectFieldsBySystem;

/**
 * The flag project in a system which a source points to.
 */
export type Project<N extends FlagManagementSystem = FlagManagementSystem> = {
  [K in N]: { system: K } & ProjectFieldsBySystem[K];
}[N];

/**
 * A step in the chain which creates the evaluation context. It receives the
 * current request and the context of the step before. `request` is
 * `undefined` outside of a request.
 *
 * The chain runs from the call side, through the flag, to the source.
 * The result of the source goes to the provider.
 */
export type GetEvaluationContext<In = unknown, Out = EvaluationContext> = (
  request: FlagsRequest | undefined,
  context: In,
) => Out | Promise<Out>;

/**
 * The context which a source accepts from its flags. Without
 * `getEvaluationContext`, the source gives it to the provider as it is.
 */
export type DefaultSourceInput = EvaluationContext | undefined;

export interface SourceOptions<
  P extends Provider,
  N extends FlagManagementSystem,
  C extends EvaluationContext = EvaluationContext,
  In = DefaultSourceInput,
> {
  /**
   * The OpenFeature provider used to evaluate flags.
   */
  provider: P;
  /**
   * The flag project in the flag management system, e.g. for tools such as
   * Flags Explorer. Optional: without it, the flags work the same.
   */
  project?: { system: N } & ProjectFieldsBySystem[N];
  /**
   * The last step of the chain. Receives the current request and the
   * context which the flag creates, and returns the context for the
   * provider. The type of `context` defines what the flags of this source
   * must give. The return type defines what the provider receives.
   *
   * Runs once per request for each input. Plain data is compared by its
   * content, other objects by identity. Outside of a request, it runs on
   * each evaluation, and `request` is `undefined`.
   *
   * @example
   * ```ts
   * getEvaluationContext: async (request, context: { teamId: string }) => ({
   *   team: await loadTeam(context.teamId),
   *   user: request?.headers?.get('x-user') ?? null,
   * }),
   * ```
   */
  getEvaluationContext?(
    request: FlagsRequest | undefined,
    context: In,
  ): C | Promise<C>;
}

/**
 * Connects flags to a flag project in a system, and to the provider which
 * evaluates them.
 *
 * `C` is the context which the provider receives. `In` is the context which
 * the flags of this source must give.
 */
export interface Source<
  P extends Provider = Provider,
  N extends FlagManagementSystem = FlagManagementSystem,
  C extends EvaluationContext = EvaluationContext,
  In = DefaultSourceInput,
> {
  readonly provider: P;
  readonly project?: Project<N>;
  getEvaluationContext?(
    request: FlagsRequest | undefined,
    context: In,
  ): C | Promise<C>;
}

/**
 * Any source, whatever its input. `getEvaluationContext` is a method, so a
 * source with any input fits.
 */
export type AnySource = Source<
  Provider,
  FlagManagementSystem,
  EvaluationContext,
  unknown
>;

/**
 * A source of `defineSource`, with `bindFlag` to declare its flags.
 */
export interface BindableSource<
  P extends Provider = Provider,
  N extends FlagManagementSystem = FlagManagementSystem,
  C extends EvaluationContext = EvaluationContext,
  In = DefaultSourceInput,
> extends Source<P, N, C, In> {
  /**
   * Declares a flag of this source: the provider of the source decides its
   * value. Call the returned function to evaluate it. For an inline flag,
   * use `defineFlag`.
   *
   * @example
   * ```ts
   * export const summerSale = source.bindFlag('summer-sale', {
   *   defaultValue: false, // optional
   * });
   * await summerSale();
   * ```
   */
  bindFlag<
    const K extends string,
    const T extends FlagType = 'boolean',
    const O extends FlagOptionsOf<T> = FlagOptionsOf<T>,
    FlagIn = In,
  >(
    key: K,
    options?: BindFlagOptions<this, FlagIn, T, O>,
  ): Flag<this, K, FlagIn, FlagValueFrom<T, O>>;
}

/**
 * The context which the flags of a source must give.
 */
export type SourceInput<C> =
  C extends Source<Provider, FlagManagementSystem, EvaluationContext, infer In>
    ? In
    : never;

const { sources } = sharedState;

/**
 * Defines a source: an OpenFeature provider, the flag project which it
 * evaluates, and the function which creates its evaluation context.
 *
 * @example
 * ```ts
 * import { defineSource } from 'flags';
 *
 * export const launchdarkly = defineSource({
 *   provider: new LaunchDarklyProvider(sdkKey),
 *   project: { system: 'launchdarkly', projectId: 'shop' },
 *   getEvaluationContext: (request) => ({
 *     targetingKey: request?.cookies?.get('user-id')?.value ?? 'anonymous',
 *   }),
 * });
 *
 * export const summerSale = launchdarkly.bindFlag('summer-sale');
 * ```
 */
export function defineSource<
  P extends Provider,
  N extends FlagManagementSystem,
  C extends EvaluationContext = EvaluationContext,
  In = DefaultSourceInput,
>(options: SourceOptions<P, N, C, In>): BindableSource<P, N, C, In> {
  if (typeof options !== 'object' || options === null) {
    throw new TypeError('flags: defineSource expects options.');
  }
  const { project, provider, getEvaluationContext } = options;
  if (
    typeof provider !== 'object' ||
    provider === null ||
    typeof provider.resolveBooleanEvaluation !== 'function'
  ) {
    throw new TypeError(
      'flags: The provider of a source must be an OpenFeature provider.',
    );
  }
  if (
    getEvaluationContext !== undefined &&
    typeof getEvaluationContext !== 'function'
  ) {
    throw new TypeError(
      'flags: The getEvaluationContext of a source must be a function.',
    );
  }
  const source: BindableSource<P, N, C, In> = Object.freeze({
    provider,
    project:
      project === undefined
        ? undefined
        : (Object.freeze({ ...project }) as unknown as Project<N>),
    getEvaluationContext,
    bindFlag(key: string, flagOptions?: object) {
      return bindFlagTo(source as unknown as AnySource, key, flagOptions);
    },
  }) as BindableSource<P, N, C, In>;
  sources.add(source);
  return source;
}

/**
 * Returns whether the value was returned by `defineSource`.
 *
 * @internal
 */
export function isSource(value: unknown): value is Source {
  return typeof value === 'object' && value !== null && sources.has(value);
}
