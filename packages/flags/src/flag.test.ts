import { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { Readable } from 'node:stream';
import type { NextApiRequestCookies } from 'next/dist/server/api-utils';
import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { codeSource, providerOf } from './__fixtures__/provider';
import {
  clearDedupeCacheForCurrentRequest,
  dedupe,
  defineSource,
  encryptOverrides,
  evaluate,
  flag,
  precompute,
  setLoggerProvider,
  setTracerProvider,
} from './index';

const mocks = vi.hoisted(() => {
  return {
    headers: vi.fn(() => new Headers()),
    cookies: vi.fn(() => ({
      get: vi.fn(),
    })),
  };
});

const requestContextSymbol = Symbol.for('@vercel/request-context');
const previousRequestContext = Reflect.get(globalThis, requestContextSymbol);

type ReportCall = {
  readonly key: string;
  readonly value: unknown;
  readonly data: Record<string, unknown>;
};

function createRequestContext() {
  const calls: ReportCall[] = [];
  const flags = {
    calls,
    reportValue(
      this: { calls: ReportCall[] },
      key: string,
      value: unknown,
      data: Record<string, unknown>,
    ) {
      this.calls.push({ key, value, data });
    },
  };

  return { flags };
}

vi.mock('next/headers', async (importOriginal) => {
  const mod = await importOriginal<typeof import('next/headers')>();
  return {
    ...mod,
    // replace some exports
    headers: mocks.headers,
    cookies: mocks.cookies,
  };
});

function createRequest(cookies = {}): [
  IncomingMessage & {
    cookies: NextApiRequestCookies;
  },
  Readable,
] {
  const socket = new Readable();
  const request = new IncomingMessage(
    socket as unknown as Socket,
  ) as IncomingMessage & {
    cookies: NextApiRequestCookies;
  };
  request.cookies = cookies;
  request.headers.cookie = Object.entries(cookies)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');

  return [request, socket];
}

describe('exports', () => {
  it('should export flag', () => {
    expect(typeof flag).toBe('function');
  });
  it('should export precompute', () => {
    expect(typeof precompute).toBe('function');
  });
  it('should export dedupe', () => {
    expect(typeof dedupe).toBe('function');
  });
  it('should export clearDedupeCacheForCurrentRequest', () => {
    expect(typeof clearDedupeCacheForCurrentRequest).toBe('function');
  });
});

describe('flag on app router', () => {
  beforeAll(() => {
    // a random secret for testing purposes
    process.env.FLAGS_SECRET = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';
  });

  afterEach(() => {
    if (previousRequestContext === undefined) {
      Reflect.deleteProperty(globalThis, requestContextSymbol);
      return;
    }

    Reflect.set(globalThis, requestContextSymbol, previousRequestContext);
  });

  it('allows declaring a flag', async () => {
    mocks.headers.mockReturnValueOnce(new Headers());

    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: () => false,
    });

    expect(f).toHaveProperty('key', 'first-flag');
    await expect(f()).resolves.toEqual(false);
  });

  it('throws for a flag without a source', () => {
    expect(() => flag({ key: 'my-key' } as any)).toThrowError(
      'flags: Flag "my-key" has no source. Each flag has a source with an OpenFeature provider',
    );
  });

  it('throws for an adapter or identify of v4', () => {
    const adapter = { decide: () => true };
    expect(() =>
      flag({ source: codeSource, key: 'my-key', adapter } as any),
    ).toThrowError(
      'flags: Flag "my-key" has an adapter or identify. The Flags SDK has no adapters',
    );
    expect(() =>
      flag({ key: 'my-key', source: codeSource, identify: () => ({}) } as any),
    ).toThrowError('flags: Flag "my-key" has an adapter or identify.');
  });

  it('caches for the duration of a request', async () => {
    let i = 0;
    const decide = vi.fn(() => i++);
    const f = flag<number>({
      source: codeSource,
      type: 'number',
      key: 'first-flag',
      decide,
    });

    // first request using the flag twice
    const headersOfFirstRequest = new Headers();
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    await expect(f()).resolves.toEqual(0);

    // decide not called here so the cached 0 is returned instead of 1
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    await expect(f()).resolves.toEqual(0);

    expect(decide).toHaveBeenCalledTimes(1);

    // next request using the flag again, gets new value
    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(f()).resolves.toEqual(1);

    // check the value of the first request again, which should still be 0
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    await expect(f()).resolves.toEqual(0);

    expect(decide).toHaveBeenCalledTimes(2);
  });

  it('caches in-flight evaluations for the duration of a request', async () => {
    let resolve: (value: boolean) => void;
    const promise = new Promise<boolean>((r) => {
      resolve = r;
    });

    const mockDecide = vi.fn(() => promise);

    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: mockDecide,
    });

    // first request
    const headersOfFirstRequest = new Headers();
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    const value1 = f();

    // second evaluation using the flag again, gets the cached value
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    const value2 = f();

    // @ts-expect-error this is defined
    resolve(false);

    await expect(value1).resolves.toEqual(false);
    await expect(value2).resolves.toEqual(false);

    expect(mockDecide).toHaveBeenCalledTimes(1);
  });

  it('respects overrides', async () => {
    const decide = vi.fn(() => false);
    const f = flag<boolean>({
      key: 'first-flag',
      source: codeSource,
      decide,
    });

    const headersOfFirstRequest = new Headers();
    const override = await encryptOverrides({ 'first-flag': true });
    const cookieMock = vi.fn((cookieName) => {
      if (cookieName === 'vercel-flag-overrides') {
        return { name: 'vercel-flag-overrides', value: override };
      }
      // As the cookies of Next.js: a missing cookie is undefined
      return undefined;
    });
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    mocks.cookies.mockReturnValueOnce({ get: cookieMock });
    await expect(f()).resolves.toEqual(true);
    expect(cookieMock).toHaveBeenCalledWith('vercel-flag-overrides');
    expect(decide).not.toHaveBeenCalled();
  });

  it('does not crash when override reporting hook is not a function', async () => {
    Reflect.set(globalThis, requestContextSymbol, {
      get() {
        return { flags: { reportValue: true } };
      },
    });

    const decide = vi.fn(() => false);
    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide,
      config: { reportValue: false },
    });

    const headersOfFirstRequest = new Headers();
    const override = await encryptOverrides({ 'first-flag': true });
    const cookieMock = vi.fn((cookieName: string) => {
      if (cookieName === 'vercel-flag-overrides') {
        return { name: 'vercel-flag-overrides', value: override };
      }
      return undefined;
    });
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    mocks.cookies.mockReturnValueOnce({ get: cookieMock });

    await expect(f()).resolves.toEqual(true);
    expect(decide).not.toHaveBeenCalled();
  });

  it('preserves method binding for normal flag reporting hooks', async () => {
    const requestContext = createRequestContext();
    Reflect.set(globalThis, requestContextSymbol, {
      get() {
        return requestContext;
      },
    });

    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: () => true,
    });

    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(f()).resolves.toEqual(true);
    expect(requestContext.flags.calls).toEqual([
      {
        key: 'first-flag',
        value: true,
        data: expect.objectContaining({
          sdkVersion: expect.any(String),
        }),
      },
    ]);
  });

  it('lets flag-level reportValue override the config of the provider', async () => {
    const requestContext = createRequestContext();
    Reflect.set(globalThis, requestContextSymbol, {
      get() {
        return requestContext;
      },
    });

    const quiet = defineSource({
      provider: providerOf(
        { 'first-flag': true },
        { config: { reportValue: false } },
      ),
    });
    const f = flag({
      key: 'first-flag',
      source: quiet,
      config: { reportValue: true },
    });

    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(f()).resolves.toEqual(true);
    expect(requestContext.flags.calls).toEqual([
      {
        key: 'first-flag',
        value: true,
        data: expect.objectContaining({
          sdkVersion: expect.any(String),
        }),
      },
    ]);
  });

  it('preserves method binding for override reporting hooks', async () => {
    const requestContext = createRequestContext();
    Reflect.set(globalThis, requestContextSymbol, {
      get() {
        return requestContext;
      },
    });

    const decide = vi.fn(() => false);
    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide,
      config: { reportValue: false },
    });

    const headersOfFirstRequest = new Headers();
    const override = await encryptOverrides({ 'first-flag': true });
    const cookieMock = vi.fn((cookieName: string) => {
      if (cookieName === 'vercel-flag-overrides') {
        return { name: 'vercel-flag-overrides', value: override };
      }
      return undefined;
    });
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    mocks.cookies.mockReturnValueOnce({ get: cookieMock });

    await expect(f()).resolves.toEqual(true);
    expect(decide).not.toHaveBeenCalled();
    expect(requestContext.flags.calls).toEqual([
      {
        key: 'first-flag',
        value: true,
        data: expect.objectContaining({
          reason: 'override',
          sdkVersion: expect.any(String),
        }),
      },
    ]);
  });

  it('uses precomputed values', async () => {
    const decide = vi.fn(() => true);
    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide,
      options: [false, true],
    });
    const flagGroup = [f];
    const code = await precompute(flagGroup);
    expect(decide).toHaveBeenCalledTimes(1);
    await expect(f(code, flagGroup)).resolves.toEqual(true);
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it('uses precomputed values even when options are inferred', async () => {
    const decide = vi.fn(() => true);
    const f = flag<boolean>({ source: codeSource, key: 'first-flag', decide });
    const flagGroup = [f];
    const code = await precompute(flagGroup);
    expect(decide).toHaveBeenCalledTimes(1);
    await expect(f(code, flagGroup)).resolves.toEqual(true);
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it('falls back to the defaultValue if an async decide throws', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    let rejectPromise: () => void;
    const promise = new Promise<boolean>((resolve, reject) => {
      rejectPromise = reject;
    });

    const mockDecide = vi.fn(() => promise);
    const catchFn = vi.fn();

    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: mockDecide,
      defaultValue: false,
    });

    // first request
    const headersOfFirstRequest = new Headers();
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    const value1 = f().catch(catchFn);

    // @ts-expect-error this is defined
    rejectPromise(new Error('custom error'));
    await promise.catch(() => {});

    await expect(value1).resolves.toEqual(false);
    expect(catchFn).not.toHaveBeenCalled();
    expect(mockDecide).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('falling back to its defaultValue'),
      expect.any(Error),
    );

    warnSpy.mockRestore();
  });

  it('falls back to the defaultValue if a sync decide throws', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const mockDecide = vi.fn(() => {
      throw new Error('custom error');
    });

    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: mockDecide,
      defaultValue: false,
    });

    mocks.headers.mockReturnValueOnce(new Headers());

    await expect(f()).resolves.toEqual(false);
    expect(mockDecide).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('falling back to its defaultValue'),
      expect.any(Error),
    );

    warnSpy.mockRestore();
  });

  it('falls back to the defaultValue when a decide function returns undefined', async () => {
    const syncFlag = flag<boolean>({
      source: codeSource,
      key: 'sync-flag',
      // @ts-expect-error this is the case we are testing
      decide: () => undefined,
      defaultValue: true,
    });

    await expect(syncFlag()).resolves.toEqual(true);

    const asyncFlag = flag<boolean>({
      source: codeSource,
      key: 'async-flag',
      // @ts-expect-error this is the case we are testing
      decide: async () => undefined,
      defaultValue: true,
    });

    await expect(asyncFlag()).resolves.toEqual(true);
  });

  it('throws an error when the decide function returns undefined and no defaultValue is provided', async () => {
    const syncFlag = flag<boolean>({
      source: codeSource,
      key: 'sync-flag',
      // @ts-expect-error this is the case we are testing
      decide: () => undefined,
    });

    await expect(syncFlag()).rejects.toThrow(
      'flags: Flag "sync-flag" must have a defaultValue or a decide function that returns a value',
    );

    const asyncFlag = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'async-flag',
      // @ts-expect-error this is the case we are testing
      decide: async () => undefined,
    });

    await expect(asyncFlag()).rejects.toThrow(
      'flags: Flag "async-flag" must have a defaultValue or a decide function that returns a value',
    );
  });
});

