import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptOverrides } from '../lib/crypto';

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';
const signedToken = 'header.payload.signature';

const mocks = vi.hoisted(() => ({
  /** What ran, in order */
  order: [] as string[],
  cookie: undefined as string | undefined,
  io: vi.fn(async () => {}),
  verify: vi.fn(async () => ({ 'io-flag': true })),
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

vi.mock('../lib/flag-overrides-platform', () => ({
  isFlagOverridesFromPlatform: (token: string) => token === signedToken,
  verifyFlagOverridesFromPlatform: mocks.verify,
}));

/** `flags/next` with a new module state, as in a new process. */
async function loadFlag(cache: Record<string, unknown>) {
  vi.resetModules();
  vi.doMock('next/cache', () => cache);
  const { flag } = await import('.');
  return flag<boolean>({ key: 'io-flag', decide: () => false });
}

beforeEach(() => {
  mocks.order.length = 0;
  mocks.cookie = undefined;
  mocks.io.mockClear();
  mocks.verify.mockClear();
  mocks.io.mockImplementation(async () => {
    mocks.order.push('io');
  });
  mocks.verify.mockImplementation(async () => {
    mocks.order.push('verify');
    return { 'io-flag': true };
  });
  vi.stubEnv('FLAGS_SECRET', secret);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.doUnmock('next/cache');
});

describe('a flag with an override cookie in the App Router', () => {
  it('awaits io() before it reads the clock for an encrypted token', async () => {
    mocks.cookie = await encryptOverrides({ 'io-flag': true }, secret);
    const ioFlag = await loadFlag({ io: mocks.io });
    const now = Date.now.bind(Date);
    vi.spyOn(Date, 'now').mockImplementation(() => {
      mocks.order.push('clock');
      return now();
    });

    await expect(ioFlag()).resolves.toBe(true);

    expect(mocks.io).toHaveBeenCalledTimes(1);
    expect(mocks.order[0]).toBe('io');
    expect(mocks.order).toContain('clock');
  });

  it('awaits io() before it verifies a signed token', async () => {
    mocks.cookie = signedToken;
    const ioFlag = await loadFlag({ io: mocks.io });

    await expect(ioFlag()).resolves.toBe(true);

    expect(mocks.order).toEqual(['io', 'verify']);
  });

  it('does not read the token while io() is pending', async () => {
    // In a runtime prerender, io() does not resolve
    mocks.io.mockImplementation(() => new Promise<void>(() => {}));
    mocks.cookie = signedToken;
    const ioFlag = await loadFlag({ io: mocks.io });
    const settled = vi.fn();

    ioFlag().then(settled, settled);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mocks.io).toHaveBeenCalledTimes(1);
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(settled).not.toHaveBeenCalled();
  });

  it('does not call io() without an override cookie', async () => {
    const ioFlag = await loadFlag({ io: mocks.io });

    await expect(ioFlag()).resolves.toBe(false);

    expect(mocks.io).not.toHaveBeenCalled();
  });

  it('reads the token in Next.js before 16.3.0, which has no io()', async () => {
    mocks.cookie = signedToken;
    const ioFlag = await loadFlag({ io: undefined });

    await expect(ioFlag()).resolves.toBe(true);

    expect(mocks.order).toEqual(['verify']);
  });
});
