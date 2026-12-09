// A flags module: each export is a flag. The route
// app/.well-known/flags/manifest.json lists them in the manifest of the flags.
import { flag } from 'flags';
import * as visitor from './flags/sources/visitor';

export const exampleFlag = flag<boolean>({
  key: 'example-flag',
  decide: () => true,
  defaultValue: false,
  options: [false, true],
});

export const hostFlag = flag<string>({
  key: 'host',
  decide: ({ headers }) => headers.get('host') || 'no host',
  options: ['no host', 'localhost'],
});

export const cookieFlag = flag<string>({
  key: 'cookie',
  decide: ({ cookies }) => cookies.get('example-cookie')?.value || 'no cookie',
  options: ['no cookie'],
});

// A flag of the source flags/sources/visitor.ts. Each call gives the input.
export const visitorFlag = flag({
  key: 'visitor',
  source: visitor,
  type: 'string',
});
