// A source module without getEvaluationContext, for the tests of source modules
import type { Provider } from '../../../provider-types';

export const provider: Provider = {
  metadata: { name: 'plain' },
  resolveBooleanEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  resolveStringEvaluation: (key) => ({ value: `plain:${key}` }),
};
