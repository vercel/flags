import type { IncomingMessage } from 'node:http';
import type {
  EvaluationContext,
  OpenFeatureContext,
  ResolutionDetails,
} from './provider-types';
import type { GetEvaluationContextParams, Source } from './source';
import type { FlagDeclaration, FlagOption, JsonValue } from './types';

type NextApiRequestCookies = Partial<{
  [key: string]: string;
}>;

/**
 * The Pages Router request shape accepted by `flag(req)` and `evaluate(flags, req)`.
 */
export type PagesRouterRequest = IncomingMessage & {
  cookies: NextApiRequestCookies;
};

/**
 * The request shapes accepted by `flag(req)` and `evaluate(flags, req)` outside
 * of App Router: a Pages Router `IncomingMessage`, or a `NextRequest` / Web
 * `Request` (e.g. from routing middleware).
 */
export type FlagRequest = PagesRouterRequest | Request;

/**
 * The options of a call of a flag, e.g. `flag({ input: { slug } })`.
 */
export interface FlagCallOptions<InputType> {
  evaluationContext?: unknown;
  /**
   * The input for `getEvaluationContext` of the source of the flag.
   */
  input?: InputType;
  /**
   * The request, where the framework gives no current request, e.g. in the
   * Pages Router of Next.js or in routing middleware.
   */
  request?: FlagRequest;
  /** Skip Toolbar overrides for this evaluation only. */
  ignoreOverrides?: boolean;
}

export type FlagDetails<T> = ResolutionDetails<T> & {
  flagKey: string;
  flagMetadata: NonNullable<ResolutionDetails<T>['flagMetadata']>;
};

export type FlagDetailsOptions<I, E = unknown> = Omit<
  FlagCallOptions<I>,
  'input' | 'evaluationContext'
> &
  (
    | ({ evaluationContext?: never } & (undefined extends I
        ? { input?: I }
        : { input: I }))
    | { evaluationContext: E; input?: never }
  );

/**
 * Metadata on a feature flag function
 */
type FlagMeta<ValueType, EntitiesType, InputType = undefined> = {
  /**
   * The key of the feature flag
   */
  key: FlagDeclaration<ValueType, EntitiesType>['key'];
  /** Evaluate on the server and return the value and its resolution details. */
  details(
    ...args: undefined extends InputType
      ? [options?: FlagDetailsOptions<InputType, EntitiesType> | FlagRequest]
      : [options: FlagDetailsOptions<InputType, EntitiesType>]
  ): Promise<FlagDetails<ValueType>>;
  /**
   * An optional defaultValue which will be used when the flag's `decide` function returns undefined or throws an error. Catches async errors too.
   */
  defaultValue?: FlagDeclaration<ValueType, EntitiesType>['defaultValue'];
  /**
   * A URL where this feature flag can be managed. Will show up in Vercel Toolbar.
   */
  origin?: FlagDeclaration<ValueType, EntitiesType>['origin'];
  /**
   * A description of this feature flag. Will show up in Vercel Toolbar.
   */
  description?: FlagDeclaration<ValueType, EntitiesType>['description'];
  /**
   * The type of the values, if the declaration has it.
   */
  type?: FlagDeclaration<ValueType, EntitiesType>['type'];
  /**
   * An array containing available options.
   *
   * * The returend value does not need to be declared in `options`, but it's recommended as all declared options show up in Vercel Toolbar.
   *
   * Value is required, but the label is optional.
   * @example `[{ label: "Off", value: false }, { label: "On", value: true }]`
   *
   * Non-objects like strings can be passed using shorthands which will be used as values without labels.
   * @example `["EUR", "USD"]`
   */
  options?: FlagOption<ValueType>[];
  /**
   * The source of the flag: its OpenFeature provider evaluates the flag.
   */
  source: Source<EntitiesType, InputType>;
  /**
   * `false` if the value of the flag is always one of its options.
   */
  additionalOptions?: FlagDeclaration<
    ValueType,
    EntitiesType
  >['additionalOptions'];
  /**
   * The schema of the values of a `json` flag, if it has one.
   */
  schema?: FlagDeclaration<ValueType, EntitiesType>['schema'];
  /**
   * Flag-level configuration (e.g. `reportValue`).
   */
  config?: FlagDeclaration<ValueType, EntitiesType>['config'];
};

export type AppRouterFlag<ValueType, EntitiesType, InputType = undefined> = {
  (): Promise<ValueType>;
  (options: FlagDetailsOptions<InputType, EntitiesType>): Promise<ValueType>;
} & FlagMeta<ValueType, EntitiesType, InputType>;

export type PagesRouterFlag<ValueType, EntitiesType, InputType = undefined> = {
  (): never;
  (request: FlagRequest): Promise<ValueType>;
} & FlagMeta<ValueType, EntitiesType, InputType>;

export type PrecomputedFlag<ValueType, EntitiesType, InputType = undefined> = {
  (): never;
  (
    groupCode: string,
    groupFlags: readonly Flag<any>[],
    secret?: string,
  ): Promise<ValueType>;
} & FlagMeta<ValueType, EntitiesType, InputType>;

