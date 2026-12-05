import type { IncomingMessage } from 'node:http';
import type { GetEvaluationContextParams, Source } from './source';
import type { Adapter, FlagDeclaration, FlagOption, JsonValue } from './types';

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
  /**
   * The input for `getEvaluationContext` of the source of the flag.
   */
  input?: InputType;
  /**
   * The request, where the framework gives no current request, e.g. in the
   * Pages Router of Next.js or in routing middleware.
   */
  request?: FlagRequest;
}

/**
 * Metadata on a feature flag function
 */
type FlagMeta<ValueType, EntitiesType, InputType = undefined> = {
  /**
   * The key of the feature flag
   */
  key: FlagDeclaration<ValueType, EntitiesType>['key'];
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
   * This function is called when the feature flag is used (and no override is present) to return a value.
   */
  decide: FlagDeclaration<ValueType, EntitiesType>['decide'];
  /**
   * This function can establish entities which the `decide` function will be called with.
   */
  identify?: FlagDeclaration<ValueType, EntitiesType>['identify'];
  /**
   * The adapter used to evaluate this flag, if any. Exposed so `evaluate()`
   * can group flags that share an `adapterId` and call `adapter.bulkDecide`
   * once per group.
   *
   * Always a resolved adapter instance — if a factory was passed to `flag()`
   * it has already been called.
   */
  adapter?: Adapter<ValueType, EntitiesType>;
  /**
   * The source of the flag, if it has one. See `defineSource`.
   */
  source?: Source<EntitiesType, InputType>;
  /**
   * Flag-level configuration (e.g. `reportValue`).
   */
  config?: FlagDeclaration<ValueType, EntitiesType>['config'];
  /**
   * Evaluates a feature flag with custom entities.
   *
   * Calling .run() bypasses the identify call and uses the provided entities directly.
   */
  run: (options: {
    identify:
      | FlagDeclaration<ValueType, EntitiesType>['identify']
      | EntitiesType;
    request?: FlagRequest;
  }) => Promise<ValueType>;
};

export type AppRouterFlag<ValueType, EntitiesType, InputType = undefined> = {
  (): Promise<ValueType>;
  (options: FlagCallOptions<InputType>): Promise<ValueType>;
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
  options: FlagCallOptions<InputType> & { input: InputType },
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
 * The flag of a source module with a type of values, as
 * `flag({ key, source })` gives it: with the evaluation context and the
 * input of the source. The declaration files of flags files use it.
 *
 * @example
 * ```ts
 * import type * as shop from './flags/sources/shop';
 *
 * export declare const showBanner: FlagOfSource<typeof shop, boolean>;
 * ```
 */
export type FlagOfSource<S, ValueType extends JsonValue> = S extends {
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
