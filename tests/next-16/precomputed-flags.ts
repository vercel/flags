import { cookieFlag, exampleFlag, hostFlag } from './example.flags';

// Not in example.flags.tsx, because a flags module exports only flags
export const precomputedFlags = [exampleFlag, hostFlag, cookieFlag];
