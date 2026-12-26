import { catalog, routes } from '@flags-sdk/next-precompute-data';
import { resolvers } from '@flags-sdk/next-precompute-resolvers';
import {
  type NextFetchEvent,
  type NextProxy,
  type NextRequest,
  NextResponse,
} from 'next/server.js';
import { encode } from './catalog';

type Continue = (
  init?: Parameters<typeof NextResponse.next>[0],
) => Promise<NextResponse>;
type Handler = (
  request: NextRequest,
  event: NextFetchEvent,
  next: Continue,
) => ReturnType<NextProxy>;

function denied() {
  return new NextResponse(null, {
    status: 404,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

function containsCode(path: string) {
  try {
    return path
      .split('/')
      .some((part) => decodeURIComponent(part).startsWith('flg~'));
  } catch {
    return true;
  }
}

/**
 * Protect code segments before customer logic. Call next() to continue to
 * the public route or rewrite it using this request's assignments.
 */
export function withPrecomputed(handler?: Handler): NextProxy {
  return async (request, event) => {
    const url = request.nextUrl.clone();
    const path = url.pathname.replace(/\/$/, '') || '/';
    if (containsCode(path)) {
      return denied();
    }

    const template = routes[path];
    let destination: string | undefined;
    let resolved: Promise<Record<string, string>> | undefined;
    const next: Continue = async (init) => {
      if (!template) {
        return NextResponse.next(init);
      }
      const names = template
        .filter((p) => p.startsWith('[='))
        .map((p) => p.slice(2, -1));
      resolved ??= Promise.all(
        names.map(async (name) => {
          const { default: resolve } = await resolvers[name]!();
          return [name, encode(catalog, name, await resolve(request))] as const;
        }),
      ).then((entries) => Object.fromEntries(entries));
      const codes = await resolved;
      const parts = template.map((part) => {
        if (!part.startsWith('[=')) {
          return part;
        }
        return codes[part.slice(2, -1)]!;
      });
      url.pathname = `/${parts.join('/')}`;
      destination = url.toString();
      const response = NextResponse.rewrite(url, init);
      // Keep the static variant cache behind Proxy. An outer cache keyed
      // only by the public pathname cannot distinguish assignments.
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    };

    if (handler) {
      const response = await handler(request, event, next);
      // A custom rewrite runs after the incoming path check. Only next()
      // may select a variant, even on additional customer matchers.
      const rewrite = response?.headers.get('x-middleware-rewrite');
      if (
        rewrite &&
        rewrite !== destination &&
        containsCode(new URL(rewrite, request.url).pathname)
      ) {
        return denied();
      }
      return response;
    }
    return next();
  };
}
