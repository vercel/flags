import { version } from '../core';
import { verifyAccess } from '../lib/verify-access';
import type { ApiData } from '../types';
import { framework } from './binding';

type Event = { request: Request };
type Options = { secret?: string };
type Data = Promise<ApiData> | ApiData;

/** The same route can receive a Web Request or a SvelteKit request event. */
export function createFlagsDiscoveryEndpoint(
  getApiData: () => Data,
  options?: Options,
): ((event: Event) => Promise<Response>) &
  ((request: Request) => Promise<Response>);
export function createFlagsDiscoveryEndpoint<T extends Request | Event>(
  getApiData: (input: T) => Data,
  options?: Options,
): (input: T) => Promise<Response>;
export function createFlagsDiscoveryEndpoint<T extends Request | Event>(
  getApiData: (input: T) => Data,
  options?: Options,
) {
  return async (input: T): Promise<Response> => {
    const headers = 'request' in input ? input.request.headers : input.headers;
    const binding = framework();
    const secret =
      (await binding.getSecret?.(options?.secret)) ?? options?.secret;
    if (!(await verifyAccess(headers.get('Authorization'), secret))) {
      binding.unauthorized?.();
      return Response.json(null, { status: 401 });
    }
    return Response.json(await getApiData(input), {
      headers: { 'x-flags-sdk-version': version, 'cache-control': 'no-store' },
    });
  };
}
