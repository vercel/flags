import { getVercelOidcToken } from '@vercel/oidc';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type BundledDefinitions,
  type CreateClientOptions,
  createClient,
  type FlagsClient,
} from './index.default';
import { readBundledDefinitions } from './utils/read-bundled-definitions';

vi.mock('@vercel/oidc', () => ({ getVercelOidcToken: vi.fn() }));
vi.mock('./utils/read-bundled-definitions', () => ({
  readBundledDefinitions: vi.fn(),
}));
vi.mock('./lib/report-value', () => ({ internalReportValue: vi.fn() }));

function data(overrides: Partial<BundledDefinitions> = {}): BundledDefinitions {
  return {
    definitions: {
      flagA: { environments: { production: 1 }, variants: [false, true] },
    },
    segments: {},
    environment: 'production',
    projectId: 'prj_123',
    configUpdatedAt: 10,
    revision: 7,
    digest: 'test',
    ...overrides,
  };
}

function primed(overrides: Record<string, unknown> = {}) {
  return {
    type: 'primed',
    revision: 7,
    projectId: 'prj_123',
    environment: 'production',
    ...overrides,
  };
}

// Use real NDJSON decoding, including malformed field values from the server.
function mockStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  const raw = (line: string) => {
    controller.enqueue(new TextEncoder().encode(`${line}\n`));
  };
  return {
    response: new Response(body),
    raw,
    push: (message: unknown) => raw(JSON.stringify(message)),
    fail: (error: Error) => controller.error(error),
    close: () => controller.close(),
  };
}

const streamFetch = vi.fn<typeof fetch>();
const fetchMock = vi.fn<typeof fetch>();
const dataFetch = vi.fn<typeof fetch>();
let clients: FlagsClient[];
let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

function client(options: CreateClientOptions = {}, oidc = false): FlagsClient {
  const instance = createClient(oidc ? undefined : 'vf_server_fake', {
    buildStep: false,
    stream: { initTimeoutMs: 3_000 },
    // Streaming must remain exclusive even with polling configured.
    polling: { intervalMs: 30_000, initTimeoutMs: 3_000 },
    fetch: fetchMock,
    disableMetrics: true,
    ...options,
  });
  clients.push(instance);
  return instance;
}

async function start(options: CreateClientOptions = {}, oidc = false) {
  const stream = mockStream();
  streamFetch.mockResolvedValueOnce(stream.response);
  const instance = client(options, oidc);
  const evaluation = instance.evaluate('flagA');
  stream.push({ type: 'datafile', data: data() });
  await vi.advanceTimersByTimeAsync(0);
  expect(await evaluation).toMatchObject({
    value: true,
    metrics: { source: 'in-memory', mode: 'streaming' },
  });
  return { instance, stream };
}

function expectRequests(attempts: string[], revision: string | null = '7') {
  expect(streamFetch).toHaveBeenCalledTimes(attempts.length);
  for (const [index, attempt] of attempts.entries()) {
    const [url, init] = streamFetch.mock.calls[index]!;
    expect(url).toBe('https://flags.vercel.com/v1/stream');
    const headers = new Headers(init?.headers);
    expect(headers.get('X-Retry-Attempt')).toBe(attempt);
    expect(headers.get('X-Revision')).toBe(index === 0 ? null : revision);
  }
}

async function expectExpired(instance: FlagsClient, error: Error) {
  await expect(instance.evaluate('flagA')).rejects.toBe(error);
  await expect(instance.getDatafile()).rejects.toBe(error);
}