describe('flag on pages router', () => {
  beforeAll(() => {
    // a random secret for testing purposes
    process.env.FLAGS_SECRET = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';
  });

  it('allows declaring a flag', async () => {
    mocks.headers.mockReturnValueOnce(new Headers());

    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: () => false,
    });

    expect(f).toHaveProperty('key', 'first-flag');

    const [firstRequest, socket1] = createRequest();

    await expect(f(firstRequest)).resolves.toEqual(false);
    socket1.destroy();
  });

  it('caches for the duration of a request', async () => {
    let i = 0;
    const decide = vi.fn(() => i++);
    const f = flag<number>({
      source: codeSource,
      type: 'number',
      key: 'first-flag',
      decide,
    });

    const [firstRequest, socket1] = createRequest();
    const [secondRequest, socket2] = createRequest();

    await expect(f(firstRequest)).resolves.toEqual(0);

    // decide not called here so the cached 0 is returned instead of 1
    await expect(f(firstRequest)).resolves.toEqual(0);

    expect(decide).toHaveBeenCalledTimes(1);

    // next request using the flag again, gets new value
    await expect(f(secondRequest)).resolves.toEqual(1);

    // check the value of the first request again, which should still be 0
    await expect(f(firstRequest)).resolves.toEqual(0);

    expect(decide).toHaveBeenCalledTimes(2);

    socket1.destroy();
    socket2.destroy();
  });

  it('caches in-flight evaluations for the duration of a request', async () => {
    let resolve: (value: boolean) => void;
    const promise = new Promise<boolean>((r) => {
      resolve = r;
    });

    const mockDecide = vi.fn(() => promise);

    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: mockDecide,
    });

    // first request
    const [firstRequest, socket1] = createRequest();
    const value1 = f(firstRequest);

    // second evaluation using the flag again, gets the cached value
    const value2 = f(firstRequest);

    // @ts-expect-error this is defined
    resolve(false);

    await expect(value1).resolves.toEqual(false);
    await expect(value2).resolves.toEqual(false);

    expect(mockDecide).toHaveBeenCalledTimes(1);
    socket1.destroy();
  });

  it('should re-throw errors when no defaultValue is provided', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const mockDecide = vi.fn(() => {
      throw new Error('custom error');
    });
    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: mockDecide,
    });

    const [firstRequest, socket1] = createRequest();
    expect(mockDecide).toHaveBeenCalledTimes(0);
    await expect(() => f(firstRequest)).rejects.toThrow('custom error');
    expect(mockDecide).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('could not be evaluated'),
    );
    socket1.destroy();

    warnSpy.mockRestore();
  });

  it('falls back to the defaultValue when a decide function returns undefined', async () => {
    const [firstRequest, socket1] = createRequest();
    const syncFlag = flag<boolean>({
      source: codeSource,
      key: 'sync-flag',
      // @ts-expect-error this is the case we are testing
      decide: () => undefined,
      defaultValue: true,
    });

    await expect(syncFlag(firstRequest)).resolves.toEqual(true);

    const asyncFlag = flag<boolean>({
      source: codeSource,
      key: 'async-flag',
      // @ts-expect-error this is the case we are testing
      decide: async () => undefined,
      defaultValue: true,
    });

    await expect(asyncFlag(firstRequest)).resolves.toEqual(true);

    socket1.destroy();
  });

  it('throws an error when the decide function returns undefined and no defaultValue is provided', async () => {
    const [firstRequest, socket1] = createRequest();
    const syncFlag = flag<boolean>({
      source: codeSource,
      key: 'sync-flag',
      // @ts-expect-error this is the case we are testing
      decide: () => undefined,
    });

    await expect(syncFlag(firstRequest)).rejects.toThrow(
      'flags: Flag "sync-flag" must have a defaultValue or a decide function that returns a value',
    );

    const asyncFlag = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'async-flag',
      // @ts-expect-error this is the case we are testing
      decide: async () => undefined,
    });

    await expect(asyncFlag(firstRequest)).rejects.toThrow(
      'flags: Flag "async-flag" must have a defaultValue or a decide function that returns a value',
    );

    socket1.destroy();
  });

  it('respects overrides', async () => {
    const decide = vi.fn(() => false);
    const f = flag<boolean>({ source: codeSource, key: 'first-flag', decide });
    const override = await encryptOverrides({ 'first-flag': true });

    const [firstRequest, socket1] = createRequest({
      'vercel-flag-overrides': override,
    });
    await expect(f(firstRequest)).resolves.toEqual(true);
    expect(decide).not.toHaveBeenCalled();
    socket1.destroy();
  });

  it('uses precomputed values', async () => {
    const decide = vi.fn(() => true);
    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide,
      options: [false, true],
    });
    const flagGroup = [f];
    const code = await precompute(flagGroup);
    expect(decide).toHaveBeenCalledTimes(1);
    await expect(f(code, flagGroup)).resolves.toEqual(true);
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it('falls back to the defaultValue if an async decide throws', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    let rejectPromise: () => void;
    const promise = new Promise<boolean>((resolve, reject) => {
      rejectPromise = reject;
    });

    const mockDecide = vi.fn(() => promise);
    const catchFn = vi.fn();

    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: mockDecide,
      defaultValue: false,
    });

    // first request
    const headersOfFirstRequest = new Headers();
    mocks.headers.mockReturnValueOnce(headersOfFirstRequest);
    const value1 = f().catch(catchFn);

    // @ts-expect-error this is defined
    rejectPromise(new Error('custom error'));
    await promise.catch(() => {});

    await expect(value1).resolves.toEqual(false);
    expect(catchFn).not.toHaveBeenCalled();
    expect(mockDecide).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('falling back to its defaultValue'),
      expect.any(Error),
    );

    warnSpy.mockRestore();
  });

  it('falls back to the defaultValue if a sync decide throws', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mockDecide = vi.fn(() => {
      throw new Error('custom error');
    });

    const [firstRequest, socket1] = createRequest();
    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: mockDecide,
      defaultValue: false,
    });

    mocks.headers.mockReturnValueOnce(new Headers());

    await expect(f(firstRequest)).resolves.toEqual(false);
    expect(mockDecide).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('falling back to its defaultValue'),
      expect.any(Error),
    );
    socket1.destroy();

    warnSpy.mockRestore();
  });
});

