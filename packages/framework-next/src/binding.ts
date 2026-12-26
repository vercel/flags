import type { FrameworkBinding } from 'flags';
import { connection } from 'next/server';
import { readRequest, binding as shared } from './binding.shared';

// Only the react-server layer has an App Router request. Unlike cookies(),
// connection() suspends runtime prefetches and rejects private caches, even
// when the caller supplies the request.
export const binding: FrameworkBinding = {
  ...shared,
  beforeEvaluation: () => readRequest(connection),
};
