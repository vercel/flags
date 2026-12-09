import { defineSource } from 'flags';

/**
 * A source for flags which their own `decide` decides. Its provider gives
 * each flag its default value.
 */
export const codeSource = defineSource({
  provider: {
    metadata: { name: 'code' },
    resolveBooleanEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  },
});