describe('dynamic io', () => {
  it('should re-throw dynamic usage erorrs even when a defaultValue is present', async () => {
    const mockDecide = vi.fn(() => {
      const error = new Error('dynamic usage error');
      (error as Error & { digest: string }).digest =
        'DYNAMIC_SERVER_USAGE;dynamic usage error';
      throw error;
    });
    const f = flag<boolean>({
      source: codeSource,
      key: 'first-flag',
      decide: mockDecide,
      defaultValue: false,
    });
    expect(mockDecide).toHaveBeenCalledTimes(0);
    await expect(() => f()).rejects.toThrow('dynamic usage error');
    expect(mockDecide).toHaveBeenCalledTimes(1);
  });
});

describe('evaluate', () => {
  beforeAll(() => {
    process.env.FLAGS_SECRET = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';
  });

  afterEach(() => {
    if (previousRequestContext === undefined) {
      Reflect.deleteProperty(globalThis, requestContextSymbol);
      return;
    }
    Reflect.set(globalThis, requestContextSymbol, previousRequestContext);
  });

  /** A source whose provider returns the values, with the provider */
  function sourceWith(values: Record<string, unknown>) {
    const provider = providerOf(values);
    return { source: defineSource({ provider }), provider };
  }

  it('evaluates each flag with the provider of its source', async () => {
    const { source, provider } = sourceWith({ a: 'A', b: 'B' });
    const a = flag({ key: 'a', source, type: 'string' });
    const b = flag({ key: 'b', source, type: 'string' });

    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(evaluate({ a, b })).resolves.toEqual({ a: 'A', b: 'B' });
    expect(provider.resolve).toHaveBeenCalledTimes(2);
  });

  it('populates the evaluation cache so a subsequent flagFn() hits cache', async () => {
    const { source, provider } = sourceWith({ a: 'A' });
    const a = flag({ key: 'a', source, type: 'string' });

    const headers = new Headers();
    mocks.headers.mockReturnValue(headers);
    await expect(evaluate({ a })).resolves.toEqual({ a: 'A' });
    expect(provider.resolve).toHaveBeenCalledTimes(1);

    // Subsequent direct call in the same "request" (same headers object)
    // should return the cached value without calling the provider again.
    await expect(a()).resolves.toEqual('A');
    expect(provider.resolve).toHaveBeenCalledTimes(1);
  });

  it('preserves input key order in the result', async () => {
    const { source } = sourceWith({ zebra: 'zebra', apple: 'apple' });
    const zebra = flag({ key: 'zebra', source, type: 'string' });
    const apple = flag({ key: 'apple', source, type: 'string' });

    mocks.headers.mockReturnValueOnce(new Headers());
    const result = await evaluate({ zebra, apple });
    expect(Object.keys(result)).toEqual(['zebra', 'apple']);
  });

  describe('with request argument', () => {
    it('resolves flags using a Pages Router IncomingMessage without touching next/headers', async () => {
      const { source } = sourceWith({ a: 'A', b: 'B' });
      const a = flag({ key: 'a', source, type: 'string' });
      const b = flag({ key: 'b', source, type: 'string' });

      mocks.headers.mockClear();
      const [request, socket] = createRequest();
      await expect(evaluate({ a, b }, request)).resolves.toEqual({
        a: 'A',
        b: 'B',
      });
      expect(mocks.headers).not.toHaveBeenCalled();
      socket.destroy();
    });

    it('accepts a web Request (NextRequest) and skips next/headers', async () => {
      const decide = vi.fn(({ headers }) => headers.get('cookie'));
      const a = flag<string>({
        key: 'a',
        source: codeSource,
        type: 'string',
        decide,
      });

      mocks.headers.mockClear();
      const webRequest = new Request('http://example.com/', {
        headers: { cookie: 'foo=bar' },
      });
      await expect(evaluate({ a }, webRequest)).resolves.toEqual({
        a: 'foo=bar',
      });
      expect(mocks.headers).not.toHaveBeenCalled();
    });

    it('array overload preserves order and skips next/headers', async () => {
      const { source } = sourceWith({ z: 'Z', a: 'A' });
      const z = flag({ key: 'z', source, type: 'string' });
      const a = flag({ key: 'a', source, type: 'string' });

      mocks.headers.mockClear();
      const [request, socket] = createRequest();
      const result = await evaluate([z, a], request);
      // positional: index 0 → z, index 1 → a
      expect(result).toEqual(['Z', 'A']);
      expect(mocks.headers).not.toHaveBeenCalled();
      socket.destroy();
    });

    it('shares the per-request cache with direct flag(req) calls', async () => {
      const { source, provider } = sourceWith({ a: 'A' });
      const decideMock = vi.fn(() => 'inline');
      const a = flag({ key: 'a', source, type: 'string' });
      const b = flag<string>({
        key: 'b',
        source: codeSource,
        type: 'string',
        decide: decideMock,
      });

      const [request, socket] = createRequest();
      await expect(evaluate({ a, b }, request)).resolves.toEqual({
        a: 'A',
        b: 'inline',
      });

      // Subsequent direct call in the same request should hit cache, and
      // not call the provider or decide again.
      await expect(a(request)).resolves.toEqual('A');
      await expect(b(request)).resolves.toEqual('inline');
      expect(provider.resolve).toHaveBeenCalledTimes(1);
      expect(decideMock).toHaveBeenCalledTimes(1);
      socket.destroy();
    });

    it('accepts a web Request (NextRequest) passed directly to flag(req)', async () => {
      const decideMock = vi.fn(({ cookies }) => cookies.get('flag')?.value);
      const a = flag<string | undefined>({
        key: 'a',
        source: codeSource,
        type: 'string',
        decide: decideMock,
      });

      mocks.headers.mockClear();
      const webRequest = new Request('http://example.com/', {
        headers: { cookie: 'flag=on' },
      });

      await expect(a(webRequest)).resolves.toEqual('on');
      expect(mocks.headers).not.toHaveBeenCalled();
    });
  });
});

