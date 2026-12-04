// A source module with an input, for the tests of source modules
import type { Provider } from '../../../provider-types';
import type { GetEvaluationContextParams } from '../../../source';

export const provider: Provider = {
  metadata: { name: 'pages' },
  resolveBooleanEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  resolveStringEvaluation: (key, _defaultValue, context) => ({
    value: `${key}:${context.slug}`,
  }),
};

export function getEvaluationContext({
  input,
}: GetEvaluationContextParams<{ slug: string }>) {
  return { slug: input.slug };
}
