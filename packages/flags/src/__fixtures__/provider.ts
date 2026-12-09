/**
 * An OpenFeature provider for the tests: it returns what `decide` returns
 * for the key and the evaluation context, for each type of value.
 */
import { vi } from 'vitest';
import type {
  EvaluationContext,
  Provider,
  ResolutionDetails,
} from '../provider-types';
import { defineSource } from '../source';

export type TestProvider = Provider & {
  readonly resolve: ReturnType<typeof vi.fn>;
};

export function providerWith(
  decide: (flagKey: string, context: EvaluationContext) => unknown,
  extra: Partial<Provider> = {},
): TestProvider {
  const resolve = vi.fn(
    async (
      flagKey: string,
      _defaultValue: unknown,
      context: EvaluationContext,
    ): Promise<ResolutionDetails<any>> => ({
      value: decide(flagKey, context),
      reason: 'STATIC',
    }),
  );
  return {
    metadata: { name: 'test' },
    resolveBooleanEvaluation: resolve,
    resolveStringEvaluation: resolve,
    resolveNumberEvaluation: resolve,
    resolveObjectEvaluation: resolve,
    resolve,
    ...extra,
  };
}

/** A provider which returns the value of `values` for the key */
export function providerOf(
  values: Record<string, unknown>,
  extra: Partial<Provider> = {},
): TestProvider {
  return providerWith((flagKey) => values[flagKey], extra);
}

/**
 * A source for flags which their own `decide` decides, e.g. in the tests of
 * caching, overrides and precompute. Its provider returns no value.
 */
export const codeSource = defineSource({ provider: providerOf({}) });
