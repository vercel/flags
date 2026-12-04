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
) => Promise<ResolutionDetails<T>> | ResolutionDetails<T>;

/**
 * An OpenFeature provider of the server: it evaluates the flags of a
 * source. Each method of a type of value is optional, except the one for
 * booleans: a flag of a type without its method fails.
 */
export interface Provider {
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
}
