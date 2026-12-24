import { definePrecomputed, item } from '@flags-sdk/precompute';
import { type NextFetchEvent, NextRequest, NextResponse } from 'next/server.js';
import { afterEach, expect, it, vi } from 'vitest';
import { withPrecomputed } from './precomputed';

afterEach(() => {
  vi.unstubAllEnvs();
});

it('guards direct codes before user logic, preserves user routes and evaluates once', async () => {
  vi.stubEnv(
    'FLAGS_PRECOMPUTED_ROUTES',
    JSON.stringify({ '/offers': ['offers', '[=prices]'] }),
  );
  const resolve = vi.fn(() => false);
  const groups = definePrecomputed({
    prices: { sale: item({ options: [false, true], resolve }) },
  });
  const calls: string[] = [];
  const proxy = withPrecomputed(groups, async (request, _event, next) => {
    calls.push(request.nextUrl.pathname);
    if (request.nextUrl.pathname === '/custom') {
      return NextResponse.rewrite(new URL('/offers/flg~1~1', request.url));
    }
    if (request.nextUrl.pathname === '/offers') {
      await next();
    }
    const response = await next();
    response.headers.set('x-customer', 'yes');
    return response;
  });
  const send = (path: string) =>
    proxy(new NextRequest(`https://example.com${path}`), {} as NextFetchEvent);
  expect((await send('/offers/flg~1~1'))?.status).toBe(404);
  expect(calls).toEqual([]);
  expect((await send('/custom'))?.status).toBe(404);
  expect((await send('/customer'))?.headers.get('x-customer')).toBe('yes');
  expect(resolve).not.toHaveBeenCalled();
  const response = await send('/offers?plan=year');
  expect(response?.headers.get('x-middleware-rewrite')).toBe(
    'https://example.com/offers/flg~1~0?plan=year',
  );
  expect(response?.headers.get('x-customer')).toBe('yes');
  expect(resolve).toHaveBeenCalledTimes(1);
});
