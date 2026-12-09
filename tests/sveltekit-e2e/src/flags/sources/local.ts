// A source module for the flags which the code of the application decides:
// each of them has a decide function, which replaces the provider. The
// provider gives each flag its default value. The evaluation context has the
// ID of the visitor, which the middleware or api/reroute sets.
import type { GetEvaluationContextParams, Provider } from 'flags';

export const provider: Provider = {
  metadata: { name: 'local' },
  resolveBooleanEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  resolveStringEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
};

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  return {
    visitorId:
      request.cookies.get('visitorId')?.value ??
      request.headers.get('x-visitorId') ??
      undefined,
  };
}
