// A source module with an input, for the tests of source modules
import type { GetEvaluationContextParams } from '../../../source';
import type { Adapter } from '../../../types';

export const adapter: Adapter<unknown, unknown> = {
  decide: ({ key, entities }) =>
    `${key}:${(entities as { slug: string } | undefined)?.slug}`,
};

export function getEvaluationContext({
  input,
}: GetEvaluationContextParams<{ slug: string }>) {
  return { slug: input.slug };
}
