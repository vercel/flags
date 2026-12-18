import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  type BundledDefinitions,
  createClient,
  type FlagsClient,
} from './index.default';
import { setRequestContext } from './test-utils';
import { readBundledDefinitions } from './utils/read-bundled-definitions';

vi.mock('./utils/read-bundled-definitions', () => ({
  readBundledDefinitions: vi.fn(),
}));

let warnSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

const now = 1_700_000_000_000;
const clients = new Set<FlagsClient>();
const dataFetch = vi.fn<typeof fetch>();
const streamFetch = vi.fn<typeof fetch>();
let cleanContext = () => {};

function data(version = 1, enabled = true): BundledDefinitions {
  return {
    definitions: {
      feature: {
        environments: { production: enabled ? 1 : 0 },
        variants: [false, true],
      },
    },
    segments: {},
    projectId: 'prj_review',
    environment: 'production',
    digest: String(version),
    configUpdatedAt: version,
    revision: version,
  };
}

function context(version?: number) {
  cleanContext();
  cleanContext = setRequestContext(
    version === undefined
      ? {}
      : {
          'x-vercel-flags-config-versions': `flags_prj_review=${version}`,
        },
  );
}

function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  return {
    response: new Response(body),
    push(message: unknown) {
      controller.enqueue(
        new TextEncoder().encode(`${JSON.stringify(message)}\n`),
      );
    },
    close() {
      controller.close();
    },
    fail(error: Error) {
      controller.error(error);
    },
  };
}

function client(options: Parameters<typeof createClient>[1] = {}) {
  const instance = createClient('vf_server_review', {
    buildStep: false,
    vercel: false,
    disableMetrics: true,
    datafile: data(),
    fetch: (input, init) => {
      if (String(input).endsWith('/v1/datafile')) {
        return dataFetch(input, init);
      }
      if (String(input).endsWith('/v1/stream')) {
        return streamFetch(input, init);
      }
      return Promise.resolve(new Response());
    },
    ...options,
  });
  clients.add(instance);
  return instance;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.stubEnv('VERCEL', '0');
  vi.mocked(readBundledDefinitions).mockResolvedValue({
    definitions: null,
    state: 'missing-file',
  });
  dataFetch.mockReset().mockImplementation(async () => Response.json(data()));
  streamFetch.mockReset();
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  context();
});

afterEach(async () => {
  try {
    for (const instance of clients) {
      await instance.shutdown();
    }
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  } finally {
    clients.clear();
    cleanContext();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});

const primed = (revision: number) => ({
  type: 'primed',
  revision,
  projectId: 'prj_review',
  environment: 'production',
});

function patch(overrides: Record<string, unknown> = {}) {
  return {
    type: 'patch',
    projectId: 'prj_review',
    environment: 'production',
    baseRevision: 1,
    revision: 2,
    data: {
      set: { revision: 2, configUpdatedAt: 2 },
      merge: {
        definitions: {
          set: {
            feature: {
              environments: { production: 0 },
              variants: [false, true],
            },
          },
        },
      },
    },
    ...overrides,
  };
}

function revisionHeader(call: number): string | null {
  return new Headers(streamFetch.mock.calls[call]?.[1]?.headers).get(
    'X-Revision',
  );
}

it('applies a patch to the held datafile like a datafile update', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client({ polling: false });
  const initial = instance.initialize();
  live.push(primed(1));
  await initial;
  expect((await instance.evaluate('feature')).value).toBe(true);

  live.push(patch());
  await vi.advanceTimersByTimeAsync(0);

  expect(await instance.evaluate('feature')).toMatchObject({
    value: false,
    metrics: { mode: 'streaming', cacheStatus: 'HIT' },
  });
  expect(await instance.getDatafile()).toMatchObject({
    revision: 2,
    configUpdatedAt: 2,
    projectId: 'prj_review',
  });
  expect(
    streamFetch.mock.calls[0]?.[1]?.headers &&
      new Headers(streamFetch.mock.calls[0][1].headers).get(
        'x-vercel-flags-accept-patch',
      ),
  ).toBe('1');
  expect(streamFetch).toHaveBeenCalledTimes(1);
  expect(dataFetch).not.toHaveBeenCalled();
});

