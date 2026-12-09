// A source module: the name of the file is the name of the source. Its flags
// get the visitor from the cookie, and the section of the page from the input
// of the call. The provider is a small OpenFeature provider.
import type { GetEvaluationContextParams, Provider } from 'flags';

export const provider: Provider = {
  metadata: { name: 'visitor' },
  resolveBooleanEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  resolveStringEvaluation: (_key, _defaultValue, context) => ({
    value: `${context.visitor} in ${context.section}`,
  }),
};

// Where the flags of the source are managed, for Flags Explorer and the
// manifest
export const origin = 'https://example.com/flags/visitor';

export function getEvaluationContext({
  request,
  input,
}: GetEvaluationContextParams<{ section: string }>) {
  return {
    visitor: request.cookies.get('example-cookie')?.value ?? 'anonymous',
    section: input.section,
  };
}
