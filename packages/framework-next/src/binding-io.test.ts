import { encryptOverrides, flag } from 'flags';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeSource } from './__fixtures__/code-source';

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';

const mocks = vi.hoisted(() => ({
  /** What ran, in order */
  order: [] as string[],
  cookie: undefined as string | undefined,
  io: vi.fn(async () => {}),
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => {
      if (name === 'vercel-flag-overrides' && mocks.cookie !== undefined) {
        return { name, value: mocks.cookie };
      }
      return undefined;
    },
  }),
}));

vi.mock('next/navigation', () => ({
  unstable_rethrow: () => {},
}));

vi.mock('next/cache', () => ({
  io: () => mocks.io(),
}));

beforeEach(() => {
  mocks.order.length = 0;
  mocks.cookie = undefined;
  mocks.io.mockReset();
  mocks.io.mockImplementation(async () => {
    mocks.order.push('io');
  });
  vi.stubEnv('FLAGS_SECRET', secret);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function createFlag() {
  return flag<boolean>({
    source: codeSource,
    key: 'io-flag',
    decide: () => false,
  });
}

describe('a flag with an override cookie in the App Router', () => {
  it('awaits io() before it reads the clock', async () => {
    mocks.cookie = await encryptOverrides({ 'io-flag': true }, secret);
    const ioFlag = createFlag();
    const now = Date.now.bind(Date);
    vi.spyOn(Date, 'now').mockImplementation(() => {
      mocks.order.push('clock');
      return now();
    });

    await expect(ioFlag()).resolves.toBe(true);

    // After the request, and again before the token is read
    expect(mocks.io).toHaveBeenCalledTimes(2);
    expect(mocks.order[0]).toBe('io');
    expect(mocks.order).toContain('clock');
  });

  it('does not resolve while io() is pending', async () => {
    // In a runtime prerender, io() does not resolve
    mocks.io.mockImplementation(() => new Promise<void>(() => {}));
    mocks.cookie = await encryptOverrides({ 'io-flag': true }, secret);
    const ioFlag = createFlag();
    const settled = vi.fn();

    ioFlag().then(settled, settled);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mocks.io).toHaveBeenCalledTimes(1);
    expect(settled).not.toHaveBeenCalled();
  });

  it('calls io() after the request, before the code of the flag, also without an override cookie', async () => {
    const ioFlag = createFlag();

    await expect(ioFlag()).resolves.toBe(false);

    // The code of a flag can read the clock or randomness, e.g. Math.random()
    expect(mocks.io).toHaveBeenCalledTimes(1);
  });
});

describe('beforeSyncIO of the binding', () => {
  /** The binding with a new module state, as in a new process */
  async function loadBinding(cache: Record<string, unknown>) {
    vi.resetModules();
    vi.doMock('next/cache', () => cache);
    const { binding } = await import('./binding');
    return binding;
  }

  afterEach(() => {
    vi.doUnmock('next/cache');
  });

  it('does nothing before the request was read', async () => {
    const binding = await loadBinding({ io: mocks.io });

    await binding.beforeSyncIO?.();

    expect(mocks.io).not.toHaveBeenCalled();
  });

  it('calls io() after the request was read', async () => {
    const binding = await loadBinding({ io: mocks.io });

    await binding.getRequest();
    await binding.beforeSyncIO?.();

    expect(mocks.io).toHaveBeenCalledTimes(1);
  });

  it('does nothing in Next.js before 16.3.0, which has no io()', async () => {
    const binding = await loadBinding({ io: undefined });

    await binding.getRequest();
    await binding.beforeSyncIO?.();

    expect(mocks.io).not.toHaveBeenCalled();
  });

  it('returns the promise from io() directly without an extra wrapper', async () => {
    const pending = Promise.resolve();
    const io = vi.fn(() => pending);
    const binding = await loadBinding({ io });

    await binding.getRequest();
    const returned = binding.beforeSyncIO?.();

    expect(returned).toBe(pending);
  });
});

describe('React.cache coalescing of the binding', () => {
  afterEach(() => {
    vi.doUnmock('react');
    vi.doUnmock('next/headers');
    vi.doUnmock('next/cache');
  });

  it('coalesces concurrent getRequest and getHeaders calls within a render scope', async () => {
    vi.resetModules();

    let scope: Map<unknown, unknown> = new Map();
    const headersSpy = vi.fn(async () => new Headers({ 'x-req': '1' }));
    const cookiesSpy = vi.fn(async () => ({
      get: () => undefined,
    }));

    vi.doMock('next/headers', () => ({
      headers: headersSpy,
      cookies: cookiesSpy,
    }));
    vi.doMock('next/cache', () => ({ io: async () => {} }));
    vi.doMock('react', () => ({
      cache: <T extends () => unknown>(fn: T): T => {
        return (() => {
          if (!scope.has(fn)) {
            scope.set(fn, fn());
          }
          return scope.get(fn);
        }) as T;
      },
    }));

    const { binding } = await import('./binding');

    const [r1, r2, r3] = await Promise.all([
      binding.getRequest(),
      binding.getRequest(),
      binding.getRequest(),
    ]);
    expect(r1).toBe(r2);
    expect(r2).toBe(r3);
    expect(headersSpy).toHaveBeenCalledTimes(1);
    expect(cookiesSpy).toHaveBeenCalledTimes(1);

    const [h1, h2] = await Promise.all([
      binding.getHeaders(),
      binding.getHeaders(),
    ]);
    expect(h1).toBe(h2);
    expect(headersSpy).toHaveBeenCalledTimes(2);

    // A new render scope reads fresh headers and cookies.
    scope = new Map();
    const r4 = await binding.getRequest();
    expect(r4).not.toBe(r1);
    expect(headersSpy).toHaveBeenCalledTimes(3);
    expect(cookiesSpy).toHaveBeenCalledTimes(2);
  });
});
