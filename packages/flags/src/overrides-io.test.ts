import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeSource } from './__fixtures__/provider';
import { flag } from './index';
import { encryptOverrides } from './lib/crypto';
import { type FrameworkBinding, setFramework } from './lib/framework';
import type { ReadonlyHeaders } from './spec-extension/adapters/headers';

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';
const signedToken = 'header.payload.signature';

const mocks = vi.hoisted(() => ({
  /** What ran, in order */
  order: [] as string[],
  beforeSyncIO: vi.fn(async () => {}),
  verify: vi.fn(async () => ({ 'io-flag': true })),
}));

vi.mock('./lib/flag-overrides-platform', () => ({
  isFlagOverridesFromPlatform: (token: string) => token === signedToken,
  verifyFlagOverridesFromPlatform: mocks.verify,
}));

/** A binding for one request with the given override cookie */
function requestWith(
  cookie: string | undefined,
  options: { withBeforeSyncIO: boolean } = { withBeforeSyncIO: true },
): void {
  const headers = new Headers(
    cookie === undefined ? {} : { cookie: `vercel-flag-overrides=${cookie}` },
  );
  const binding: FrameworkBinding = {
    name: 'test',
    getHeaders: async () => headers as unknown as ReadonlyHeaders,
    getRequest: async () => ({
      headers: headers as unknown as ReadonlyHeaders,
    }),
    isFrameworkSignal: () => false,
    ...(options.withBeforeSyncIO ? { beforeSyncIO: mocks.beforeSyncIO } : {}),
  };
  setFramework(binding);
}

function createFlag() {
  return flag<boolean>({
    source: codeSource,
    key: 'io-flag',
    decide: () => false,
  });
}

beforeEach(() => {
  mocks.order.length = 0;
  mocks.beforeSyncIO.mockReset();
  mocks.verify.mockReset();
  mocks.beforeSyncIO.mockImplementation(async () => {
    mocks.order.push('beforeSyncIO');
  });
  mocks.verify.mockImplementation(async () => {
    mocks.order.push('verify');
    return { 'io-flag': true };
  });
  vi.stubEnv('FLAGS_SECRET', secret);
});

afterEach(() => {
  setFramework(undefined);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('a flag with an override cookie', () => {
  it('awaits beforeSyncIO of the framework before it reads the clock for an encrypted token', async () => {
    requestWith(await encryptOverrides({ 'io-flag': true }, secret));
    const ioFlag = createFlag();
    const now = Date.now.bind(Date);
    vi.spyOn(Date, 'now').mockImplementation(() => {
      mocks.order.push('clock');
      return now();
    });

    await expect(ioFlag()).resolves.toBe(true);

    // After the request, and again before the token is read
    expect(mocks.beforeSyncIO).toHaveBeenCalledTimes(2);
    expect(mocks.order[0]).toBe('beforeSyncIO');
    expect(mocks.order).toContain('clock');
  });

  it('awaits beforeSyncIO of the framework before it verifies a signed token', async () => {
    requestWith(signedToken);
    const ioFlag = createFlag();

    await expect(ioFlag()).resolves.toBe(true);

    expect(mocks.order).toEqual(['beforeSyncIO', 'beforeSyncIO', 'verify']);
  });

  it('does not read the token while beforeSyncIO is pending', async () => {
    // e.g. io() of Next.js in a runtime prerender, which does not resolve
    mocks.beforeSyncIO.mockImplementation(() => new Promise<void>(() => {}));
    requestWith(signedToken);
    const ioFlag = createFlag();
    const settled = vi.fn();

    ioFlag().then(settled, settled);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mocks.beforeSyncIO).toHaveBeenCalledTimes(1);
    expect(mocks.verify).not.toHaveBeenCalled();
    expect(settled).not.toHaveBeenCalled();
  });

  it('calls beforeSyncIO only after the request without an override cookie', async () => {
    requestWith(undefined);
    const ioFlag = createFlag();

    await expect(ioFlag()).resolves.toBe(false);

    expect(mocks.beforeSyncIO).toHaveBeenCalledTimes(1);
  });

  it('reads the token with a framework without beforeSyncIO', async () => {
    requestWith(signedToken, { withBeforeSyncIO: false });
    const ioFlag = createFlag();

    await expect(ioFlag()).resolves.toBe(true);

    expect(mocks.order).toEqual(['verify']);
  });
});
