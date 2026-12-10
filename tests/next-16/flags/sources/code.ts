// A source module whose provider is code: each resolver decides one flag of
// code.flags, by its key. TypeScript checks the keys, the values and the
// evaluation context against the flags file.
import { type GetEvaluationContextParams, TypedInMemoryProvider } from 'flags';
import type * as codeFlags from '../../code.flags';

export const provider = new TypedInMemoryProvider<typeof codeFlags>({
  'checkout-layout': (context) =>
    context.visitor === 'example-cookie-value' ? 'express' : 'control',
});

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  return { visitor: request.cookies.get('example-cookie')?.value };
}