describe('tracing', () => {
  beforeAll(() => {
    process.env.FLAGS_SECRET = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';
  });

  // `setTracerProvider` writes to a global symbol; capture/restore it so a
  // registered tracer doesn't leak into other test files.
  const traceSymbol = Symbol.for('flags:global-trace');
  const previousTraceProvider = Reflect.get(globalThis, traceSymbol);
  const loggerSymbol = Symbol.for('flags:global-logger');
  const previousLogger = Reflect.get(globalThis, loggerSymbol);

  afterEach(() => {
    if (previousTraceProvider === undefined) {
      Reflect.deleteProperty(globalThis, traceSymbol);
    } else {
      Reflect.set(globalThis, traceSymbol, previousTraceProvider);
    }
    if (previousLogger === undefined) {
      Reflect.deleteProperty(globalThis, loggerSymbol);
    } else {
      Reflect.set(globalThis, loggerSymbol, previousLogger);
    }
    if (previousRequestContext === undefined) {
      Reflect.deleteProperty(globalThis, requestContextSymbol);
    } else {
      Reflect.set(globalThis, requestContextSymbol, previousRequestContext);
    }
  });

  interface RecordedSpan {
    name: string;
    attributes: Record<string, unknown>;
    status?: { code: number; message?: string };
    ended: boolean;
  }

  // Minimal recording TracerProvider. `trace()` only needs
  // `getTracer().startActiveSpan(name, fn)` plus
  // `setAttribute(s)`/`setStatus`/`end` on the span, so we record just those.
  function recordSpans(): RecordedSpan[] {
    const spans: RecordedSpan[] = [];
    const tracer = {
      startActiveSpan(name: string, fn: (span: any) => any) {
        const record: RecordedSpan = { name, attributes: {}, ended: false };
        spans.push(record);
        return fn({
          setAttributes(attrs: Record<string, unknown>) {
            Object.assign(record.attributes, attrs);
          },
          setAttribute(key: string, value: unknown) {
            record.attributes[key] = value;
          },
          setStatus(status: { code: number; message?: string }) {
            record.status = status;
          },
          end() {
            record.ended = true;
          },
        });
      },
    };
    setTracerProvider({ getTracer: () => tracer } as any);
    return spans;
  }

  function recordEvents() {
    const events: {
      eventName?: string;
      attributes?: Record<string, unknown>;
    }[] = [];
    setLoggerProvider({
      getLogger: () => ({
        emit: (event: (typeof events)[number]) => events.push(event),
      }),
    } as any);
    return events;
  }

  it('logs direct results and failures without a tracer', async () => {
    const a = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'a',
      options: [{ value: 'on', label: 'Enabled' }],
      decide: () => 'on',
    });
    const bad = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'bad',
      decide: () => {
        throw new Error('boom');
      },
    });
    const events = recordEvents();
    const headers = new Headers();
    mocks.headers.mockReturnValueOnce(headers).mockReturnValueOnce(headers);

    await a();
    await a();
    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(bad()).rejects.toThrow('boom');

    expect(events.map((event) => [event.eventName, event.attributes])).toEqual([
      [
        'feature_flag.evaluation',
        { 'feature_flag.key': 'a', 'feature_flag.result.variant': 'Enabled' },
      ],
      [
        'feature_flag.evaluation',
        { 'feature_flag.key': 'a', 'feature_flag.result.variant': 'Enabled' },
      ],
      [
        'feature_flag.evaluation',
        { 'feature_flag.key': 'bad', 'error.type': 'general' },
      ],
    ]);
  });

  it('logs an error when a flag falls back to its defaultValue', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    const failing = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'failing',
      defaultValue: 'off',
      options: [{ value: 'off', label: 'Disabled' }],
      decide: () => {
        throw new Error('provider down');
      },
    });
    const missing = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'missing',
      defaultValue: 'off',
      options: [{ value: 'off', label: 'Disabled' }],
      decide: () => undefined as unknown as string,
    });
    const events = recordEvents();
    const headers = new Headers();
    mocks.headers.mockReturnValue(headers);
    onTestFinished(() => {
      mocks.headers.mockReset();
      mocks.headers.mockImplementation(() => new Headers());
    });

    await expect(failing()).resolves.toBe('off');
    await expect(failing()).resolves.toBe('off');
    await expect(missing()).resolves.toBe('off');

    expect(events.map((event) => event.attributes)).toEqual([
      {
        'feature_flag.key': 'failing',
        'feature_flag.result.variant': 'Disabled',
        'error.type': 'general',
        'feature_flag.result.reason': 'error',
      },
      {
        'feature_flag.key': 'failing',
        'feature_flag.result.variant': 'Disabled',
      },
      {
        'feature_flag.key': 'missing',
        'feature_flag.result.variant': 'Disabled',
      },
    ]);
  });

  it('keeps fallback telemetry on the failed flag in an automatic batch', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    const bulk = vi.fn(() => [{ value: true }, { value: 'wrong type' }]);
    const source = defineSource({
      provider: {
        metadata: { name: 'batch' },
        resolveBooleanEvaluation: vi.fn(),
        experimental_resolveBulkEvaluation: bulk,
      },
    });
    const a = flag({ key: 'a', source, defaultValue: false });
    const b = flag({ key: 'b', source, defaultValue: false });
    const spans = recordSpans();
    const events = recordEvents();
    const req = new Request('https://example.com');
    expect(await Promise.all([a(req), b(req)])).toEqual([true, false]);
    expect(bulk).toHaveBeenCalledOnce();
    expect(spans).toMatchObject([
      {
        attributes: { key: 'a', method: 'decided' },
        status: { code: 1 },
        ended: true,
      },
      {
        attributes: { key: 'b', method: 'fallback' },
        status: { code: 2 },
        ended: true,
      },
    ]);
    expect(events.map((event) => event.attributes)).toEqual([
      { 'feature_flag.key': 'a' },
      {
        'feature_flag.key': 'b',
        'error.type': 'general',
        'feature_flag.result.reason': 'error',
      },
    ]);
  });

  it('emits an evaluate span and a flag span for each flag', async () => {
    const source = defineSource({ provider: providerOf({ a: 'A', b: 'B' }) });
    const a = flag({ key: 'a', source, type: 'string' });
    const b = flag({ key: 'b', source, type: 'string' });

    const spans = recordSpans();
    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(evaluate({ a, b })).resolves.toEqual({ a: 'A', b: 'B' });

    const evaluateSpan = spans.find((s) => s.name === 'evaluate');
    expect(evaluateSpan).toBeDefined();
    expect(evaluateSpan!.attributes.flagCount).toBe(2);
    expect(evaluateSpan!.attributes).not.toHaveProperty('feature_flag.key');
    expect(evaluateSpan!.ended).toBe(true);

    expect(
      spans.filter((s) => s.name === 'flag').map((s) => s.attributes.key),
    ).toEqual(['a', 'b']);
    expect(spans.some((s) => s.name === 'batch')).toBe(false);
  });

  it('records the variant on the flag span of a flag in evaluate', async () => {
    const a = flag<string>({
      key: 'a',
      source: codeSource,
      type: 'string',
      options: [{ value: 'inline', label: 'Inline' }],
      decide: () => 'inline',
    });

    const spans = recordSpans();
    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(evaluate({ a })).resolves.toEqual({ a: 'inline' });

    expect(spans.some((s) => s.name === 'evaluate')).toBe(true);
    expect(spans.find((s) => s.name === 'flag')?.attributes).toMatchObject({
      key: 'a',
      'feature_flag.key': 'a',
      'feature_flag.result.variant': 'Inline',
    });
  });

  it('emits a flag span with the key and method for a direct app-router call', async () => {
    const a = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'my-flag',
      decide: () => 'value',
    });

    const spans = recordSpans();
    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(a()).resolves.toBe('value');

    const flagSpan = spans.find((s) => s.name === 'flag');
    expect(flagSpan).toBeDefined();
    expect(flagSpan!.attributes).toMatchObject({
      key: 'my-flag',
      'feature_flag.key': 'my-flag',
      method: 'decided',
    });
    expect(flagSpan!.attributes).not.toHaveProperty(
      'feature_flag.result.value',
    );
    expect(flagSpan!.ended).toBe(true);
  });

  it('records a variant only for a unique labeled primitive option', async () => {
    const labeled = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'labeled',
      options: [{ value: 'on', label: 'Enabled' }],
      decide: () => 'on',
    });
    const unlabeled = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'unlabeled',
      options: ['on'],
      decide: () => 'on',
    });
    const unmatched = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'unmatched',
      options: [{ value: 'off', label: 'Disabled' }],
      decide: () => 'on',
    });
    const falseValue = flag<boolean>({
      source: codeSource,
      key: 'false',
      options: [{ value: false, label: 'Disabled' }],
      decide: () => false,
    });
    const duplicate = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'duplicate',
      options: [
        { value: 'on', label: 'Enabled' },
        { value: 'on', label: 'Also enabled' },
      ],
      decide: () => 'on',
    });
    const object = flag<{ enabled: boolean }>({
      source: codeSource,
      type: 'json',
      key: 'object',
      options: [{ value: { enabled: true }, label: 'Enabled' }],
      decide: () => ({ enabled: true }),
    });
    const spans = recordSpans();

    for (const f of [
      labeled,
      unlabeled,
      unmatched,
      falseValue,
      duplicate,
      object,
    ]) {
      mocks.headers.mockReturnValueOnce(new Headers());
      await f();
    }

    expect(
      spans
        .filter((span) => span.name === 'flag')
        .map((span) => span.attributes['feature_flag.result.variant']),
    ).toEqual([
      'Enabled',
      undefined,
      undefined,
      'Disabled',
      undefined,
      undefined,
    ]);
    expect(
      spans.every(
        (span) => !Object.hasOwn(span.attributes, 'feature_flag.result.value'),
      ),
    ).toBe(true);
  });

  it('records a labeled default and no variant for a failed evaluation', async () => {
    const fallback = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'fallback',
      defaultValue: 'off',
      options: [{ value: 'off', label: 'Disabled' }],
      decide: () => undefined as any,
    });
    const failure = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'failure',
      options: [{ value: 'on', label: 'Enabled' }],
      decide: () => {
        throw new Error('boom');
      },
    });
    const spans = recordSpans();

    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(fallback()).resolves.toBe('off');
    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(failure()).rejects.toThrow('boom');

    expect(spans[0]!.attributes['feature_flag.result.variant']).toBe(
      'Disabled',
    );
    expect(spans[1]!.attributes).toMatchObject({
      key: 'failure',
      'feature_flag.key': 'failure',
    });
    expect(spans[1]!.attributes).not.toHaveProperty(
      'feature_flag.result.variant',
    );
  });

  it('records method "override" on the flag span when an override is set', async () => {
    const a = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'my-flag',
      options: [{ value: 'forced', label: 'Forced' }],
      decide: () => 'value',
    });

    const override = await encryptOverrides({ 'my-flag': 'forced' });
    const cookieMock = vi.fn((name: string) =>
      name === 'vercel-flag-overrides'
        ? { name: 'vercel-flag-overrides', value: override }
        : undefined,
    );

    const spans = recordSpans();
    mocks.headers.mockReturnValueOnce(new Headers());
    mocks.cookies.mockReturnValueOnce({ get: cookieMock });
    await expect(a()).resolves.toBe('forced');

    const flagSpan = spans.find((s) => s.name === 'flag');
    expect(flagSpan!.attributes).toMatchObject({
      key: 'my-flag',
      'feature_flag.key': 'my-flag',
      'feature_flag.result.variant': 'Forced',
      method: 'override',
    });
  });

  it('records an error on the flag span when it falls back to its defaultValue', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    const a = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'my-flag',
      defaultValue: 'off',
      decide: () => {
        throw new Error('provider down');
      },
    });

    const spans = recordSpans();
    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(a()).resolves.toBe('off');

    const flagSpan = spans.find((s) => s.name === 'flag');
    expect(flagSpan!.attributes).toMatchObject({
      key: 'my-flag',
      method: 'fallback',
      'error.type': 'general',
    });
    expect(flagSpan!.status).toEqual({ code: 2, message: 'provider down' });
    expect(flagSpan!.ended).toBe(true);
  });

  it('records method "fallback" without an error when decide returns undefined', async () => {
    const a = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'my-flag',
      defaultValue: 'off',
      decide: () => undefined as unknown as string,
    });

    const spans = recordSpans();
    mocks.headers.mockReturnValueOnce(new Headers());
    await expect(a()).resolves.toBe('off');

    const flagSpan = spans.find((s) => s.name === 'flag');
    expect(flagSpan!.attributes).toMatchObject({ method: 'fallback' });
    expect(flagSpan!.attributes).not.toHaveProperty('error.type');
    expect(flagSpan!.status).toEqual({ code: 1 });
  });

  it('keeps a cached fallback value Ok on a repeated call', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => warn.mockRestore());
    const a = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'my-flag',
      defaultValue: 'off',
      decide: () => {
        throw new Error('provider down');
      },
    });

    const spans = recordSpans();
    const headers = new Headers();
    mocks.headers.mockReturnValueOnce(headers).mockReturnValueOnce(headers);
    await a();
    await a();

    const flagSpans = spans.filter((s) => s.name === 'flag');
    expect(flagSpans.map((s) => s.attributes.method)).toEqual([
      'fallback',
      'cached',
    ]);
    expect(flagSpans.map((s) => s.status?.code)).toEqual([2, 1]);
  });

  it('records method "cached" on a repeated call within the same request', async () => {
    const decide = vi.fn(() => 'value');
    const a = flag<string>({
      source: codeSource,
      type: 'string',
      key: 'my-flag',
      decide,
    });

    // Same headers object both calls → same per-request cache key.
    const headers = new Headers();
    mocks.headers.mockReturnValueOnce(headers).mockReturnValueOnce(headers);

    const spans = recordSpans();
    await expect(a()).resolves.toBe('value');
    await expect(a()).resolves.toBe('value');
    expect(decide).toHaveBeenCalledTimes(1);

    const methods = spans
      .filter((s) => s.name === 'flag')
      .map((s) => s.attributes.method);
    expect(methods).toEqual(['decided', 'cached']);
  });

  it('precompute emits the same evaluate and flag spans as evaluate', async () => {
    const source = defineSource({ provider: providerOf({ a: 'A', b: 'B' }) });
    const a = flag({ key: 'a', source, type: 'string' });
    const b = flag({ key: 'b', source, type: 'string' });

    const spans = recordSpans();
    mocks.headers.mockReturnValueOnce(new Headers());
    await precompute([a, b]);

    const evaluateSpan = spans.find((s) => s.name === 'evaluate');
    expect(evaluateSpan).toBeDefined();
    // array overload → `flagCount` reflects the array length
    expect(evaluateSpan!.attributes.flagCount).toBe(2);
    expect(
      spans.filter((s) => s.name === 'flag').map((s) => s.attributes.key),
    ).toEqual(['a', 'b']);
  });
});