function expectInitTimeout(pollTimedOut = false) {
  const warnings = [
    [
      '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
    ],
  ];
  if (pollTimedOut) {
    warnings.push([
      '@vercel/flags-core: Polling initialization timeout, falling back while continuing to poll in the background',
    ]);
  }
  expect(warnSpy.mock.calls).toEqual(warnings);
  warnSpy.mockClear();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  vi.spyOn(Math, 'random').mockReturnValue(0);
  clients = [];
  streamFetch
    .mockReset()
    .mockRejectedValue(new Error('unexpected stream fetch'));
  // A failed fallback poll settles startup without confirming stream recovery.
  dataFetch
    .mockReset()
    .mockImplementation(async () => new Response(null, { status: 403 }));
  fetchMock.mockReset().mockImplementation((input, init) => {
    if (String(input).endsWith('/v1/stream')) return streamFetch(input, init);
    if (String(input).endsWith('/v1/datafile')) {
      return dataFetch(input, init);
    }
    return Promise.reject(new Error(`Unexpected fetch: ${String(input)}`));
  });
  vi.mocked(readBundledDefinitions).mockReset().mockResolvedValue({
    state: 'missing-file',
    definitions: null,
  });
  vi.mocked(getVercelOidcToken)
    .mockReset()
    .mockResolvedValue('test-oidc-token');
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  try {
    for (const instance of clients) await instance.shutdown();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

describe('stream stale-if-error through the public API', () => {
  it.each([
    { projectId: 'prj_other' },
    { environment: 'development' },
  ])('reconnects once without X-Revision when primed names another identity %j', async (override) => {
    const { instance, stream } = await start({ staleIfError: 0 });
    const snapshot = await instance.getDatafile();
    const reconnect = mockStream();
    streamFetch.mockResolvedValueOnce(reconnect.response);

    stream.push(primed(override));
    await vi.advanceTimersByTimeAsync(0);

    // One immediate reconnect, no X-Revision, and the current data keeps serving.
    expect(streamFetch).toHaveBeenCalledTimes(2);
    const headers = new Headers(streamFetch.mock.calls[1]![1]?.headers);
    expect(headers.has('X-Revision')).toBe(false);
    expect((await instance.getDatafile()).definitions).toBe(
      snapshot.definitions,
    );

    // The full datafile replaces the cache although it is not newer.
    reconnect.push({
      type: 'datafile',
      data: data({
        ...override,
        configUpdatedAt: 5,
        revision: 3,
        definitions: {
          flagA: {
            environments: { production: 0, development: 0 },
            variants: [false, true],
          },
        },
      }),
    });
    await vi.advanceTimersByTimeAsync(0);
    const replaced = await instance.getDatafile();
    expect(replaced).toMatchObject({ ...override, revision: 3 });
    expect(await instance.evaluate('flagA')).toMatchObject({ value: false });

    // Later reconnects send the new revision again.
    reconnect.close();
    const third = mockStream();
    streamFetch.mockResolvedValueOnce(third.response);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(streamFetch).toHaveBeenCalledTimes(3);
    const thirdHeaders = new Headers(streamFetch.mock.calls[2]![1]?.headers);
    expect(thirdHeaders.get('X-Revision')).toBe('3');
  });

  it('does not reconnect again while a full datafile is awaited', async () => {
    const { stream } = await start({ staleIfError: 0 });
    const reconnect = mockStream();
    streamFetch.mockResolvedValueOnce(reconnect.response);
    stream.push(primed({ environment: 'development' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(streamFetch).toHaveBeenCalledTimes(2);

    // A repeated mismatch before any data must not start a loop.
    reconnect.push(primed({ environment: 'development' }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(streamFetch).toHaveBeenCalledTimes(2);
  });

  it('does not reconnect when primed has the same identity and another revision', async () => {
    const { instance, stream } = await start({ staleIfError: 0 });
    stream.push(primed({ revision: 8 }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(streamFetch).toHaveBeenCalledTimes(1);
    expect((await instance.evaluate('flagA')).value).toBe(true);
  });

  it.each([
    'ping',
    'primed',
  ] as const)('resets stream freshness on %s without changing the fetched snapshot', async (type) => {
    dataFetch.mockImplementation(() => new Promise<Response>(() => {}));
    const { instance, stream } = await start({ staleIfError: 0 });
    const initial = await instance.evaluate('flagA');
    const snapshot = await instance.getDatafile();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await instance.evaluate('flagA')).toEqual(initial);
    expect((await instance.getDatafile()).metrics.cacheStatus).toBe('HIT');
    await vi.advanceTimersByTimeAsync(1);
    expect(await instance.evaluate('flagA')).toEqual({
      ...initial,
      metrics: { ...initial.metrics, cacheStatus: 'STALE' },
    });
    expect((await instance.getDatafile()).metrics.cacheStatus).toBe('STALE');

    stream.push(type === 'ping' ? { type } : primed());
    await vi.advanceTimersByTimeAsync(0);
    expect(await instance.evaluate('flagA')).toEqual(initial);
    const confirmed = await instance.getDatafile();
    expect(confirmed).toEqual(snapshot);
    expect(confirmed.definitions).toBe(snapshot.definitions);
    expect(confirmed.fetchedAt).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await instance.evaluate('flagA')).metrics?.cacheStatus).toBe('HIT');
    await vi.advanceTimersByTimeAsync(1);
    expect((await instance.evaluate('flagA')).metrics?.cacheStatus).toBe(
      'STALE',
    );
    expectRequests(['0']);
  });

  it('does not renew stream freshness on an invalid confirmation', async () => {
    dataFetch.mockImplementation(() => new Promise<Response>(() => {}));
    const { instance, stream } = await start();
    const snapshot = await instance.getDatafile();
    await vi.advanceTimersByTimeAsync(60_001);
    for (const override of [
      { revision: 6 },
      { projectId: undefined },
      { environment: undefined },
    ]) {
      stream.push(primed(override));
      await vi.advanceTimersByTimeAsync(0);
      expect((await instance.evaluate('flagA')).metrics?.cacheStatus).toBe(
        'STALE',
      );
      expect(await instance.getDatafile()).toEqual({
        ...snapshot,
        metrics: {
          ...snapshot.metrics,
          cacheStatus: 'STALE',
        },
      });
    }
    expectRequests(['0']);
  });

  it.each([
    undefined,
    Infinity,
  ])('retains unlimited fallback for %s', async (staleIfError) => {
    const { instance, stream } = await start({ staleIfError });
    const snapshot = await instance.getDatafile();
    const failure = new Error('offline');
    streamFetch.mockRejectedValue(failure);
    stream.fail(failure);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(await instance.evaluate('flagA')).toMatchObject({ value: true });
    await vi.advanceTimersByTimeAsync(0);
    expect((await instance.getDatafile()).definitions).toBe(
      snapshot.definitions,
    );
    await vi.advanceTimersByTimeAsync(0);
    // Each degraded read revalidates the stale entry over HTTP. The attempts
    // fail and are logged while the unlimited allowance keeps serving the cache.
    expect(dataFetch).toHaveBeenCalledTimes(2);
    expect(errorSpy).toHaveBeenCalledTimes(2);
    errorSpy.mockClear();
    expectRequests(['0', '1', '2', '3', '4', '5', '6', '7']);
  });

  it('keeps the first-error deadline through retries and unconfirmed messages, then recovers on ping', async () => {
    const { instance, stream } = await start({ staleIfError: 3 });
    const snapshot = await instance.getDatafile();
    const first = new Error('first stream read failed');
    const repeated = new Error('reconnect failed');
    const reconnect = mockStream();
    streamFetch
      .mockRejectedValueOnce(repeated)
      .mockResolvedValueOnce(reconnect.response);
    stream.fail(first);
    await vi.advanceTimersByTimeAsync(0);
    expect(await instance.evaluate('flagA')).toMatchObject({ value: true });
    await vi.advanceTimersByTimeAsync(999);
    expectRequests(['0']);
    await vi.advanceTimersByTimeAsync(1);
    expectRequests(['0', '1']);
    await vi.advanceTimersByTimeAsync(999);
    expectRequests(['0', '1']);
    await vi.advanceTimersByTimeAsync(1);
    expectRequests(['0', '1', '2']);
    // A mismatched primed message emits connected but does not confirm the cached snapshot.
    reconnect.push(primed({ revision: 6 }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await instance.evaluate('flagA')).toMatchObject({
      value: true,
      metrics: {
        mode: 'streaming',
        connectionState: 'connected',
        cacheStatus: 'STALE',
      },
    });
    expect((await instance.getDatafile()).configUpdatedAt).toBe(10);
    await vi.advanceTimersByTimeAsync(1);
    await expectExpired(instance, first);
    const fallback = {
      value: false,
      variantId: null,
      reason: 'error',
      errorMessage: first.message,
    };
    expect(await instance.evaluate('flagA', false)).toEqual(fallback);
    expect(
      await instance.bulkEvaluate([
        { key: 'flagA', defaultValue: false },
        { key: 'missing' },
      ]),
    ).toEqual({
      flagA: fallback,
      missing: { ...fallback, value: undefined },
    });
    reconnect.push({ type: 'ping' });
    await vi.advanceTimersByTimeAsync(0);
    expect(await instance.evaluate('flagA')).toMatchObject({
      value: true,
      metrics: { cacheStatus: 'HIT' },
    });
    const recovered = await instance.getDatafile();
    expect(recovered).toEqual(snapshot);
    expect(recovered.definitions).toBe(snapshot.definitions);
    expect(recovered.fetchedAt).toBe(0);
    expectRequests(['0', '1', '2']);
  });

  it.each([
    10,
    '10',
    11,
  ])('recovers on stream configUpdatedAt %s, replacing only accepted data', async (configUpdatedAt) => {
    const { instance, stream } = await start({ staleIfError: 0 });
    const snapshot = await instance.getDatafile();
    const reconnect = mockStream();
    streamFetch.mockResolvedValueOnce(reconnect.response);
    const failure = new Error('outage');
    stream.fail(failure);
    await vi.advanceTimersByTimeAsync(0);
    await expectExpired(instance, failure);
    await vi.advanceTimersByTimeAsync(1_000);
    await expectExpired(instance, failure); // HTTP 200 alone is not recovery.
    reconnect.push({
      type: 'datafile',
      data: data({
        configUpdatedAt: configUpdatedAt as number,
        revision: 8,
        definitions: {
          flagA: {
            environments: { production: 0, development: 0 },
            variants: [false, true],
          },
        },
      }),
    });
    await vi.advanceTimersByTimeAsync(0);
    const replaced = configUpdatedAt === 11;
    expect((await instance.evaluate('flagA')).value).toBe(!replaced);
    const recovered = await instance.getDatafile();
    expect(recovered.revision).toBe(replaced ? 8 : 7);
    if (replaced) {
      expect(recovered.definitions).not.toBe(snapshot.definitions);
    } else {
      expect(recovered.definitions).toBe(snapshot.definitions);
      expect(recovered.segments).toBe(snapshot.segments);
    }
    const second = new Error('second outage');
    reconnect.fail(second);
    await vi.advanceTimersByTimeAsync(0);
    await expectExpired(instance, second);
    expectRequests(['0', '1']);
  });

  it('uses a retained revision after expiry, confirms primed without replacement, and starts a fresh second allowance', async () => {
    const { instance, stream } = await start({ staleIfError: 0.1 });
    const snapshot = await instance.getDatafile();
    const reconnect = mockStream();
    streamFetch.mockResolvedValueOnce(reconnect.response);
    const first = new Error('first outage');
    stream.fail(first);
    await vi.advanceTimersByTimeAsync(101);
    await expectExpired(instance, first);
    expectRequests(['0']);
    await vi.advanceTimersByTimeAsync(899);
    expectRequests(['0', '1']);
    await expectExpired(instance, first);
    reconnect.push(primed());
    await vi.advanceTimersByTimeAsync(0);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    const recovered = await instance.getDatafile();
    expect(recovered.definitions).toBe(snapshot.definitions);
    expect(recovered.segments).toBe(snapshot.segments);
    expect(recovered.metrics).toMatchObject({
      source: 'in-memory',
      mode: 'streaming',
    });
    const second = new Error('second outage');
    reconnect.fail(second);
    await vi.advanceTimersByTimeAsync(100);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    expect((await instance.getDatafile()).definitions).toBe(
      snapshot.definitions,
    );
    await vi.advanceTimersByTimeAsync(1);
    await expectExpired(instance, second);
    expectRequests(['0', '1']);
  });

  it('rejects old, unequal, malformed, missing, nonfinite, or malformed primed confirmations', async () => {
    const { instance, stream } = await start({ staleIfError: 0 });
    const snapshot = await instance.getDatafile();
    const reconnect = mockStream();
    streamFetch.mockResolvedValueOnce(reconnect.response);
    const failure = new Error('outage');
    stream.fail(failure);
    await vi.advanceTimersByTimeAsync(1_000);
    for (const override of [
      { revision: 6 },
      { revision: 8 },
      { revision: '7' },
      { revision: 'invalid' },
      { revision: null },
      { revision: undefined },
      { projectId: undefined },
      { environment: undefined },
    ]) {
      reconnect.push(primed(override));
      await vi.advanceTimersByTimeAsync(0);
      await expectExpired(instance, failure);
    }
    // JSON supports overflowing numeric literals; stringify(Infinity) is null.
    for (const revision of ['1e400', '-1e400']) {
      reconnect.raw(
        `{"type":"primed","revision":${revision},"projectId":"prj_123","environment":"production"}`,
      );
      await vi.advanceTimersByTimeAsync(0);
      await expectExpired(instance, failure);
    }
    reconnect.push(primed());
    await vi.advanceTimersByTimeAsync(0);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    expect((await instance.getDatafile()).definitions).toBe(
      snapshot.definitions,
    );
    expectRequests(['0', '1']);
  });

  it.each([
    '7',
    undefined,
    Infinity,
  ])('cannot confirm a retained nonnumeric or nonfinite revision %s', async (revision) => {
    const supplied = data({ revision: revision as number, fetchedAt: 0 });
    const stream = mockStream();
    const reconnect = mockStream();
    streamFetch
      .mockResolvedValueOnce(stream.response)
      .mockResolvedValueOnce(reconnect.response);
    const instance = client({ datafile: supplied, staleIfError: 0 });
    const initial = instance.evaluate('flagA');
    stream.push(primed());
    await vi.advanceTimersByTimeAsync(0);
    expect((await initial).value).toBe(true);
    const failure = new Error('outage');
    stream.fail(failure);
    await vi.advanceTimersByTimeAsync(1_000);
    if (revision === Infinity) {
      reconnect.raw(
        '{"type":"primed","revision":1e400,"projectId":"prj_123","environment":"production"}',
      );
    } else {
      reconnect.push(primed({ revision }));
    }
    await vi.advanceTimersByTimeAsync(0);
    await expectExpired(instance, failure);
    reconnect.push({ type: 'datafile', data: data({ configUpdatedAt: 11 }) });
    await vi.advanceTimersByTimeAsync(0);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    expect((await instance.getDatafile()).definitions).not.toBe(
      supplied.definitions,
    );
    expect(streamFetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    { configUpdatedAt: 9 },
  ])('recovers on rejected stream data %j without replacing the snapshot', async (override) => {
    const { instance, stream } = await start({ staleIfError: 0 });
    const snapshot = await instance.getDatafile();
    const reconnect = mockStream();
    streamFetch.mockResolvedValueOnce(reconnect.response);
    const failure = new Error('outage');
    stream.fail(failure);
    await vi.advanceTimersByTimeAsync(1_000);
    await expectExpired(instance, failure);
    // The version guard keeps the snapshot, but the stream delivered data again.
    reconnect.push({ type: 'datafile', data: data(override) });
    await vi.advanceTimersByTimeAsync(0);
    expect(await instance.evaluate('flagA')).toMatchObject({
      value: true,
      metrics: { mode: 'streaming', cacheStatus: 'HIT' },
    });
    const recovered = await instance.getDatafile();
    expect(recovered.definitions).toBe(snapshot.definitions);
    expect(recovered.configUpdatedAt).toBe(10);
    expectRequests(['0', '1']);
  });

  it.each([
    'provided',
    'bundled',
  ] as const)('does not renew an exhausted allowance when initialization falls back to a %s seed', async (seed) => {
    const supplied = data();
    if (seed === 'bundled') {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: supplied,
      });
    }
    const failure = new Error('initial connection failed');
    const reconnect = mockStream();
    streamFetch
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(reconnect.response);
    const instance = client({
      staleIfError: 0,
      ...(seed === 'provided' ? { datafile: supplied } : {}),
    });
    const evaluation = instance.evaluate('flagA', false);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await evaluation).toEqual({
      value: false,
      variantId: null,
      reason: 'error',
      errorMessage: failure.message,
    });
    expectInitTimeout();
    await expectExpired(instance, failure);
    reconnect.push(primed());
    await vi.advanceTimersByTimeAsync(0);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    const recovered = await instance.getDatafile();
    expect(recovered.definitions).toBe(supplied.definitions);
    expect(recovered.metrics.source).toBe(
      seed === 'provided' ? 'in-memory' : 'embedded',
    );
    expect(streamFetch).toHaveBeenCalledTimes(2);
    for (const [, init] of streamFetch.mock.calls) {
      expect(new Headers(init?.headers).get('X-Revision')).toBe('7');
    }
  });

  it('does not start SIE on initialization timeout or ping, but does on a late failure', async () => {
    dataFetch.mockImplementation(() => new Promise<Response>(() => {}));
    const stream = mockStream();
    streamFetch.mockResolvedValueOnce(stream.response);
    const supplied = data();
    const waitUntil = vi.fn();
    const instance = client({ datafile: supplied, staleIfError: 0, waitUntil });
    const initialized = vi.fn();
    const initialization = Promise.resolve(instance.initialize()).then(
      initialized,
    );
    await vi.advanceTimersByTimeAsync(2_999);
    stream.push({ type: 'ping' });
    await vi.advanceTimersByTimeAsync(0);
    expect(initialized).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await initialization;
    expect(initialized).toHaveBeenCalledOnce();
    expectInitTimeout();
    await vi.advanceTimersByTimeAsync(9_999);
    // Pings before the first datafile do not confirm the seed, so the degraded
    // read revalidates it once in the background. A same-version response
    // confirms the cache without replacing it or starting the allowance.
    dataFetch.mockResolvedValueOnce(Response.json(data()));
    expect((await instance.evaluate('flagA')).value).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(dataFetch).toHaveBeenCalledTimes(1);
    expect((await instance.getDatafile()).definitions).toBe(
      supplied.definitions,
    );
    expect(dataFetch).toHaveBeenCalledTimes(1);
    const reconnect = mockStream();
    streamFetch.mockResolvedValueOnce(reconnect.response);
    const failure = new Error('late stream failure');
    stream.fail(failure);
    await vi.advanceTimersByTimeAsync(0);
    await expectExpired(instance, failure);
    // A long-lived connection has already satisfied the minimum retry gap.
    expect(streamFetch).toHaveBeenCalledTimes(2);
    expect(
      new Headers(streamFetch.mock.calls[1]![1]?.headers).get('X-Revision'),
    ).toBe('7');
  });

  it('records a clean disconnect immediately with zero and does not renew on repeated closes', async () => {
    const { instance, stream } = await start({ staleIfError: 0 });
    const reconnect = mockStream();
    streamFetch.mockResolvedValueOnce(reconnect.response);
    stream.close();
    await vi.advanceTimersByTimeAsync(0);
    const failure = await instance
      .evaluate('flagA')
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).toMatchObject({ message: 'stream: disconnected' });
    await expectExpired(instance, failure as Error);
    await vi.advanceTimersByTimeAsync(1_000);
    reconnect.close();
    await vi.advanceTimersByTimeAsync(0);
    await expectExpired(instance, failure as Error);
    expectRequests(['0', '1']);
  });

  it('starts a new SIE allowance when a recovered stream closes again', async () => {
    const { instance, stream } = await start({ staleIfError: 0.1 });
    const reconnect = mockStream();
    const third = mockStream();
    streamFetch
      .mockResolvedValueOnce(reconnect.response)
      .mockResolvedValueOnce(third.response);
    stream.close();
    await vi.advanceTimersByTimeAsync(100);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    const failure = await instance
      .evaluate('flagA')
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).toMatchObject({ message: 'stream: disconnected' });
    await expectExpired(instance, failure as Error);

    await vi.advanceTimersByTimeAsync(899);
    reconnect.push(primed());
    await vi.advanceTimersByTimeAsync(0);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    reconnect.close();
    await vi.advanceTimersByTimeAsync(100);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    const second = await instance
      .evaluate('flagA')
      .catch((error: unknown) => error);
    expect(second).toBeInstanceOf(Error);
    expect(second).toMatchObject({ message: 'stream: disconnected' });
    expect(second).not.toBe(failure);
    await expectExpired(instance, second as Error);
    await vi.advanceTimersByTimeAsync(899);
    expectRequests(['0', '1', '1']);
  });

  it('stops silently on terminal 401 without replacing the first error or renewing its deadline', async () => {
    const { instance, stream } = await start({ staleIfError: 1 });
    const first = new Error('stream failed before unauthorized reconnect');
    streamFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    stream.fail(first);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    await expectExpired(instance, first);
    await vi.advanceTimersByTimeAsync(60_000);
    expectRequests(['0', '1']);
  });

  it('fast-fails initial 401 against a zero allowance without retries or timeout logging', async () => {
    streamFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    const instance = client({ datafile: data(), staleIfError: 0 });
    const failure = await instance
      .evaluate('flagA')
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).toMatchObject({ message: 'stream: unauthorized (401)' });
    await expectExpired(instance, failure as Error);
    expect(Date.now()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(streamFetch).toHaveBeenCalledTimes(1);
  });

  it('skips polling when the stream has no OIDC token', async () => {
    vi.mocked(getVercelOidcToken).mockRejectedValue(
      new Error(
        'project.json not found, have you linked your project with `vc link?`',
      ),
    );
    const instance = client({ datafile: data(), staleIfError: 0 }, true);
    const evaluation = instance
      .evaluate('flagA')
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    const failure = await evaluation;
    expect(failure).toMatchObject({
      message: 'stream: token resolution failed',
      cause: expect.objectContaining({
        message: expect.stringContaining(
          '@vercel/flags-core: Failed to get OIDC token.',
        ),
      }),
    });
    // The stream and the read's own fetch each ask once; nothing retries.
    expect(Date.now()).toBe(0);
    expect(getVercelOidcToken).toHaveBeenCalledTimes(2);

    // Nothing asks for the token in the background.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getVercelOidcToken).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);

    // Later reads ask again.
    await expectExpired(instance, failure as Error);
    expect(getVercelOidcToken).toHaveBeenCalledTimes(4);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logs only the final error when retries are exhausted', async () => {
    const { instance, stream } = await start();
    const failure = new Error('persistent connection failure');
    streamFetch.mockRejectedValue(failure);
    stream.fail(failure);
    await vi.advanceTimersByTimeAsync(700_000);
    expect((await instance.evaluate('flagA')).value).toBe(true);
    expectRequests(Array.from({ length: 16 }, (_, index) => String(index)));
    expect(errorSpy.mock.calls).toEqual([
      ['@vercel/flags-core: Max retry count exceeded', failure],
    ]);
    errorSpy.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(streamFetch).toHaveBeenCalledTimes(16);
  });

  it('cancels a pending retry on shutdown without new warnings or errors', async () => {
    const { instance, stream } = await start({ staleIfError: 0 });
    stream.fail(new Error('disconnected before shutdown'));
    await vi.advanceTimersByTimeAsync(0);
    await instance.shutdown();
    clients = clients.filter((entry) => entry !== instance);
    await vi.advanceTimersByTimeAsync(60_000);
    expectRequests(['0']);
  });
});
