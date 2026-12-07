// A source module without getEvaluationContext, for the tests of source modules
import type { Adapter } from '../../../types';

export const adapter: Adapter<unknown, unknown> = {
  decide: ({ key }) => `plain:${key}`,
};
