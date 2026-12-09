// A source module for the flags which the code of the application decides:
// each of them has a decide function, which replaces the provider. The
// provider gives each flag its default value.
import type { Provider } from 'flags';

export const provider: Provider = {
  metadata: { name: 'local' },
  resolveBooleanEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  resolveStringEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
};