it.each([
  ['other projectId', patch({ projectId: 'prj_other' })],
  ['other environment', patch({ environment: 'preview' })],
  ['wrong baseRevision', patch({ baseRevision: 5 })],
  [
    'apply throws',
    patch({
      data: {
        set: { revision: 2 },
        merge: { segments: { set: { a: 1 } }, nope: { set: { a: 1 } } },
      },
    }),
  ],
  ['wrong result revision', patch({ revision: 3 })],
] as const)('keeps the cache and reconnects once without X-Revision for a patch: %s', async (_kind, message) => {
  const first = stream();
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  const instance = client({ polling: false });
  const initial = instance.initialize();
  first.push(primed(1));
  await initial;

  first.push(message);
  await vi.advanceTimersByTimeAsync(0);

  expect(streamFetch).toHaveBeenCalledTimes(2);
  expect(revisionHeader(0)).toBe('1');
  expect(revisionHeader(1)).toBeNull();
  expect(await instance.getDatafile()).toMatchObject({
    revision: 1,
    configUpdatedAt: 1,
  });
  expect((await instance.evaluate('feature')).value).toBe(true);

  // A failing patch on the reconnected stream does not reconnect again.
  second.push(message);
  await vi.advanceTimersByTimeAsync(0);
  expect(streamFetch).toHaveBeenCalledTimes(2);

  // A full datafile ends the withholding; revisions are sent again.
  second.push({ type: 'datafile', data: data(2, false) });
  await vi.advanceTimersByTimeAsync(0);
  expect((await instance.evaluate('feature')).value).toBe(false);
  second.close();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(streamFetch).toHaveBeenCalledTimes(3);
  expect(revisionHeader(2)).toBe('2');
  expect(dataFetch).not.toHaveBeenCalled();
});

it('reconnects without X-Revision for a patch when no datafile is held', async () => {
  const first = stream();
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  const instance = client({ polling: false, datafile: undefined });
  const initial = instance.initialize();
  first.push(patch());
  await vi.advanceTimersByTimeAsync(0);
  expect(streamFetch).toHaveBeenCalledTimes(2);
  expect(revisionHeader(1)).toBeNull();
  second.push({ type: 'datafile', data: data(2, false) });
  await initial;
  expect(await instance.getDatafile()).toMatchObject({ revision: 2 });
});

it('reconnects for a full datafile when the cache does not store the patch result', async () => {
  const first = stream();
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  const instance = client({ polling: false });
  const initial = instance.initialize();
  first.push(primed(1));
  await initial;

  // The same configUpdatedAt: the cache's version guard keeps revision 1.
  first.push(patch({ data: { set: { revision: 2, configUpdatedAt: 1 } } }));
  await vi.advanceTimersByTimeAsync(0);
  expect(streamFetch).toHaveBeenCalledTimes(2);
  expect(revisionHeader(1)).toBeNull();

  second.push({ type: 'datafile', data: data(2, false) });
  await vi.advanceTimersByTimeAsync(0);
  expect(await instance.getDatafile()).toMatchObject({ revision: 2 });
  expect(streamFetch).toHaveBeenCalledTimes(2);
});

it('is unaffected by a server that never sends patches', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client({ polling: false });
  const initial = instance.initialize();
  live.push({ type: 'datafile', data: data(2, false) });
  await initial;
  live.push({ type: 'ping' });
  live.push({ type: 'unknown-future-message' });
  await vi.advanceTimersByTimeAsync(0);
  expect((await instance.evaluate('feature')).value).toBe(false);
  expect(streamFetch).toHaveBeenCalledTimes(1);
});
