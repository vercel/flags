import { encryptOverrides, evaluate, flag } from 'flags';
import { runtime } from 'flags/runtime';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeSource } from './__fixtures__/code-source';

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';

const mocks = vi.hoisted(() => ({
  /** What ran, in order */
  order: [] as string[],
  cookie: undefined as string | undefined,
  connection: vi.fn(async () => {}),
  io: vi.fn(async () => {}),
}));

vi.mock('next/server', () => ({ connection: mocks.connection }));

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
  mocks.connection.mockReset();
  mocks.connection.mockImplementation(async () => {
    mocks.order.push('connection');
  });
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

    expect(mocks.order.slice(0, 2)).toEqual(['connection', 'io']);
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
});

describe('request boundary', () => {
  it('suspends a batch before a provider runs during a runtime prefetch', async () => {
    let resume!: () => void;
    const pending = new Promise<void>((resolve) => {
      resume = resolve;
    });
    mocks.connection.mockReturnValueOnce(pending);
    const decide = vi.fn(() => true);
    const feature = flag<boolean>({
      source: codeSource,
      key: 'feature',
      decide,
    });
    const values = evaluate([feature]);
    await vi.waitFor(() => expect(mocks.connection).toHaveBeenCalledOnce());
    expect(decide).not.toHaveBeenCalled();
    resume();
    await expect(values).resolves.toEqual([true]);
    expect(mocks.io).not.toHaveBeenCalled();
  });

  it('rejects private caches even with a known request and a previous value', async () => {
    const request = new Request('https://example.com');
    const feature = createFlag();
    await expect(feature(request)).resolves.toBe(false);
    const error = new Error(
      'connection() cannot run inside "use cache: private"',
    );
    mocks.connection.mockRejectedValue(error);
    for (const call of [
      () => feature(),
      () => feature(request),
      () => runtime.onInvoke(request, () => evaluate([feature])),
    ]) {
      await expect(call()).rejects.toMatchObject({
        name: 'FlagInCacheError',
        cause: error,
      });
    }
  });

  it('allows a supplied Pages Router request without an App Router store', async () => {
    const error = new Error('`connection` was called outside a request scope.');
    mocks.connection.mockRejectedValue(error);
    const feature = createFlag();
    await expect(feature(new Request('https://example.com'))).resolves.toBe(
      false,
    );
    await expect(feature()).rejects.toBe(error);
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

  it('does nothing in Next.js before 16.3.0, which has no io()', async () => {
    const binding = await loadBinding({ io: undefined });

    await binding.getRequest();
    await binding.beforeSyncIO?.();

    expect(mocks.io).not.toHaveBeenCalled();
  });
});
