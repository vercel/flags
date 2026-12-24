import { afterEach, describe, expect, it, vi } from 'vitest';

const datafile = {
  environment: 'production',
  projectId: 'prj_test',
  revision: 1,
  definitions: {
    'flag-a': {
      variants: [false, true],
      environments: { production: 1 },
    },
    'flag-b': {
      variants: [false, true],
      environments: { production: 0 },
    },
  },
};

async function loadNextEntry(cacheMock: Record<string, unknown>) {
  vi.resetModules();
  vi.doMock('next/cache', () => cacheMock);
  vi.doMock('next/server', () => ({ after: () => {} }));
  return import('./index.next-js');
}

afterEach(() => {
  vi.doUnmock('next/cache');
  vi.doUnmock('next/server');
  vi.restoreAllMocks();
});

describe('index.next-js', () => {
  it('uses next/cache io() instead of cacheLife when io is available', async () => {
    const io = vi.fn(async () => {});
    const cacheLife = vi.fn();
    const { createClient } = await loadNextEntry({ io, cacheLife });

    const client = createClient('vf_server_test', {
      stream: false,
      polling: false,
      datafile,
    });

    const single = await client.evaluate('flag-a', false, {
      targetingKey: 'user-1',
    });
    expect(single.value).toBe(true);

    const bulk = await client.bulkEvaluate(
      [
        { key: 'flag-a', defaultValue: false },
        { key: 'flag-b', defaultValue: false },
      ],
      { targetingKey: 'user-1' },
    );
    expect(bulk['flag-a']?.value).toBe(true);
    expect(bulk['flag-b']?.value).toBe(false);

    // initialize + evaluate + bulkEvaluate each pass through io()
    expect(io).toHaveBeenCalledTimes(3);
    expect(cacheLife).not.toHaveBeenCalled();
  });

  it('suspends evaluation while next/cache io() is pending', async () => {
    const io = vi.fn(() => new Promise<void>(() => {}));
    const { createClient } = await loadNextEntry({ io, cacheLife: vi.fn() });

    const client = createClient('vf_server_test', {
      stream: false,
      polling: false,
      datafile,
    });

    const settled = vi.fn();
    void client.evaluate('flag-a', false).then(settled, settled);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(io).toHaveBeenCalledTimes(1);
    expect(settled).not.toHaveBeenCalled();
  });

  it('continues evaluating when io() rejects inside Next.js after()', async () => {
    const io = vi.fn(() => {
      throw new Error(
        'Route / used `io()` inside `after()` while rendering. The `io()` function is not allowed in this scope.',
      );
    });
    const { createClient } = await loadNextEntry({ io, cacheLife: vi.fn() });

    const client = createClient('vf_server_test', {
      stream: false,
      polling: false,
      datafile,
    });

    const result = await client.evaluate('flag-a', false);
    expect(result.value).toBe(true);
    expect(io).toHaveBeenCalled();
  });

  it('rethrows unrelated errors from io()', async () => {
    const boom = new Error('unexpected io failure');
    const io = vi.fn(() => {
      throw boom;
    });
    const { createClient } = await loadNextEntry({ io, cacheLife: vi.fn() });

    const client = createClient('vf_server_test', {
      stream: false,
      polling: false,
      datafile,
    });

    await expect(client.evaluate('flag-a', false)).rejects.toBe(boom);
  });

  it('falls back to cacheLife wrappers on Next.js versions without io()', async () => {
    const cacheLife = vi.fn();
    const { createClient } = await loadNextEntry({ io: undefined, cacheLife });

    const client = createClient('vf_server_test', {
      stream: false,
      polling: false,
      datafile,
    });

    const result = await client.evaluate('flag-a', false);
    expect(result.value).toBe(true);
    expect(cacheLife).toHaveBeenCalledWith({ revalidate: 0, expire: 0 });
    expect(cacheLife).toHaveBeenCalledWith({ stale: 60 });
  });
});
