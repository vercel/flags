// A source module: the name of the file is the name of the source. Its flags
// get the visitor from the cookie, and the section of the page from the input
// of the call.
import type { Adapter, GetEvaluationContextParams } from 'flags';

type Visitor = { visitor: string; section: string };

export const adapter: Adapter<string, Visitor> = {
  decide: ({ entities }) => `${entities?.visitor} in ${entities?.section}`,
};

export function getEvaluationContext({
  request,
  input,
}: GetEvaluationContextParams<{ section: string }>): Visitor {
  return {
    visitor: request.cookies.get('example-cookie')?.value ?? 'anonymous',
    section: input.section,
  };
}
