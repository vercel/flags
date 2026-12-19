/**
 * The types of OpenFeature providers, as the Flags SDK uses them. They are
 * structural: a provider of the OpenFeature server SDK fits them, e.g.
 * `new VercelProvider()` of `@vercel/flags-core/openfeature`, and the SDK
 * has no dependency on `@openfeature/server-sdk`.
 */

/** A primitive value of an evaluation context */
export type PrimitiveValue = null | boolean | string | number;

/** A value of an evaluation context */
export type EvaluationContextValue =
  | PrimitiveValue
  | Date
  | { [key: string]: EvaluationContextValue }
  | EvaluationContextValue[];

/**
 * The evaluation context which a provider receives, e.g.
 * `{ targetingKey: 'user-1', plan: 'pro' }`.
 */
export type EvaluationContext = {
  targetingKey?: string;
} & Record<string, EvaluationContextValue>;

/**
 * The values which `getEvaluationContext` can return: those of an
 * OpenFeature context, and `undefined`, e.g. `{ id: cookie?.value }`. A
 * function, or an object with methods (e.g. a `Map`), is a type error.
 */
type CheckValue<V> = V extends PrimitiveValue | Date | undefined
  ? V
  : CheckComposite<V>;
type CheckComposite<V> = V extends readonly (infer U)[]
  ? readonly CheckValue<U>[]
  : CheckObject<V>;
type CheckObject<V> = V extends (...args: any[]) => any
  ? never
  : CheckProperties<V>;
type CheckProperties<V> = V extends object
  ? { [K in keyof V]: CheckValue<V[K]> }
  : never;

/**
 * The type which the result of `getEvaluationContext` must fit: the same
 * type, with each value checked by `CheckValue`.
 *
 * @internal
 */
export type EvaluationContextCheck<C> = C extends undefined
  ? undefined
  : CheckObject<C>;

type MapValue<V> = V extends PrimitiveValue | Date ? V : MapComposite<V>;
type MapComposite<V> = V extends readonly (infer U)[]
  ? MapArrayItem<U>[]
  : OpenFeatureContext<V>;
type MapArrayItem<U> = undefined extends U
  ? MapValue<Exclude<U, undefined>> | null
  : MapValue<U>;
type UndefinedKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? K : never;
}[keyof T];

/**
 * The evaluation context which a provider receives for the result `C` of
 * `getEvaluationContext`: the same data without the `undefined` values,
 * which an OpenFeature context can not have. A property which can be
 * `undefined` is optional, and an `undefined` in an array is `null`, as the
 * SDK does it at runtime.
 *
 * @example
 * ```ts
 * // { id: string | undefined; plan: string } gives { id?: string; plan: string }
 * type ForProvider = OpenFeatureContext<{ id: string | undefined; plan: string }>;
 * ```
 */
export type OpenFeatureContext<C> = {
  [K in Exclude<keyof C, UndefinedKeys<C>>]: MapValue<C[K]>;
} & { [K in UndefinedKeys<C>]?: MapValue<Exclude<C[K], undefined>> };

/** The logger which a provider receives */
export interface Logger {
  error(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  info(...args: unknown[]): void;
  debug(...args: unknown[]): void;
}

/** The result of an evaluation of a provider */
export interface ResolutionDetails<T> {
  value: T;
  variant?: string;
  reason?: string;
  /** An OpenFeature error code, e.g. `FLAG_NOT_FOUND`, if it failed */
  errorCode?: string;
  errorMessage?: string;
  flagMetadata?: Readonly<Record<string, boolean | string | number>>;
}

export interface ProviderMetadata {
  readonly name: string;
}

type Resolve<T> = (
  flagKey: string,
  defaultValue: T,
  context: EvaluationContext,
  logger: Logger,
  /** Flags SDK extension. Not part of OpenFeature. */
  providerOptions?: Readonly<Record<string, unknown>>,
) => Promise<ResolutionDetails<T>> | ResolutionDetails<T>;

/**
 * An OpenFeature provider of the server: it evaluates the flags of a
 * source. Each method of a type of value is optional, except the one for
 * booleans: a flag of a type without its method fails.
 */
export interface Provider {
  /** Experimental SDK extension. Return one result per item in input order. */
  experimental_resolveBulkEvaluation?(
    items: readonly {
      key: string;
      type: 'boolean' | 'string' | 'number' | 'json';
      defaultValue: unknown;
      providerOptions?: Readonly<Record<string, unknown>>;
    }[],
    context: EvaluationContext,
    logger: Logger,
  ):
    | readonly ResolutionDetails<unknown>[]
    | Promise<readonly ResolutionDetails<unknown>[]>;
  readonly metadata: ProviderMetadata;
  /**
   * Called one time before the first evaluation. The SDK shares one call
   * between the evaluations which wait for it, and calls it again after a
   * failure, except after an error with the code `PROVIDER_FATAL`.
   */
  initialize?(context?: EvaluationContext): Promise<void> | void;
  onClose?(): Promise<void> | void;
  resolveBooleanEvaluation: Resolve<boolean>;
  resolveStringEvaluation?: Resolve<string>;
  resolveNumberEvaluation?: Resolve<number>;
  resolveObjectEvaluation?: Resolve<any>;
  /**
   * Settings of the Flags SDK for the flags of the provider.
   * `reportValue: false` turns off the report of each value to the Vercel
   * request context, e.g. for a provider which reports the values itself.
   * Not part of OpenFeature.
   */
  readonly config?: { readonly reportValue?: boolean };
  /**
   * Observe a value of the override cookie of the Flags SDK.
   * Not part of OpenFeature.
   *
   * @remarks This API is not supported for general use yet. Do not use it
   * unless Vercel has explicitly enabled it for you.
   */
  experimental_reportOverride?(params: {
    key: string;
    value: unknown;
    context: EvaluationContext;
    providerOptions?: Readonly<Record<string, unknown>>;
  }): void | Promise<void>;
}
