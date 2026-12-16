/**
 * An OpenFeature provider whose flags the code of the application decides,
 * with types from the flags file which declares them. The flags file stays
 * the one list of the flags, also of the flags which code decides.
 *
 * ```js
 * // code.flags
 * source code
 *
 * flag qaTester {
 *   key: "qa-tester"
 *   defaultValue: false
 * }
 * ```
 *
 * ```ts
 * // flags/sources/code.ts
 * import { TypedInMemoryProvider } from 'flags';
 * import type * as codeFlags from '../../code.flags';
 *
 * export const provider = new TypedInMemoryProvider<typeof codeFlags>({
 *   'qa-tester': (context) => context.email?.endsWith('@vercel.com') ?? false,
 * });
 *
 * export function getEvaluationContext({ request }: GetEvaluationContextParams) {
 *   return { email: request.cookies.get('email')?.value };
 * }
 * ```
 */

import type { ProviderContextOfResult, providerContext } from './flag-types';
import type {
  EvaluationContext,
  Provider,
  ProviderMetadata,
  ResolutionDetails,
} from './provider-types';
import type { Source } from './source';

/** The flags of a module, e.g. `typeof import('./code.flags')` */
type FlagsOf<M> = {
  [Name in keyof M as M[Name] extends {
    readonly key: string;
    readonly source: Source<any, any>;
  }
    ? Name
    : never]: M[Name];
};

/** The value of a flag, from its defaultValue */
type ValueOf<F> = F extends { defaultValue?: infer V }
  ? Exclude<V, undefined>
  : never;

/**
 * The evaluation context of a flag, as the provider receives it. A flag of a
 * flags file has it from its declaration file, also when the source can
 * return `undefined`, which its other types do not show. Else it comes from
 * the source of the flag.
 */
type ContextOf<F> = F extends {
  readonly [providerContext]?: infer C;
}
  ? unknown extends C
    ? ContextOfSource<F>
    : Exclude<C, undefined>
  : ContextOfSource<F>;

type ContextOfSource<F> = F extends { readonly source: Source<infer E, any> }
  ? ProviderContextOfResult<E>
  : EvaluationContext;

/**
 * How the provider decides a flag: its value, or a function of the
 * evaluation context which returns the value.
 */
export type InMemoryResolver<Value, Context = EvaluationContext> =
  | Value
  | ((context: Context) => Value | Promise<Value>);

/**
 * The resolvers of the flags of a module, by the key of each flag: each key
 * is required, and each resolver returns the type of the value of its flag.
 * The key of a flag of a flags file is its literal key, e.g. `"qa-tester"`.
 */
export type InMemoryResolvers<M> = {
  [Name in keyof FlagsOf<M> as FlagsOf<M>[Name] extends {
    readonly key: infer K extends string;
  }
    ? K
    : never]: InMemoryResolver<
    ValueOf<FlagsOf<M>[Name]>,
    ContextOf<FlagsOf<M>[Name]>
  >;
};

/** The options of a TypedInMemoryProvider */
export interface TypedInMemoryProviderOptions {
  /**
   * Settings of the Flags SDK for all flags of the provider, as for any
   * provider: `reportValue: false` turns off the report of each value to the
   * Vercel request context, e.g. when the resolvers report the values
   * themselves.
   */
  readonly config?: Provider['config'];
}

/**
 * An OpenFeature provider which decides each flag with a resolver of the
 * application: a value, or a function of the evaluation context. Give it the
 * type of the flags module or flags file which declares the flags, e.g.
 * `new TypedInMemoryProvider<typeof codeFlags>({ … })`. TypeScript then
 * requires a resolver for each flag of the module, by its key, which returns
 * the type of the value of the flag, and gives each function the evaluation
 * context of the source of the flag.
 *
 * A flag without a resolver is `FLAG_NOT_FOUND`, and an error of a resolver
 * is `GENERAL`: the flag returns its `defaultValue`.
 *
 * The second argument has the settings of the Flags SDK for the provider,
 * e.g. `{ config: { reportValue: false } }`.
 */
export class TypedInMemoryProvider<M = Record<string, never>>
  implements Provider
{
  readonly metadata: ProviderMetadata = { name: 'typed-in-memory' };
  readonly config?: Provider['config'];
  readonly #resolvers: Readonly<Record<string, unknown>>;

  constructor(
    resolvers: InMemoryResolvers<M>,
    options: TypedInMemoryProviderOptions = {},
  ) {
    this.#resolvers = { ...(resolvers as Record<string, unknown>) };
    if (options.config) {
      this.config = { ...options.config };
    }
  }

  async #resolve<T>(
    flagKey: string,
    defaultValue: T,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<T>> {
    if (!Object.hasOwn(this.#resolvers, flagKey)) {
      return {
        value: defaultValue,
        reason: 'ERROR',
        errorCode: 'FLAG_NOT_FOUND',
        errorMessage: `The provider "typed-in-memory" has no resolver for the flag "${flagKey}".`,
      };
    }
    const resolver = this.#resolvers[flagKey];
    if (typeof resolver !== 'function') {
      return { value: resolver as T, reason: 'STATIC' };
    }
    try {
      return {
        value: (await resolver(context)) as T,
        reason: 'TARGETING_MATCH',
      };
    } catch (error) {
      return {
        value: defaultValue,
        reason: 'ERROR',
        errorCode: 'GENERAL',
        errorMessage: error instanceof Error ? error.message : String(error),
      };
    }
  }

  resolveBooleanEvaluation(
    flagKey: string,
    defaultValue: boolean,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<boolean>> {
    return this.#resolve(flagKey, defaultValue, context);
  }

  resolveStringEvaluation(
    flagKey: string,
    defaultValue: string,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<string>> {
    return this.#resolve(flagKey, defaultValue, context);
  }

  resolveNumberEvaluation(
    flagKey: string,
    defaultValue: number,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<number>> {
    return this.#resolve(flagKey, defaultValue, context);
  }

  resolveObjectEvaluation<T>(
    flagKey: string,
    defaultValue: T,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<T>> {
    return this.#resolve(flagKey, defaultValue, context);
  }
}
