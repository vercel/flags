// A flags module: each export is a flag. The plugin of @flags-sdk/sveltekit
// lists them in the manifest of the flags.
import { flag } from 'flags';
import * as local from '../flags/sources/local';
import * as visitor from '../flags/sources/visitor';

export const showDashboard = flag<boolean>({
  key: 'showDashboard',
  source: local,
  description: 'Show the dashboard', // optional
  origin: 'https://example.com/#showdashbord', // optional
  options: [{ value: true }, { value: false }], // optional
  // can be async, and gets the headers and the cookies of the request
  decide(_event) {
    return true;
  },
});

export const hostFlag = flag<string>({
  key: 'host',
  source: local,
  type: 'string',
  decide: ({ headers }) => headers.get('host') || 'no host',
});

export const cookieFlag = flag<string>({
  key: 'cookie',
  source: local,
  type: 'string',
  decide: ({ cookies }) => cookies.get('example-cookie')?.value || 'no cookie',
});

// The visitor ID comes from the evaluation context of the source local
export const precomputedFlag = flag<string>({
  key: 'precomputedFlag',
  description: 'A precomputed flag',
  source: local,
  type: 'string',
  decide({ entities, cookies, headers }) {
    if (!entities?.visitorId) return 'fail';

    return (
      entities.visitorId +
      '|' +
      (cookies.get('visitorId')?.value || 'no cookie') +
      '|' +
      (headers.get('x-visitorId') || 'no header')
    );
  },
});

// A flag of the source src/flags/sources/visitor.ts. Each call gives the input.
export const visitorFlag = flag({
  key: 'visitor',
  source: visitor,
  type: 'string',
});