/**
 * A flag whose source needs an input: each call gives it, e.g.
 * `flag({ input: { slug } })`. It can not be precomputed.
 */
export type FlagWithInput<ValueType, EntitiesType, InputType> = ((
  options: FlagDetailsOptions<InputType, EntitiesType>,
) => Promise<ValueType>) &
  FlagMeta<ValueType, EntitiesType, InputType>;

type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * The flag types for an input which is not `any`.
 */
type FlagForInput<ValueType, EntitiesType, InputType> =
  undefined extends InputType
    ?
        | AppRouterFlag<ValueType, EntitiesType, InputType>
        | PagesRouterFlag<ValueType, EntitiesType, InputType>
        | PrecomputedFlag<ValueType, EntitiesType, InputType>
    : FlagWithInput<ValueType, EntitiesType, InputType>;

/**
 * A feature flag function.
 *
 * - Without an input, or with an input which can be `undefined`, the flag
 *   can be called without arguments, with a request, with options, or with
 *   a precomputed code.
 * - With an input which can not be `undefined`, each call gives the input
 *   (see {@link FlagWithInput}).
 * - `Flag<V, E, any>` is any of these.
 */
export type Flag<
  ValueType extends JsonValue,
  EntitiesType = any,
  InputType = undefined,
> =
  IsAny<InputType> extends true
    ?
        | FlagForInput<ValueType, EntitiesType, undefined>
        | FlagWithInput<ValueType, EntitiesType, any>
    : FlagForInput<ValueType, EntitiesType, InputType>;

/**
 * Any flag, whatever its value, entities and input.
 */
export type AnyFlag = Flag<any, any, any>;

/**
 * The type of the value of a flag, e.g. for a flag of a flags file with
 * `additionalOptions: false`. So code needs no own type for the values of a
 * flag.
 *
 * @example
 * ```ts
 * import type { FlagValue } from 'flags';
 * import type { checkoutLayout } from './checkout.flags';
 *
 * type CheckoutLayout = FlagValue<typeof checkoutLayout>;
 * // "control" | "express"
 * ```
 */
export type FlagValue<F> = F extends { defaultValue?: infer V }
  ? Exclude<V, undefined>
  : never;

/**
 * The flag of a source module with a type of values, as
 * `flag({ key, source })` gives it: with the evaluation context and the
 * input of the source. The declaration files of flags files use it, with
 * the key of each flag as a literal type.
 *
 * @example
 * ```ts
 * import type * as shop from './flags/sources/shop';
 *
 * export declare const showBanner: FlagOfSource<typeof shop, boolean, "show-banner">;
 * ```
 */
export type FlagOfSource<
  S,
  ValueType extends JsonValue,
  Key extends string = string,
> = string extends Key
  ? FlagOfSourceModule<S, ValueType>
  : FlagOfSourceModule<S, ValueType> & {
      /**
       * The key of the flag, as a literal type, e.g. for the resolvers of
       * TypedInMemoryProvider
       */
      readonly key: Key;
      /** Only a type, for the resolvers of TypedInMemoryProvider */
      readonly [providerContext]?: ProviderContextOf<S>;
    };

/**
 * The key of a property which only exists in types: the evaluation context
 * which the provider of the source of a flag receives. `TypedInMemoryProvider`
 * types the context of its resolvers with it.
 *
 * @internal
 */
export declare const providerContext: unique symbol;

/**
 * The evaluation context which the provider of a source module receives:
 * the result of `getEvaluationContext` without `undefined` values. When
 * `getEvaluationContext` can return `undefined`, the provider gets `{}`, so
 * each property is optional.
 */
type ProviderContextOf<S> = S extends {
  readonly getEvaluationContext: (...args: any[]) => infer Result;
}
  ? ProviderContextOfResult<Awaited<Result>>
  : EvaluationContext;

/** @internal */
export type ProviderContextOfResult<C> = unknown extends C
  ? EvaluationContext
  : undefined extends C
    ? Partial<OpenFeatureContext<Exclude<C, undefined>>>
    : OpenFeatureContext<C>;

type FlagOfSourceModule<S, ValueType extends JsonValue> = S extends {
  readonly getEvaluationContext: (...args: any[]) => infer Result;
}
  ? Flag<
      ValueType,
      Exclude<Awaited<Result>, undefined>,
      InputOfGetEvaluationContext<S['getEvaluationContext']>
    >
  : // A source without getEvaluationContext has no input
    Flag<ValueType, any, undefined>;

/** The input of getEvaluationContext which has a parameter */
type InputOfParams<F> = F extends (
  params: GetEvaluationContextParams<infer InputType>,
) => unknown
  ? InputType
  : undefined;

/**
 * The input of a getEvaluationContext of a source module, as `flag()`
 * infers it: `undefined` for a function without a parameter, for which
 * `infer` would give `unknown`, i.e. any input.
 */
type InputOfGetEvaluationContext<F> = F extends () => unknown
  ? undefined
  : InputOfParams<F>;
