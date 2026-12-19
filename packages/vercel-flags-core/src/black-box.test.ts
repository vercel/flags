/**
 * Black-box tests for controller behaviors.
 *
 * These tests verify the SDK's behavior exclusively through the public API
 * (createClient → evaluate/getDatafile/getFallbackDatafile/initialize/shutdown).
 * This allows internal refactoring without test breakage.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { version } from '../package.json';
import type { StreamMessage } from './controller/stream-connection';
import {
  type BundledDefinitions,
  createClient,
  type Packed,
} from './index.default';
import { internalReportValue } from './lib/report-value';
import { setRequestContext } from './test-utils';
import { readBundledDefinitions } from './utils/read-bundled-definitions';

vi.mock('./utils/read-bundled-definitions', () => ({
  readBundledDefinitions: vi.fn(() =>
    Promise.resolve({ definitions: null, state: 'missing-file' }),
  ),
}));

vi.mock('./lib/report-value', () => ({
  internalReportValue: vi.fn(),
}));

const getVercelOidcTokenMock = vi.hoisted(() =>
  vi.fn<() => Promise<string>>(() =>
    // What @vercel/oidc throws outside Vercel in a project that is not linked.
    Promise.reject(
      new Error(
        "The 'x-vercel-oidc-token' header is missing from the request.\nUnable to find project root directory. Have you linked your project with `vc link?`",
      ),
    ),
  ),
);

vi.mock('@vercel/oidc', () => ({
  getVercelOidcToken: getVercelOidcTokenMock,
}));

const sdkKey = 'vf_server_fake';
const fetchMock = vi.fn<typeof fetch>();

/**
 * Creates a mock NDJSON stream response for testing.
 *
 * Returns a controller object that lets you gradually push messages
 * and a `response` promise suitable for use with a fetch mock.
 */
function createMockStream() {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array>;

  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });

  return {
    response: Promise.resolve(new Response(body, { status: 200 })),
    push(message: StreamMessage) {
      controller.enqueue(encoder.encode(`${JSON.stringify(message)}\n`));
    },
    close() {
      try {
        controller.close();
      } catch {
        // Stream may already be closed (e.g. after shutdown)
      }
    },
  };
}

/** A simple bundled definitions fixture */
function makeBundled(
  overrides: Partial<BundledDefinitions> = {},
): BundledDefinitions {
  return {
    definitions: {
      flagA: {
        environments: { production: 1 },
        variants: [false, true],
      },
    },
    segments: {},
    environment: 'production',
    projectId: 'prj_123',
    configUpdatedAt: 1,
    digest: 'abc',
    revision: 1,
    ...overrides,
  };
}

const ingestRequestHeaders = Object.freeze({
  Authorization: 'Bearer vf_server_fake',
  'Content-Type': 'application/json',
  'User-Agent': `VercelFlagsCore/${version}`,
  'X-Vercel-Flags-Flush-Reason': 'shutdown',
  'X-Vercel-Env': 'production',
});

const streamRequestHeaders = Object.freeze({
  Authorization: 'Bearer vf_server_fake',
  'User-Agent': `VercelFlagsCore/${version}`,
  'X-Retry-Attempt': '0',
  'X-Vercel-Env': 'production',
});

const datafileRequestHeaders = Object.freeze({
  Authorization: 'Bearer vf_server_fake',
  'User-Agent': `VercelFlagsCore/${version}`,
  'X-Vercel-Env': 'production',
});

const originalEnv = { ...process.env };

describe('Controller (black-box)', () => {
  const date = new Date();

  function minuteBucketTs(ts: number): number {
    return Math.floor(ts / 60_000) * 60_000;
  }

  function expectEvaluationOnlyIngest(
    evaluationCount = 1,
    extraEvents: Array<{
      flagKey: string;
      variant: string | undefined;
      reason: string;
      evaluationCount: number;
      periodStartedAt?: number;
      revision?: string;
    }> = [],
    revision = '1',
  ) {
    const periodStartedAt = minuteBucketTs(date.getTime());

    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://flags.vercel.com/v1/ingest',
      {
        body: JSON.stringify([
          {
            type: 'FLAG_EVALUATION',
            ts: date.getTime(),
            payload: {
              flagKey: 'flagA',
              variant: undefined,
              reason: 'paused',
              evaluationCount,
              periodStartedAt,
              revision,
            },
          },
          ...extraEvents.map(
            ({
              periodStartedAt: eventPeriod,
              revision: eventRevision = revision,
              ...payload
            }) => ({
              type: 'FLAG_EVALUATION',
              ts: date.getTime(),
              payload: {
                ...payload,
                periodStartedAt: eventPeriod ?? periodStartedAt,
                revision: eventRevision,
              },
            }),
          ),
        ]),
        headers: ingestRequestHeaders,
        method: 'POST',
      },
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(date);
    vi.mocked(readBundledDefinitions).mockReset();
    vi.mocked(internalReportValue).mockReset();
    fetchMock.mockReset();
    // Default: handle /v1/ingest so the retry backoff setTimeout doesn't
    // block under fake timers. Individual tests override with their own
    // mockImplementation when needed.
    fetchMock.mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
      return undefined as unknown as Promise<Response>;
    });
    // Set VERCEL_ENV so X-Vercel-Env headers are sent in requests
    process.env.VERCEL_ENV = 'production';
    // Reset env vars that affect build step detection
    delete process.env.CI;
    delete process.env.NEXT_PHASE;
  });

  it.each([
    ['poll', 3, false, 3],
    ['poll', 2, true, 2],
    ['poll', 1, true, 2],
    ['stream', 3, false, 3],
    ['stream', 2, true, 2],
    ['stream', 1, true, 2],
  ] as const)('applies the version guard to %s version %i', async (source, configUpdatedAt, expectedValue, expectedVersion) => {
    const stream = createMockStream();
    const incoming = makeBundled({
      configUpdatedAt,
      definitions: {
        flagA: {
          environments: { production: 0 },
          variants: [false, true],
        },
      },
    });
    const dataFetch = vi.fn<typeof fetch>(async () => Response.json(incoming));
    fetchMock.mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith('/v1/stream')) return stream.response;
      if (url.endsWith('/v1/datafile')) return dataFetch(input, init);
      if (url.endsWith('/v1/ingest')) return Promise.resolve(new Response());
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    const client = createClient(sdkKey, {
      datafile: makeBundled({ configUpdatedAt: 2 }),
      fetch: fetchMock,
      buildStep: false,
      stream: source === 'stream',
      polling: source === 'poll',
    });
    const cleanupContext = setRequestContext({});
    try {
      const initial = client.evaluate('flagA');
      if (source === 'stream') {
        stream.push({ type: 'datafile', data: incoming });
      }
      expect((await initial).value).toBe(expectedValue);
      expect((await client.getDatafile()).configUpdatedAt).toBe(
        expectedVersion,
      );
      // An older response keeps the seed but still renews its freshness, so
      // neither API starts a refresh of its own.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(dataFetch).toHaveBeenCalledTimes(source === 'poll' ? 1 : 0);
    } finally {
      cleanupContext();
      try {
        await client.shutdown();
      } finally {
        stream.close();
      }
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    process.env = { ...originalEnv };
    // Clean up any request context set during the test
    const SYMBOL_FOR_REQ_CONTEXT = Symbol.for('@vercel/request-context');
    delete (globalThis as any)[SYMBOL_FOR_REQ_CONTEXT];
  });

  describe('progressive rollout final percentages', () => {
    const HOUR = 60 * 60 * 1000;
    const startTimestamp = 1_000_000_000_000;

    function makeRolloutClient(outcome: Packed.RolloutOutcome, asRule = false) {
      const weights = [0, 0];
      const finalPromille = outcome.finalPromille ?? 100_000;
      weights[outcome.rollToVariant] = finalPromille;
      weights[outcome.rollFromVariant] = 100_000 - finalPromille;
      return createClient(sdkKey, {
        stream: false,
        polling: false,
        fetch: fetchMock,
        datafile: makeBundled({
          definitions: {
            rollout: {
              seed: 7,
              variants: ['from', 'to'],
              environments: {
                production: asRule
                  ? { rules: [{ conditions: [], outcome }], fallthrough: 0 }
                  : { fallthrough: outcome },
              },
            },
            split: {
              seed: 7,
              variants: ['from', 'to'],
              environments: {
                production: {
                  fallthrough: {
                    type: 'split',
                    base: outcome.base,
                    weights,
                    defaultVariant: outcome.defaultVariant,
                  },
                },
              },
            },
          },
        }),
      });
    }

    const makeOutcome = (
      overrides: Partial<Packed.RolloutOutcome> = {},
    ): Packed.RolloutOutcome => ({
      type: 'rollout',
      base: ['user', 'id'],
      startTimestamp,
      rollFromVariant: 0,
      rollToVariant: 1,
      defaultVariant: 0,
      slots: [[10_000, HOUR]],
      ...overrides,
    });

    for (const asRule of [false, true]) {
      for (const rollToVariant of [0, 1]) {
        it.each([
          0,
          25_000,
          50_000,
          100_000,
          undefined,
        ])(`ends at %s promille (asRule=${asRule}, rollToVariant=${rollToVariant})`, async (finalPromille) => {
          const client = makeRolloutClient(
            makeOutcome({
              rollToVariant,
              rollFromVariant: 1 - rollToVariant,
              finalPromille,
            }),
            asRule,
          );
          try {
            const finalValues = new Set<unknown>();
            for (const elapsed of [HOUR, 100 * HOUR]) {
              vi.setSystemTime(startTimestamp + elapsed);
              for (let i = 0; i < 100; i++) {
                const entities = { user: { id: `uid${i}` } };
                const result = await client.evaluate('rollout', null, entities);
                const split = await client.evaluate('split', null, entities);
                expect(result.value).toBe(split.value);
                expect(result.reason).toBe(
                  asRule ? 'rule_match' : 'fallthrough',
                );
                expect(result.outcomeType).toBe('rollout');
                finalValues.add(result.value);
              }
            }
            if (finalPromille === 25_000 || finalPromille === 50_000) {
              expect(finalValues).toEqual(new Set(['from', 'to']));
            } else {
              const index =
                finalPromille === 0 ? 1 - rollToVariant : rollToVariant;
              expect(finalValues).toEqual(new Set([['from', 'to'][index]]));
            }
          } finally {
            await client.shutdown();
          }
        });
      }
    }

    it('applies the final percentage only after the last slot ends', async () => {
      const client = makeRolloutClient(
        makeOutcome({
          slots: [
            [0, HOUR],
            [100_000, HOUR],
          ],
          finalPromille: 0,
        }),
      );
      try {
        for (const [elapsed, value] of [
          [-1, 'from'],
          [0, 'from'],
          [HOUR - 1, 'from'],
          [HOUR, 'to'],
          [2 * HOUR - 1, 'to'],
          [2 * HOUR, 'from'],
        ] as const) {
          vi.setSystemTime(startTimestamp + elapsed);
          expect(
            (await client.evaluate('rollout', null, { user: { id: 'uid1' } }))
              .value,
          ).toBe(value);
        }
      } finally {
        await client.shutdown();
      }
    });

    it('preserves the empty schedule and missing attribute fallbacks', async () => {
      vi.setSystemTime(startTimestamp + 100 * HOUR);
      const client = makeRolloutClient(
        makeOutcome({ slots: [], finalPromille: 50_000, defaultVariant: 1 }),
      );
      try {
        expect(
          (await client.evaluate('rollout', null, { user: { id: 'uid1' } }))
            .value,
        ).toBe('from');
        expect((await client.evaluate('rollout', null, {})).value).toBe('to');
      } finally {
        await client.shutdown();
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Constructor validation
  // ---------------------------------------------------------------------------
  describe('constructor validation', () => {
    it('should throw for missing SDK key', () => {
      expect(() =>
        createClient('', { fetch: fetchMock, stream: false, polling: false }),
      ).toThrow('@vercel/flags-core: Missing sdkKey');
    });

    it('should throw for SDK key not starting with vf_', () => {
      expect(() =>
        createClient('invalid_key', {
          fetch: fetchMock,
          stream: false,
          polling: false,
        }),
      ).toThrow('@vercel/flags-core: Missing sdkKey');
    });

    it('should throw for non-string SDK key', () => {
      expect(() =>
        createClient(123 as unknown as string, {
          fetch: fetchMock,
          stream: false,
          polling: false,
        }),
      ).toThrow(
        '@vercel/flags-core: Invalid sdkKey. Expected string, got number',
      );
    });

    it('should accept valid SDK key', () => {
      expect(() =>
        createClient('vf_server_valid_key', {
          fetch: fetchMock,
          stream: false,
          polling: false,
        }),
      ).not.toThrow();
    });

    it('should throw for polling interval below 30s', () => {
      expect(() =>
        createClient(sdkKey, {
          fetch: fetchMock,
          polling: { intervalMs: 1000, initTimeoutMs: 3000 },
        }),
      ).toThrow('Polling interval must be at least 30000ms');
    });
  });

  // ---------------------------------------------------------------------------
  // Reading another project's flags via the projectId option
  // ---------------------------------------------------------------------------
  describe('projectId option', () => {
    const oidcToken = [
      'header',
      Buffer.from(JSON.stringify({ project_id: 'prj_consumer' })).toString(
        'base64url',
      ),
      'signature',
    ].join('.');
    const sourceHeaders = Object.freeze({
      Authorization: `Bearer ${oidcToken}`,
      'X-Vercel-Flags-Project-Id': 'prj_source',
    });

    beforeEach(() => {
      getVercelOidcTokenMock.mockResolvedValue(oidcToken);
    });

    afterEach(() => {
      getVercelOidcTokenMock.mockReset();
    });

    it('reads the named project with the OIDC token and the source header', async () => {
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(
            Response.json(makeBundled({ projectId: 'prj_source' })),
          );
        }
        return Promise.resolve(new Response());
      });

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      expect(client.origin).toEqual({
        provider: 'vercel',
        sdkKey: undefined,
        projectId: 'prj_source',
      });
      await client.initialize();

      const datafileCall = fetchMock.mock.calls.find(([input]) =>
        String(input).includes('/v1/datafile'),
      );
      expect(datafileCall?.[1]?.headers).toMatchObject(sourceHeaders);
    });

    it('rejects a projectId together with an SDK key', () => {
      expect(() =>
        createClient('vf_server_key', {
          projectId: 'prj_source',
          fetch: fetchMock,
          stream: false,
          polling: false,
        }),
      ).toThrow(
        '@vercel/flags-core: projectId cannot be combined with an SDK key',
      );
    });

    it('rejects an invalid projectId', () => {
      expect(() =>
        createClient({
          projectId: 'prj_a/b',
          fetch: fetchMock,
          stream: false,
          polling: false,
        }),
      ).toThrow(
        '@vercel/flags-core: Invalid projectId "prj_a/b". Expected a project id like "prj_…"',
      );
    });

    it('should resume usage tracking after recovering from a 401', async () => {
      const cleanupCtx = setRequestContext({ host: 'example.com' });
      let authorized = false;
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(
            authorized
              ? Response.json(makeBundled({ projectId: 'prj_source' }))
              : new Response(null, { status: 401, statusText: 'Unauthorized' }),
          );
        }
        if (url.includes('/v1/ingest')) {
          return Promise.resolve(new Response());
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        stream: false,
        polling: { intervalMs: 30_000, initTimeoutMs: 5000 },
      });

      await expect(client.evaluate('flagA')).rejects.toThrow(
        'unauthorized (401): this deployment is not allowed to read the flags of project "prj_source"',
      );
      expect(
        fetchMock.mock.calls.filter(([url]) =>
          String(url).includes('/v1/ingest'),
        ),
      ).toHaveLength(0);

      authorized = true;
      expect((await client.evaluate('flagA')).value).toBe(true);
      await client.shutdown();

      const ingestCalls = fetchMock.mock.calls.filter((call) =>
        String(call[0]).includes('/v1/ingest'),
      );
      expect(ingestCalls).toHaveLength(1);
      const body = JSON.parse(ingestCalls[0]![1]!.body as string) as Array<{
        type: string;
        payload: { evaluationCount: number };
      }>;
      const evaluation = body.find((e) => e.type === 'FLAG_EVALUATION');
      expect(evaluation?.payload.evaluationCount).toBe(1);
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
      cleanupCtx();
    });

    it('should send the OIDC token and the source project header on the stream', async () => {
      vi.useRealTimers();
      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        datafile: makeBundled({ projectId: 'prj_source' }),
      });

      const initPromise = client.initialize();
      await new Promise((r) => setTimeout(r, 0));
      stream.push({
        type: 'primed',
        revision: 1,
        projectId: 'prj_source',
        environment: 'production',
      });
      await initPromise;

      expect(fetchMock).toHaveBeenCalledWith(
        'https://flags.vercel.com/v1/stream',
        {
          headers: {
            ...streamRequestHeaders,
            ...sourceHeaders,
            'X-Revision': '1',
          },
          signal: expect.any(AbortSignal),
        },
      );

      stream.close();
      await client.shutdown();
    });

    it('should send the OIDC token and the source project header when polling', async () => {
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(
            Response.json(makeBundled({ projectId: 'prj_source' })),
          );
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        stream: false,
        polling: { intervalMs: 30_000, initTimeoutMs: 5000 },
      });

      await client.initialize();

      expect(fetchMock).toHaveBeenCalledWith(
        'https://flags.vercel.com/v1/datafile',
        {
          headers: { ...datafileRequestHeaders, ...sourceHeaders },
          signal: expect.any(AbortSignal),
        },
      );

      await client.shutdown();
    });

    it('should send the OIDC token and the source project header on ingest', async () => {
      const cleanupCtx = setRequestContext({ host: 'example.com' });

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: makeBundled({ projectId: 'prj_source' }),
      });

      await client.evaluate('flagA');
      await client.shutdown();

      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        expect.objectContaining({
          headers: { ...ingestRequestHeaders, ...sourceHeaders },
        }),
      );

      cleanupCtx();
    });

    it('should look up bundled definitions by the source project id without an OIDC token', async () => {
      getVercelOidcTokenMock.mockRejectedValue(new Error('no oidc token'));
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled({ projectId: 'prj_source' }),
      });

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        stream: false,
        polling: false,
        disableMetrics: true,
      });

      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true);
      expect(result.metrics?.source).toBe('embedded');

      const auth = vi.mocked(readBundledDefinitions).mock.calls[0]![0];
      await expect(auth.resolveBundledDefinitionsLookup()).resolves.toEqual({
        type: 'project-id',
        projectId: 'prj_source',
        // VERCEL_ENV of this suite
        environment: 'production',
      });

      await client.shutdown();
    });

    it('should name the source project when the stream is unauthorized and no fallback exists', async () => {
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream') || url.includes('/v1/datafile')) {
          return Promise.resolve(new Response(null, { status: 401 }));
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        polling: false,
      });

      const expectation = expect(client.evaluate('flagA')).rejects.toThrow(
        'unauthorized (401): this deployment is not allowed to read the flags of project "prj_source"',
      );
      await vi.advanceTimersByTimeAsync(100);
      await expectation;

      expect(
        fetchMock.mock.calls.filter(([url]) =>
          String(url).includes('/v1/stream'),
        ),
      ).toHaveLength(1);
      await client.shutdown();
    });

    it('should name the source project when polling is unauthorized and no fallback exists', async () => {
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(
            new Response(null, { status: 401, statusText: 'Unauthorized' }),
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        stream: false,
        polling: { intervalMs: 30_000, initTimeoutMs: 5000 },
      });

      await expect(client.evaluate('flagA')).rejects.toThrow(
        'Failed to fetch data: unauthorized (401): this deployment is not allowed to read the flags of project "prj_source"',
      );
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();

      await client.shutdown();
    });

    it('should name the source project when getDatafile falls back to an unauthorized fetch', async () => {
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(
            new Response(null, { status: 401, statusText: 'Unauthorized' }),
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      await expect(client.getDatafile()).rejects.toThrow(
        'No flag definitions available. Initialize the client or provide a datafile. Request was unauthorized (401): this deployment is not allowed to read the flags of project "prj_source"',
      );

      await client.shutdown();
    });

    it('should name the source project when the build-step fetch is unauthorized', async () => {
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(
            new Response(null, { status: 401, statusText: 'Unauthorized' }),
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient({
        projectId: 'prj_source',
        fetch: fetchMock,
        buildStep: true,
      });

      await expect(client.evaluate('flagA')).rejects.toThrow(
        'No flag definitions available during build. Provide a datafile or bundled definitions. Request was unauthorized (401): this deployment is not allowed to read the flags of project "prj_source"',
      );

      await client.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // Metric environment option
  // ---------------------------------------------------------------------------
  describe('metricEnvironment option', () => {
    it.each([
      'development',
      'preview',
      'production',
    ] as const)('should include the %s environment with evaluation metrics', async (metricEnvironment) => {
      const cleanupCtx = setRequestContext({ host: 'example.com' });
      const client = createClient(sdkKey, {
        datafile: makeBundled(),
        metricEnvironment,
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      await client.evaluate('flagA');
      await client.shutdown();
      cleanupCtx();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        expect.objectContaining({
          headers: {
            ...ingestRequestHeaders,
            'X-Vercel-Env': metricEnvironment,
          },
        }),
      );
    });

    it('should use the deployment environment for evaluation metrics when unspecified', async () => {
      const cleanupCtx = setRequestContext({ host: 'example.com' });
      const client = createClient(sdkKey, {
        datafile: makeBundled(),
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      await client.evaluate('flagA');
      await client.shutdown();
      cleanupCtx();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        expect.objectContaining({ headers: ingestRequestHeaders }),
      );
    });
  });

  // ---------------------------------------------------------------------------
  // Build step detection
  // ---------------------------------------------------------------------------
  describe('build step detection', () => {
    it('should detect build step when CI=1', async () => {
      process.env.CI = '1';

      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      const client = createClient(sdkKey, { fetch: fetchMock });
      const result = await client.evaluate('flagA', undefined, undefined);

      expect(result.metrics?.mode).toBe('build');
      expect(result.metrics?.source).toBe('embedded');
      // No network requests should have been made
      expect(fetchMock).not.toHaveBeenCalled();

      await client.shutdown();
      // Config reads skip without request context, but evaluations are still reported.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expectEvaluationOnlyIngest();
    });

    it('should detect build step when NEXT_PHASE=phase-production-build', async () => {
      process.env.NEXT_PHASE = 'phase-production-build';

      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      const client = createClient(sdkKey, { fetch: fetchMock });
      const result = await client.evaluate('flagA', undefined, undefined);

      expect(result.metrics?.mode).toBe('build');
      expect(result.metrics?.source).toBe('embedded');
      expect(fetchMock).not.toHaveBeenCalled();

      await client.shutdown();
      // Config reads skip without request context, but evaluations are still reported.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expectEvaluationOnlyIngest();
    });

    it('should NOT detect build step when neither CI nor NEXT_PHASE is set', async () => {
      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, { fetch: fetchMock });
      const initPromise = client.initialize();

      stream.push({
        type: 'datafile',
        data: makeBundled({ projectId: 'stream' }),
      });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      // Stream should have been attempted
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/stream',
        {
          headers: {
            ...streamRequestHeaders,
            'X-Retry-Attempt': '0',
          },
          signal: expect.any(AbortSignal),
        },
      );

      stream.close();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await client.shutdown();
      await vi.advanceTimersByTimeAsync(0);
      // Still 1 — shutdown flushes the usage tracker, but no evaluate()
      // was called, so there are no FLAGS_CONFIG_READ events to send.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should override auto-detection with buildStep: false', async () => {
      process.env.CI = '1'; // Would normally trigger build step

      const stream = createMockStream();
      const cleanupCtx = setRequestContext({ host: 'example.com' });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        buildStep: false, // Explicitly override CI detection
      });

      const initPromise = client.initialize();

      stream.push({
        type: 'datafile',
        data: makeBundled({ projectId: 'stream' }),
      });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      const result = await client.evaluate('flagA', undefined, undefined);

      // Should use stream (buildStep: false overrides CI detection)
      expect(result.metrics?.mode).toBe('streaming');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await client.shutdown();
      stream.close();
      cleanupCtx();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        {
          body: JSON.stringify([
            {
              type: 'FLAGS_CONFIG_READ',
              ts: date.getTime(),
              payload: {
                invocationHost: 'example.com',
                configOrigin: 'in-memory',
                cacheStatus: 'HIT',
                cacheAction: 'FOLLOWING',
                cacheIsFirstRead: true,
                cacheIsBlocking: false,
                duration: 0,
                configUpdatedAt: 1,
                mode: 'stream',
                revision: '1',
                environment: 'production',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: date.getTime(),
              payload: {
                flagKey: 'flagA',
                variant: undefined,
                reason: 'paused',
                evaluationCount: 1,
                periodStartedAt: minuteBucketTs(date.getTime()),
                revision: '1',
              },
            },
          ]),
          headers: ingestRequestHeaders,
          method: 'POST',
        },
      );
    });
  });

  // ---------------------------------------------------------------------------
  // Build step behavior
  // ---------------------------------------------------------------------------
  describe('build step behavior', () => {
    it('should fall back to one-time fetch when bundled definitions missing during build', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-file',
        definitions: null,
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile'))
          return Promise.resolve(Response.json(makeBundled()));
        return Promise.resolve(new Response('', { status: 200 }));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        buildStep: true,
      });

      // run two in parallel to ensure we still only track one read
      const [result] = await Promise.all([
        client.evaluate('flagA', undefined, undefined),
        client.evaluate('flagB', undefined, undefined),
      ]);

      expect(result.value).toBe(true);
      expect(result.metrics?.mode).toBe('build');
      expect(result.metrics?.source).toBe('remote');

      const fetchCall = fetchMock.mock.calls.find((call) =>
        call[0]?.toString().includes('/v1/datafile'),
      );
      expect(fetchCall).toBeDefined();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/datafile',
        {
          signal: expect.any(AbortSignal),
          headers: datafileRequestHeaders,
        },
      );

      await client.shutdown();

      // Config reads skip without request context, but evaluations are still reported.
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expectEvaluationOnlyIngest(1, [
        {
          flagKey: 'flagB',
          variant: undefined,
          reason: 'error',
          evaluationCount: 1,
        },
      ]);
    });

    it('should throw when bundled definitions missing and fetch fails during build (no defaultValue)', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-file',
        definitions: null,
      });

      fetchMock.mockRejectedValue(new Error('network error'));

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        buildStep: true,
      });

      const rejection = expect(client.evaluate('flagA')).rejects.toThrow(
        '@vercel/flags-core: No flag definitions available during build',
      );
      await vi.advanceTimersByTimeAsync(300);
      await rejection;
    });

    it('should cache data after first build step read', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        buildStep: true,
      });

      const first = await client.evaluate('flagA');
      expect(first.metrics?.cacheStatus).toBe('HIT');

      const second = await client.evaluate('flagA');
      expect(second.metrics?.cacheStatus).toBe('HIT');

      // readBundledDefinitions should only be called once
      expect(readBundledDefinitions).toHaveBeenCalledTimes(1);

      await client.shutdown();
    });

    it('should skip network when buildStep: true even if stream/polling configured', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        buildStep: true,
        stream: true,
        polling: true,
      });

      const result = await client.evaluate('flagA');

      expect(result.metrics?.source).toBe('embedded');
      expect(result.metrics?.mode).toBe('build');
      expect(fetchMock).not.toHaveBeenCalled();

      await client.shutdown();
    });

    it('should use datafile over bundled in build step', async () => {
      const providedDatafile = makeBundled({
        configUpdatedAt: 2,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      const bundled = makeBundled({
        configUpdatedAt: 1,
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });

      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: bundled,
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        buildStep: true,
        datafile: providedDatafile,
      });

      const result = await client.evaluate('flagA');

      // value true means variant index 1 (from provided datafile), not 0 (bundled)
      expect(result.value).toBe(true);
      expect(result.metrics?.source).toBe('in-memory');

      await client.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // Stream behavior
  // ---------------------------------------------------------------------------
  describe('stream behavior', () => {
    it('should handle messages split across chunks', async () => {
      const datafile = makeBundled({ projectId: 'test-project' });
      const fullMessage = JSON.stringify({
        type: 'datafile',
        data: datafile,
      });
      const part1 = fullMessage.slice(0, 20);
      const part2 = `${fullMessage.slice(20)}\n`;

      const encoder = new TextEncoder();
      let streamController: ReadableStreamDefaultController<Uint8Array>;

      const body = new ReadableStream<Uint8Array>({
        start(c) {
          streamController = c;
        },
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return Promise.resolve(new Response(body, { status: 200 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, { fetch: fetchMock });
      const initPromise = client.initialize();

      // Send chunks separately
      streamController!.enqueue(encoder.encode(part1));
      await vi.advanceTimersByTimeAsync(10);
      streamController!.enqueue(encoder.encode(part2));
      await vi.advanceTimersByTimeAsync(0);

      await initPromise;

      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true);
      expect(result.metrics?.source).toBe('in-memory');
      expect(result.metrics?.connectionState).toBe('connected');

      streamController!.close();
      await client.shutdown();
    });

    it('should update definitions when new datafile messages arrive', async () => {
      const datafile1 = makeBundled({
        revision: 1,
        configUpdatedAt: 1,
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });
      const datafile2 = makeBundled({
        revision: 2,
        configUpdatedAt: 2,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, { fetch: fetchMock });
      const initPromise = client.initialize();

      stream.push({ type: 'datafile', data: datafile1 });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      // First evaluate returns variant 0 (false)
      const result1 = await client.evaluate('flagA');
      expect(result1.value).toBe(false);

      // Push updated definitions
      stream.push({ type: 'datafile', data: datafile2 });
      await vi.advanceTimersByTimeAsync(0);

      // Second evaluate returns variant 1 (true)
      const result2 = await client.evaluate('flagA');
      expect(result2.value).toBe(true);

      stream.close();
      await client.shutdown();
    });

    it('should fall back to bundled when stream times out', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          // Stream opens but never sends data
          const body = new ReadableStream<Uint8Array>({ start() {} });
          return Promise.resolve(new Response(body, { status: 200 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      // initialize() now waits for the stream to confirm (primed/datafile)
      // but falls back to bundled data after the init timeout
      const initPromise = client.initialize();
      await vi.advanceTimersByTimeAsync(3000);
      await initPromise;

      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true);
      expect(result.metrics?.source).toBe('embedded');
      expect(result.metrics?.connectionState).toBe('disconnected');

      expect(warnSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
      );
      warnSpy.mockRestore();
    });

    it('should use bundled definitions when stream errors (502) after init timeout', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return Promise.resolve(new Response(null, { status: 502 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      const evalPromise = client.evaluate('flagA');

      // The 502 triggers stream error; init promise hangs until timeout
      await vi.advanceTimersByTimeAsync(3_000);

      const result = await evalPromise;
      expect(result.value).toBe(true);
      expect(result.metrics?.source).toBe('embedded');

      // Retryable stream errors are silent until retries are exhausted.
      expect(errorSpy).not.toHaveBeenCalledWith(
        '@vercel/flags-core: Stream error',
        expect.anything(),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
      );
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    });

    it('should fast-fail on 401 without waiting for stream timeout', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream') || url.includes('/v1/datafile')) {
          return Promise.resolve(new Response(null, { status: 401 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const client = createClient(sdkKey, { fetch: fetchMock });

      const evalPromise = client.evaluate('flagA');

      // Only advance a tiny amount — well under the 3s stream timeout.
      // If the 401 fast-fail works, evaluate resolves without the full timeout.
      await vi.advanceTimersByTimeAsync(100);

      const result = await evalPromise;
      expect(result.value).toBe(true);
      expect(result.metrics?.source).toBe('embedded');

      // Polling would get the same 401, so the client skips it and the read
      // revalidates the unconfirmed bundled entry once in the background.
      await vi.advanceTimersByTimeAsync(0);
      expect(errorSpy).toHaveBeenCalledExactlyOnceWith(
        '@vercel/flags-core: Revalidation failed:',
        expect.objectContaining({ status: 401 }),
      );
      errorSpy.mockRestore();

      // One stream call and one read revalidation; nothing polls or retries a 401
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenNthCalledWith(
        1,
        'https://flags.vercel.com/v1/stream',
        {
          headers: {
            ...streamRequestHeaders,
            'X-Revision': '1',
          },
          signal: expect.any(AbortSignal),
        },
      );

      // Advance time to allow any potential retries (should not happen)
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenNthCalledWith(
        1,
        'https://flags.vercel.com/v1/stream',
        {
          headers: { ...streamRequestHeaders, 'X-Revision': '1' },
          signal: expect.any(AbortSignal),
        },
      );

      await client.shutdown();
      await vi.advanceTimersByTimeAsync(0);
      // Still only the stream and the revalidation, with no ingest calls
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('should use custom initTimeoutMs value', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          const body = new ReadableStream<Uint8Array>({ start() {} });
          return Promise.resolve(new Response(body, { status: 200 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: { initTimeoutMs: 500 },
        polling: false,
      });

      const initPromise = client.initialize();

      // Advance only 500ms (custom timeout)
      await vi.advanceTimersByTimeAsync(500);
      await initPromise;

      const result = await client.evaluate('flagA');
      expect(result.metrics?.source).toBe('embedded');

      expect(warnSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
      );
      warnSpy.mockRestore();
    });

    it('should not spam the server when stream repeatedly connects then disconnects', async () => {
      const datafile = makeBundled();
      let streamRequestCount = 0;

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          streamRequestCount++;

          // Each stream connection sends a datafile (resetting retryCount)
          // then immediately closes — simulating a flapping connection
          const encoder = new TextEncoder();
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  `${JSON.stringify({ type: 'datafile', data: datafile })}\n`,
                ),
              );
              controller.close();
            },
          });
          return Promise.resolve(new Response(body, { status: 200 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      await client.initialize();

      // Advance 10 seconds — without the minimum gap protection this would
      // cause an unbounded number of reconnections (retryCount resets to 0
      // after each datafile, and backoff(1)=0 gives immediate retry).
      // With the fix, reconnections are spaced at least 1s apart.
      await vi.advanceTimersByTimeAsync(10_000);

      // At most ~11 attempts in 10s (initial + 10 reconnections at 1s each)
      expect(streamRequestCount).toBeLessThanOrEqual(12);
      // But we should still see reconnection attempts happening
      expect(streamRequestCount).toBeGreaterThanOrEqual(2);

      await client.shutdown();
    });

    it('should disable stream when stream: false', async () => {
      const datafile = makeBundled();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(Response.json(datafile));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: true,
      });

      await client.initialize();
      await vi.advanceTimersByTimeAsync(0);

      // No stream requests should have been made,
      // the below check verifies only a dataifle call was made
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/datafile',
        {
          headers: datafileRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );

      await client.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // Polling behavior
  // ---------------------------------------------------------------------------
  describe('polling behavior', () => {
    it('should use polling when enabled', async () => {
      let pollCount = 0;
      const datafile = makeBundled();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          pollCount++;
          return Promise.resolve(Response.json(datafile));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: { intervalMs: 30_000, initTimeoutMs: 5000 },
      });

      await client.initialize();

      expect(pollCount).toBeGreaterThanOrEqual(1);

      // Wait for a few poll intervals
      await vi.advanceTimersByTimeAsync(90_000);

      expect(pollCount).toBeGreaterThanOrEqual(3);

      await client.shutdown();
    });

    it('should not poll when the stream has no OIDC token', async () => {
      const client = createClient({ buildStep: false, fetch: fetchMock });

      const evalPromise = client.evaluate('flagA', false);
      await vi.advanceTimersByTimeAsync(0);
      expect((await evalPromise).value).toBe(false);

      // Polling would need the same token, so nothing keeps a timer running.
      await vi.advanceTimersByTimeAsync(90_000);
      expect(vi.getTimerCount()).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();

      await client.shutdown();
    });

    it('should stop polling after the first poll has no OIDC token', async () => {
      getVercelOidcTokenMock.mockClear();
      const client = createClient({
        buildStep: false,
        fetch: fetchMock,
        stream: false,
      });

      const evalPromise = client.evaluate('flagA', false);
      await vi.advanceTimersByTimeAsync(0);
      expect((await evalPromise).value).toBe(false);

      // The first poll gives up without retrying, and no interval remains.
      await vi.advanceTimersByTimeAsync(90_000);
      expect(vi.getTimerCount()).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
      // The poll and the read's own fetch each ask for a token once.
      expect(getVercelOidcTokenMock).toHaveBeenCalledTimes(2);

      await client.shutdown();
    });

    it('should disable polling when polling: false', async () => {
      const datafile = makeBundled();

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile,
      });

      await client.initialize();
      await vi.advanceTimersByTimeAsync(100);

      // No datafile fetch requests should have been made
      const pollCalls = fetchMock.mock.calls.filter((call) =>
        call[0]?.toString().includes('/v1/datafile'),
      );
      expect(pollCalls).toHaveLength(0);

      await client.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // Datafile option
  // ---------------------------------------------------------------------------
  describe('datafile option', () => {
    it('should use provided datafile after stream init timeout', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(new Response(null, { status: 403 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const datafile = makeBundled({ projectId: 'provided' });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        datafile,
      });

      // evaluate() triggers lazy initialize() which waits for stream
      const evalPromise = client.evaluate('flagA');
      await vi.advanceTimersByTimeAsync(3000);
      const result = await evalPromise;

      expect(result.value).toBe(true);
      expect(result.metrics?.source).toBe('in-memory');

      expect(warnSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
      );

      warnSpy.mockRestore();
      stream.close();
      await client.shutdown();
    });

    it('should resolve initialize() with provided datafile after stream init timeout', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      // Stream that never sends data
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          const body = new ReadableStream<Uint8Array>({ start() {} });
          return Promise.resolve(new Response(body, { status: 200 }));
        }
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(new Response(null, { status: 403 }));
        }
        return Promise.resolve(new Response('', { status: 200 }));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        datafile: makeBundled(),
      });

      // initialize() waits for stream, falls back after timeout
      const initPromise = client.initialize();
      await vi.advanceTimersByTimeAsync(3000);
      await initPromise;

      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true);
      expect(result.metrics?.source).toBe('in-memory');

      expect(warnSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
      );

      warnSpy.mockRestore();
      await client.shutdown();
    });

    it('should use provided datafile then update from polling', async () => {
      let pollCount = 0;

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          pollCount++;
          return Promise.resolve(
            Response.json(
              makeBundled({
                configUpdatedAt: 2,
                definitions: {
                  flagA: {
                    environments: { production: 0 },
                    variants: [false, true],
                  },
                },
              }),
            ),
          );
        }
        return Promise.resolve(new Response('', { status: 200 }));
      });

      const providedDatafile = makeBundled({
        configUpdatedAt: 1,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: { intervalMs: 30_000, initTimeoutMs: 5000 },
        datafile: providedDatafile,
      });

      // initialize() now waits for the first poll before resolving
      await client.initialize();

      // The initial poll during initialize() already fetched fresh data
      expect(pollCount).toBe(1);

      // First evaluate uses polled data (variant 0 = false), since the
      // poll during init returned newer data (configUpdatedAt: 2 > 1)
      const result1 = await client.evaluate('flagA');
      expect(result1.value).toBe(false);
      expect(result1.metrics?.source).toBe('in-memory');

      // Advance past a poll interval to trigger another update
      await vi.advanceTimersByTimeAsync(30_000);

      expect(pollCount).toBe(2);

      // Still uses polled data
      const result2 = await client.evaluate('flagA');
      expect(result2.value).toBe(false);

      await client.shutdown();
    });

    it('should work with datafile only (stream and polling disabled)', async () => {
      const datafile = makeBundled();

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile,
      });

      await client.initialize();
      const result = await client.evaluate('flagA');

      expect(result.value).toBe(true);
      expect(result.metrics?.source).toBe('in-memory');

      // No network requests
      const networkCalls = fetchMock.mock.calls.filter(
        (call) =>
          call[0]?.toString().includes('/v1/stream') ||
          call[0]?.toString().includes('/v1/datafile'),
      );
      expect(networkCalls).toHaveLength(0);

      await client.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // Stream/polling coordination
  // ---------------------------------------------------------------------------
  describe('stream/polling coordination', () => {
    it('should fall back to bundled when stream times out (skip polling)', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled({ projectId: 'bundled' }),
      });

      let pollCount = 0;
      const cleanupCtx = setRequestContext({ host: 'example.com' });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          const body = new ReadableStream<Uint8Array>({ start() {} });
          return Promise.resolve(new Response(body, { status: 200 }));
        }
        if (url.includes('/v1/datafile')) {
          pollCount++;
          return Promise.resolve(
            Response.json(makeBundled({ projectId: 'bundled' })),
          );
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: { initTimeoutMs: 100 },
        polling: { intervalMs: 30_000, initTimeoutMs: 5000 },
      });

      const initPromise = client.initialize();
      await vi.advanceTimersByTimeAsync(100);
      await initPromise;
      const after = new Date();

      const result = await client.evaluate('flagA', undefined, undefined);
      expect(result.metrics?.source).toBe('embedded');
      // The stream keeps connecting in the background; polling never starts, but
      // the read revalidates the unconfirmed bundled entry once over HTTP.
      expect(pollCount).toBe(1);

      expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
        '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
      );
      warnSpy.mockRestore();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      await client.shutdown();
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        {
          body: JSON.stringify([
            {
              type: 'FLAGS_CONFIG_READ',
              ts: after.getTime(),
              payload: {
                invocationHost: 'example.com',
                configOrigin: 'embedded',
                cacheStatus: 'HIT',
                cacheAction: 'NONE',
                cacheIsFirstRead: true,
                cacheIsBlocking: false,
                duration: 0,
                configUpdatedAt: 1,
                mode: 'offline',
                revision: '1',
                environment: 'production',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: after.getTime(),
              payload: {
                flagKey: 'flagA',
                variant: undefined,
                reason: 'paused',
                evaluationCount: 1,
                periodStartedAt: minuteBucketTs(after.getTime()),
                revision: '1',
              },
            },
          ]),
          headers: ingestRequestHeaders,
          method: 'POST',
        },
      );
      cleanupCtx();
    });

    it('should use bundled definitions when stream fails after init timeout (skip polling)', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled({ projectId: 'bundled' }),
      });

      let pollCount = 0;
      const cleanupCtx = setRequestContext({ host: 'example.com' });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return Promise.resolve(new Response(null, { status: 500 }));
        }
        if (url.includes('/v1/datafile')) {
          pollCount++;
          return Promise.resolve(
            Response.json(makeBundled({ projectId: 'bundled' })),
          );
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const initTimeoutMs = 1_500;
      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: { initTimeoutMs },
        polling: { intervalMs: 30_000, initTimeoutMs: 5000 },
      });

      // initialize() waits for stream, falls back after 1.5s timeout
      const initPromise = client.initialize();
      await vi.advanceTimersByTimeAsync(initTimeoutMs);
      await initPromise;
      const after = new Date();

      const result = await client.evaluate('flagA', undefined, undefined);
      expect(result.metrics?.source).toBe('embedded');
      // The stream is still retrying, so polling has not taken over; the read
      // revalidates the unconfirmed bundled entry once over HTTP.
      expect(pollCount).toBe(1);

      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
        '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
      );
      errorSpy.mockRestore();
      warnSpy.mockRestore();

      await client.shutdown();
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        {
          body: JSON.stringify([
            {
              type: 'FLAGS_CONFIG_READ',
              ts: after.getTime(),
              payload: {
                invocationHost: 'example.com',
                configOrigin: 'embedded',
                cacheStatus: 'HIT',
                cacheAction: 'NONE',
                cacheIsFirstRead: true,
                cacheIsBlocking: false,
                duration: 0,
                configUpdatedAt: 1,
                mode: 'offline',
                revision: '1',
                environment: 'production',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: after.getTime(),
              payload: {
                flagKey: 'flagA',
                variant: undefined,
                reason: 'paused',
                evaluationCount: 1,
                periodStartedAt: minuteBucketTs(after.getTime()),
                revision: '1',
              },
            },
          ]),
          headers: ingestRequestHeaders,
          method: 'POST',
        },
      );
      cleanupCtx();
    });

    it('should never stream and poll simultaneously when stream is connected', async () => {
      const stream = createMockStream();
      let pollCount = 0;

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/datafile')) {
          pollCount++;
          return Promise.resolve(Response.json(makeBundled()));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, { fetch: fetchMock });

      const initPromise = client.initialize();

      stream.push({ type: 'datafile', data: makeBundled() });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      // Wait to see if any polls happen
      await vi.advanceTimersByTimeAsync(60_000);

      expect(pollCount).toBe(0);

      stream.close();
      await client.shutdown();
    });

    it('should use datafile immediately while starting background stream', async () => {
      vi.useRealTimers(); // Need real timers for delayed stream

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return stream.response;
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const providedDatafile = makeBundled({
        projectId: 'provided',
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        datafile: providedDatafile,
      });

      // Initialize waits for stream confirmation; push primed so it resolves
      const initPromise = client.initialize();
      await new Promise((r) => setTimeout(r, 0));
      stream.push({
        type: 'primed',
        revision: 1,
        projectId: 'provided',
        environment: 'production',
      });
      await initPromise;

      // First evaluate uses provided datafile immediately
      const result1 = await client.evaluate('flagA');
      expect(result1.value).toBe(false); // variant 0 from provided
      expect(result1.metrics?.source).toBe('in-memory');

      // Now push stream data (with newer configUpdatedAt)
      stream.push({
        type: 'datafile',
        data: makeBundled({
          projectId: 'stream',
          configUpdatedAt: 2,
          definitions: {
            flagA: {
              environments: { production: 1 },
              variants: [false, true],
            },
          },
        }),
      });

      // Wait for stream to deliver
      await new Promise((r) => setTimeout(r, 0));

      const result2 = await client.evaluate('flagA');
      expect(result2.value).toBe(true); // variant 1 from stream

      stream.close();
      await client.shutdown();
    });

    it('should send X-Revision header when provided datafile has revision', async () => {
      vi.useRealTimers();

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return stream.response;
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const providedDatafile = makeBundled({ revision: 42 });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        datafile: providedDatafile,
      });

      // Push primed so initialize() resolves without waiting for timeout
      const initPromise = client.initialize();
      await new Promise((r) => setTimeout(r, 0));
      stream.push({
        type: 'primed',
        revision: 42,
        projectId: 'prj_123',
        environment: 'production',
      });
      await initPromise;

      // The stream request should include the X-Revision header
      const streamCall = fetchMock.mock.calls.find((call) => {
        const url = typeof call[0] === 'string' ? call[0] : call[0]!.toString();
        return url.includes('/v1/stream');
      });
      expect(streamCall).toBeDefined();
      const headers = streamCall![1]!.headers as Record<string, string>;
      expect(headers['X-Revision']).toBe('42');

      stream.close();
      await client.shutdown();
    });

    it('should not send X-Revision header when provided datafile has no revision', async () => {
      vi.useRealTimers();

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return stream.response;
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      // DatafileInput without revision field
      const providedDatafile = {
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
        environment: 'production',
        projectId: 'prj_123',
        configUpdatedAt: 1,
      };

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        datafile: providedDatafile,
      });

      // Push a datafile so initialize() resolves without waiting for timeout
      const initPromise = client.initialize();
      await new Promise((r) => setTimeout(r, 0));
      stream.push({
        type: 'datafile',
        data: makeBundled({ configUpdatedAt: 1 }),
      });
      await initPromise;

      const streamCall = fetchMock.mock.calls.find((call) => {
        const url = typeof call[0] === 'string' ? call[0] : call[0]!.toString();
        return url.includes('/v1/stream');
      });
      expect(streamCall).toBeDefined();
      const headers = streamCall![1]!.headers as Record<string, string>;
      expect(headers['X-Revision']).toBeUndefined();

      stream.close();
      await client.shutdown();
    });

    it('should handle primed response and keep using provided datafile', async () => {
      vi.useRealTimers();

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return stream.response;
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const providedDatafile = makeBundled({
        revision: 33,
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        datafile: providedDatafile,
      });

      // Server responds with primed (our revision is current),
      // which resolves initialize() without sending a full datafile
      const initPromise = client.initialize();
      await new Promise((r) => setTimeout(r, 0));
      stream.push({
        type: 'primed',
        revision: 33,
        projectId: 'prj_123',
        environment: 'production',
      });
      await initPromise;

      // Primed confirms the data is current — value is unchanged,
      // state is connected and streaming
      const result = await client.evaluate('flagA');
      expect(result.value).toBe(false); // variant 0 from provided
      expect(result.metrics?.connectionState).toBe('connected');
      expect(result.metrics?.mode).toBe('streaming');

      stream.close();
      await client.shutdown();
    });

    it('should handle primed then subsequent datafile update', async () => {
      vi.useRealTimers();

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return stream.response;
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const providedDatafile = makeBundled({
        revision: 5,
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        datafile: providedDatafile,
      });

      // Server responds with primed first, resolving initialize()
      const initPromise = client.initialize();
      await new Promise((r) => setTimeout(r, 0));
      stream.push({
        type: 'primed',
        revision: 5,
        projectId: 'prj_123',
        environment: 'production',
      });
      await initPromise;

      // Then server pushes a new datafile (config changed)
      stream.push({
        type: 'datafile',
        data: makeBundled({
          configUpdatedAt: 2,
          definitions: {
            flagA: {
              environments: { production: 1 },
              variants: [false, true],
            },
          },
        }),
      });
      await new Promise((r) => setTimeout(r, 0));

      // Should use the updated data
      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true); // variant 1 from stream update

      stream.close();
      await client.shutdown();
    });

    it('should not start polling from stream disconnect during initialization', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      let pollCount = 0;

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return Promise.resolve(new Response(null, { status: 500 }));
        }
        if (url.includes('/v1/datafile')) {
          pollCount++;
          return Promise.resolve(Response.json(makeBundled()));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: { initTimeoutMs: 5000 },
        polling: { intervalMs: 30_000, initTimeoutMs: 5000 },
      });

      // Stream retries with backoff; advance timers so the init timeout fires
      const initPromise = client.initialize();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(pollCount).toBe(0);
      await vi.advanceTimersByTimeAsync(101);
      await initPromise;

      // Disconnects during retries never start polling; only an exhausted stream does.
      expect(pollCount).toBe(0);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
        '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
      );

      await client.shutdown();
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    });
  });

  // ---------------------------------------------------------------------------
  // Degraded connection scenarios
  // ---------------------------------------------------------------------------
  describe('degraded connection scenarios', () => {
    it('should transition to degraded on disconnect and back to streaming on reconnect with newer data', async () => {
      const datafile1 = makeBundled({
        configUpdatedAt: 1,
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });
      const datafile2 = makeBundled({
        configUpdatedAt: 2,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      let streamCount = 0;
      const streams: ReturnType<typeof createMockStream>[] = [];

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          streamCount++;
          const s = createMockStream();
          streams.push(s);
          return s.response;
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });
      const initPromise = client.initialize();

      // Allow the eager bundled load (returns undefined) to settle
      // so the stream connection is started
      await vi.advanceTimersByTimeAsync(0);

      // First stream sends datafile
      streams[0]!.push({ type: 'datafile', data: datafile1 });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      // Verify streaming state
      const result1 = await client.evaluate('flagA');
      expect(result1.value).toBe(false);
      expect(result1.metrics?.connectionState).toBe('connected');

      // Disconnect (server closes stream)
      streams[0]!.close();
      await vi.advanceTimersByTimeAsync(0);

      // Verify degraded state
      const result2 = await client.evaluate('flagA');
      expect(result2.value).toBe(false);
      expect(result2.metrics?.connectionState).toBe('disconnected');

      // Advance past reconnection backoff (minimum 1s gap)
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(0);

      // Push newer data on reconnected stream
      expect(streamCount).toBeGreaterThanOrEqual(2);
      streams[1]!.push({ type: 'datafile', data: datafile2 });
      await vi.advanceTimersByTimeAsync(0);

      // Verify back to streaming with newer data
      const result3 = await client.evaluate('flagA');
      expect(result3.value).toBe(true);
      expect(result3.metrics?.connectionState).toBe('connected');

      await client.shutdown();
    });

    it('should detect zombie connection when pings stop arriving', async () => {
      const datafile = makeBundled();

      let streamCount = 0;
      const streams: ReturnType<typeof createMockStream>[] = [];

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          streamCount++;
          const s = createMockStream();
          streams.push(s);
          return s.response;
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });
      const initPromise = client.initialize();

      // Allow the eager bundled load to settle so the stream starts
      await vi.advanceTimersByTimeAsync(0);

      streams[0]!.push({ type: 'datafile', data: datafile });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      // Send pings for a while (proves connection is alive)
      streams[0]!.push({ type: 'ping' });
      await vi.advanceTimersByTimeAsync(30_000);
      streams[0]!.push({ type: 'ping' });
      await vi.advanceTimersByTimeAsync(30_000);

      // Verify still connected
      const result1 = await client.evaluate('flagA');
      expect(result1.metrics?.connectionState).toBe('connected');

      // Now stop sending pings, advance past timeout (90s)
      await vi.advanceTimersByTimeAsync(90_000);
      await vi.advanceTimersByTimeAsync(0);

      // Renew the zombie transport without degrading the selected source.
      expect(
        fetchMock.mock.calls.filter(([url]) =>
          String(url).endsWith('/v1/datafile'),
        ),
      ).toHaveLength(0);
      expect(streamCount).toBe(2);

      streams[1]!.push({ type: 'datafile', data: datafile });
      await vi.advanceTimersByTimeAsync(0);
      const result2 = await client.evaluate('flagA');
      expect(result2.value).toBe(result1.value);
      expect(result2.metrics).toMatchObject({
        mode: 'streaming',
        connectionState: 'connected',
        cacheStatus: 'HIT',
      });

      expect(errorSpy).not.toHaveBeenCalled();
      await client.shutdown();
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('should skip malformed JSON in stream and continue processing', async () => {
      const encoder = new TextEncoder();
      let streamController: ReadableStreamDefaultController<Uint8Array>;

      const body = new ReadableStream<Uint8Array>({
        start(c) {
          streamController = c;
        },
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return Promise.resolve(new Response(body, { status: 200 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });
      const initPromise = client.initialize();

      // Send malformed JSON first
      streamController!.enqueue(encoder.encode('not valid json\n'));
      await vi.advanceTimersByTimeAsync(0);

      // Then send valid datafile
      const datafile = makeBundled();
      streamController!.enqueue(
        encoder.encode(
          `${JSON.stringify({ type: 'datafile', data: datafile })}\n`,
        ),
      );
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true);
      expect(result.metrics?.connectionState).toBe('connected');

      expect(warnSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Failed to parse stream message, skipping',
      );

      streamController!.close();
      await client.shutdown();
      warnSpy.mockRestore();
    });

    it('should silently ignore empty lines in stream', async () => {
      const encoder = new TextEncoder();
      let streamController: ReadableStreamDefaultController<Uint8Array>;

      const body = new ReadableStream<Uint8Array>({
        start(c) {
          streamController = c;
        },
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return Promise.resolve(new Response(body, { status: 200 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });
      const initPromise = client.initialize();

      // Send empty lines
      streamController!.enqueue(encoder.encode('\n\n\n'));
      await vi.advanceTimersByTimeAsync(0);

      // Then valid datafile
      const datafile = makeBundled();
      streamController!.enqueue(
        encoder.encode(
          `${JSON.stringify({ type: 'datafile', data: datafile })}\n`,
        ),
      );
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true);

      // No warnings should have been logged for empty lines
      expect(warnSpy).not.toHaveBeenCalledWith(
        '@vercel/flags-core: Failed to parse stream message, skipping',
      );

      streamController!.close();
      await client.shutdown();
      warnSpy.mockRestore();
    });

    it('should handle 200 response with missing body', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return Promise.resolve(new Response(null, { status: 200 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: { initTimeoutMs: 2000 },
        polling: false,
      });

      const initPromise = client.initialize();
      await vi.advanceTimersByTimeAsync(2_000);
      await initPromise;

      const result = await client.evaluate('flagA');
      expect(result.metrics?.source).toBe('embedded');
      expect(result.metrics?.connectionState).toBe('disconnected');

      // Retryable stream errors are silent until retries are exhausted.
      expect(errorSpy).not.toHaveBeenCalledWith(
        '@vercel/flags-core: Stream error',
        expect.anything(),
      );

      await client.shutdown();
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    });

    it('should recover from network error mid-stream', async () => {
      const datafile = makeBundled();
      let streamCount = 0;
      const streams: ReturnType<typeof createMockStream>[] = [];

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          streamCount++;
          if (streamCount === 1) {
            // First stream: send datafile, then error
            const encoder = new TextEncoder();
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    `${JSON.stringify({ type: 'datafile', data: datafile })}\n`,
                  ),
                );
                // Schedule error after a tick
                setTimeout(
                  () => controller.error(new TypeError('network error')),
                  0,
                );
              },
            });
            return Promise.resolve(new Response(body, { status: 200 }));
          }
          // Subsequent streams: normal
          const s = createMockStream();
          streams.push(s);
          return s.response;
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });
      const initPromise = client.initialize();
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      // Should have received initial data
      const result1 = await client.evaluate('flagA');
      expect(result1.value).toBe(true);

      // Error fires, wait for disconnect
      await vi.advanceTimersByTimeAsync(0);

      // The error triggers reconnection. Advance past backoff.
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(0);

      expect(streamCount).toBeGreaterThanOrEqual(2);

      // Reconnect with new data
      streams[0]!.push({
        type: 'datafile',
        data: makeBundled({ configUpdatedAt: 2 }),
      });
      await vi.advanceTimersByTimeAsync(0);

      const result2 = await client.evaluate('flagA');
      expect(result2.metrics?.connectionState).toBe('connected');

      await client.shutdown();
      errorSpy.mockRestore();
    });

    it('should reject older data on stream reconnection', async () => {
      const newerData = makeBundled({
        configUpdatedAt: 2000,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });
      const olderData = makeBundled({
        configUpdatedAt: 1000,
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });

      let streamCount = 0;
      const streams: ReturnType<typeof createMockStream>[] = [];

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          streamCount++;
          const s = createMockStream();
          streams.push(s);
          return s.response;
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });
      const initPromise = client.initialize();

      // Allow the eager bundled load to settle so the stream starts
      await vi.advanceTimersByTimeAsync(0);

      // First stream sends newer data
      streams[0]!.push({ type: 'datafile', data: newerData });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      const result1 = await client.evaluate('flagA');
      expect(result1.value).toBe(true); // variant 1 from newer data

      // Stream disconnects
      streams[0]!.close();
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(0);

      // Reconnected stream sends older data
      expect(streamCount).toBeGreaterThanOrEqual(2);
      streams[1]!.push({ type: 'datafile', data: olderData });
      await vi.advanceTimersByTimeAsync(0);

      // The version guard rejects the older response after reconnection.
      const result2 = await client.evaluate('flagA');
      expect(result2.value).toBe(true); // still variant 1
      expect(result2.metrics?.connectionState).toBe('connected');
      expect((await client.getDatafile()).configUpdatedAt).toBe(2000);

      await client.shutdown();
    });

    it('should cleanly shut down mid-stream', async () => {
      const stream = createMockStream();
      const cleanupCtx = setRequestContext({ host: 'example.com' });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });
      const initPromise = client.initialize();

      stream.push({ type: 'datafile', data: makeBundled() });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      // Verify connected
      const result = await client.evaluate('flagA', undefined, undefined);
      expect(result.metrics?.connectionState).toBe('connected');

      // Shutdown while stream is still open — should not throw
      await client.shutdown();
      await vi.advanceTimersByTimeAsync(0);

      // No stream requests should happen after shutdown, which
      // we verify by checking the calls that actually happened
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls).toEqual([
        [
          'https://flags.vercel.com/v1/stream',
          {
            headers: streamRequestHeaders,
            signal: expect.any(AbortSignal),
          },
        ],
        [
          'https://flags.vercel.com/v1/ingest',
          {
            headers: ingestRequestHeaders,
            method: 'POST',
            body: JSON.stringify([
              {
                type: 'FLAGS_CONFIG_READ',
                ts: date.getTime(),
                payload: {
                  invocationHost: 'example.com',
                  configOrigin: 'in-memory',
                  cacheStatus: 'HIT',
                  cacheAction: 'FOLLOWING',
                  cacheIsFirstRead: true,
                  cacheIsBlocking: false,
                  duration: 0,
                  configUpdatedAt: 1,
                  mode: 'stream',
                  revision: '1',
                  environment: 'production',
                },
              },
              {
                type: 'FLAG_EVALUATION',
                ts: date.getTime(),
                payload: {
                  flagKey: 'flagA',
                  variant: undefined,
                  reason: 'paused',
                  evaluationCount: 1,
                  periodStartedAt: minuteBucketTs(date.getTime()),
                  revision: '1',
                },
              },
            ]),
          },
        ],
      ]);

      await vi.advanceTimersByTimeAsync(5_000);

      // still no streaming calls, as the count has not changed from above
      expect(fetchMock).toHaveBeenCalledTimes(2);
      cleanupCtx();
    });
  });

  // ---------------------------------------------------------------------------
  // getDatafile
  // ---------------------------------------------------------------------------
  describe('getDatafile', () => {
    it('should return bundled definitions when called without initialize', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      const result = await client.getDatafile();
      expect(result.metrics.source).toBe('embedded');
      expect(result.metrics.cacheStatus).toBe('STALE');
      expect(result.metrics.connectionState).toBe('disconnected');

      await client.shutdown();
    });

    it('should fetch datafile when called without initialize and no bundled definitions', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-file',
        definitions: null,
      });

      const fetchedDatafile = makeBundled({ projectId: 'fetched' });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(Response.json(fetchedDatafile));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      const result = await client.getDatafile();
      expect(result.metrics.source).toBe('remote');
      expect(result.metrics.cacheStatus).toBe('MISS');

      await client.shutdown();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/datafile',
        {
          headers: datafileRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );
    });

    it('should throw when called without initialize and all sources fail', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-file',
        definitions: null,
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          return Promise.resolve(new Response(null, { status: 500 }));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      const rejection = expect(client.getDatafile()).rejects.toThrow(
        '@vercel/flags-core: No flag definitions available',
      );
      // Lazy initialization and the read use the same fallback sequence as evaluate.
      await vi.advanceTimersByTimeAsync(600);
      await rejection;

      await client.shutdown();
    });

    it('should return cached data when stream is connected', async () => {
      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, { fetch: fetchMock });

      const initPromise = client.initialize();
      stream.push({ type: 'datafile', data: makeBundled() });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      const result = await client.getDatafile();
      expect(result.metrics.source).toBe('in-memory');
      expect(result.metrics.cacheStatus).toBe('HIT');
      expect(result.metrics.connectionState).toBe('connected');

      stream.close();
      await client.shutdown();

      // no evaluate call so no usage tracking
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/stream',
        {
          headers: streamRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );
    });

    it('should use build step path when CI=1', async () => {
      process.env.CI = '1';

      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      const client = createClient(sdkKey, { fetch: fetchMock });
      const result = await client.getDatafile();

      expect(result.metrics.source).toBe('embedded');
      expect(result.metrics.cacheStatus).toBe('MISS');

      await client.shutdown();
    });

    it('should return cached data on repeated calls', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      const result1 = await client.getDatafile();
      expect(result1.metrics).toEqual({
        cacheStatus: 'STALE',
        connectionState: 'disconnected',
        mode: 'offline',
        readMs: 0,
        source: 'embedded',
      });

      const result2 = await client.getDatafile();
      expect(result2.metrics).toEqual({
        cacheStatus: 'STALE',
        connectionState: 'disconnected',
        mode: 'offline',
        readMs: 0,
        source: 'embedded',
      });

      await client.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // getFallbackDatafile
  // ---------------------------------------------------------------------------
  describe('getFallbackDatafile', () => {
    it('should return bundled definitions when available', async () => {
      const bundled = makeBundled();

      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: bundled,
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      const result = await client.getFallbackDatafile();
      expect(result).toEqual(bundled);

      await client.shutdown();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should throw FallbackNotFoundError for missing-file state', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-file',
        definitions: null,
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      await expect(client.getFallbackDatafile()).rejects.toThrow(
        'Bundled definitions file not found',
      );

      try {
        await client.getFallbackDatafile();
      } catch (error) {
        expect((error as Error).name).toBe('FallbackNotFoundError');
      }

      await client.shutdown();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should throw FallbackEntryNotFoundError for missing-entry state', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-entry',
        definitions: null,
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      await expect(client.getFallbackDatafile()).rejects.toThrow(
        '@vercel/flags-core: No bundled definitions found for SDK key',
      );

      try {
        await client.getFallbackDatafile();
      } catch (error) {
        expect((error as Error).name).toBe('FallbackEntryNotFoundError');
      }

      await client.shutdown();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should throw for unexpected-error state', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'unexpected-error',
        definitions: null,
        error: new Error('Some error'),
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      await expect(client.getFallbackDatafile()).rejects.toThrow(
        '@vercel/flags-core: Failed to read bundled definitions',
      );

      await client.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // configUpdatedAt guard
  // ---------------------------------------------------------------------------
  describe('configUpdatedAt guard', () => {
    it('should not overwrite newer data with older stream message', async () => {
      const newerDatafile = makeBundled({
        configUpdatedAt: 2000,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      const olderDatafile = makeBundled({
        configUpdatedAt: 1000,
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });

      const stream = createMockStream();
      const cleanupCtx = setRequestContext({ host: 'example.com' });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      const initPromise = client.initialize();

      // Send newer data first
      stream.push({ type: 'datafile', data: newerDatafile });
      await vi.advanceTimersByTimeAsync(10);
      await initPromise;

      // Then send older data
      stream.push({ type: 'datafile', data: olderDatafile });
      await vi.advanceTimersByTimeAsync(50);

      // Keep the newer data; the older message was rejected.
      const result = await client.evaluate('flagA', undefined, undefined);
      expect(result.value).toBe(true); // variant 1 = newer
      expect((await client.getDatafile()).configUpdatedAt).toBe(2000);

      stream.close();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://flags.vercel.com/v1/stream',
        {
          headers: streamRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );
      await client.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        {
          method: 'POST',
          headers: ingestRequestHeaders,
          body: JSON.stringify([
            {
              type: 'FLAGS_CONFIG_READ',
              ts: date.getTime() + 60,
              payload: {
                invocationHost: 'example.com',
                configOrigin: 'in-memory',
                cacheStatus: 'HIT',
                cacheAction: 'FOLLOWING',
                cacheIsFirstRead: true,
                cacheIsBlocking: false,
                duration: 0,
                configUpdatedAt: 2000,
                mode: 'stream',
                revision: '1',
                environment: 'production',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: date.getTime() + 60,
              payload: {
                flagKey: 'flagA',
                variant: undefined,
                reason: 'paused',
                evaluationCount: 1,
                periodStartedAt: minuteBucketTs(date.getTime() + 60),
                revision: '1',
              },
            },
          ]),
        },
      );
      cleanupCtx();
    });

    it('should skip stream data with equal configUpdatedAt', async () => {
      const data1 = makeBundled({
        configUpdatedAt: 1000,
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });

      const data2 = makeBundled({
        configUpdatedAt: 1000, // Same
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      const initPromise = client.initialize();

      stream.push({ type: 'datafile', data: data1 });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;
      expect((await client.evaluate('flagA')).value).toBe(false);

      stream.push({ type: 'datafile', data: data2 });
      await vi.advanceTimersByTimeAsync(0);

      // Keep the first data; equal configUpdatedAt is not newer.
      const result = await client.evaluate('flagA');
      expect(result.value).toBe(false); // variant 0 = data1
      expect((await client.getDatafile()).configUpdatedAt).toBe(1000);

      stream.close();
      await client.shutdown();
    });

    it('should accept updates when current data has no configUpdatedAt', async () => {
      vi.useRealTimers();

      const providedDatafile = makeBundled({
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });
      // Remove configUpdatedAt to simulate a plain DatafileInput
      delete (providedDatafile as Record<string, unknown>).configUpdatedAt;

      const streamData = makeBundled({
        configUpdatedAt: 1000,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        datafile: providedDatafile,
        polling: false,
      });

      // Push stream data so initialize() resolves without waiting for timeout
      const initPromise = client.initialize();
      await new Promise((r) => setTimeout(r, 0));
      stream.push({ type: 'datafile', data: streamData });
      await initPromise;

      // The stream data replaced the provided datafile (which had no configUpdatedAt)
      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true); // variant 1 = stream

      stream.close();
      await client.shutdown();
    });

    it('should reject older stream responses with string configUpdatedAt', async () => {
      const newerDatafile = {
        ...makeBundled({
          definitions: {
            flagA: {
              environments: { production: 1 },
              variants: [false, true],
            },
          },
        }),
        configUpdatedAt: '2000' as unknown as number,
      };

      const olderDatafile = {
        ...makeBundled({
          definitions: {
            flagA: {
              environments: { production: 0 },
              variants: [false, true],
            },
          },
        }),
        configUpdatedAt: '1000' as unknown as number,
      };

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      const initPromise = client.initialize();

      stream.push({ type: 'datafile', data: newerDatafile });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;
      expect((await client.evaluate('flagA')).value).toBe(true);

      stream.push({ type: 'datafile', data: olderDatafile });
      await vi.advanceTimersByTimeAsync(0);

      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true); // variant 1 = newer
      expect((await client.getDatafile()).configUpdatedAt).toBe('2000');

      stream.close();
      await client.shutdown();
    });

    it('should accept updates when configUpdatedAt is a non-numeric string', async () => {
      vi.useRealTimers();

      const currentData = {
        ...makeBundled({
          definitions: {
            flagA: {
              environments: { production: 0 },
              variants: [false, true],
            },
          },
        }),
        configUpdatedAt: 'not-a-number' as unknown as number,
      };

      const newData = makeBundled({
        configUpdatedAt: 1000,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      const initPromise = client.initialize();

      stream.push({ type: 'datafile', data: currentData });
      await new Promise((r) => setTimeout(r, 10));
      await initPromise;

      stream.push({ type: 'datafile', data: newData });
      await new Promise((r) => setTimeout(r, 50));

      // Should accept update since current configUpdatedAt is unparseable
      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true); // variant 1 = newData

      stream.close();
      await client.shutdown();
    });

    it('should not overwrite newer in-memory data via getDatafile', async () => {
      vi.useRealTimers();

      const newerDatafile = makeBundled({
        configUpdatedAt: 2000,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      const initPromise = client.initialize();

      stream.push({ type: 'datafile', data: newerDatafile });
      await new Promise((r) => setTimeout(r, 10));
      await initPromise;

      // getDatafile and then evaluate — data should still be newer
      await client.getDatafile();

      const result = await client.evaluate('flagA');
      expect(result.value).toBe(true); // variant 1 = newer

      stream.close();
      await client.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // Evaluate behavior
  // ---------------------------------------------------------------------------
  describe('evaluate behavior', () => {
    it('should return FLAG_NOT_FOUND with defaultValue for missing flag', async () => {
      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: makeBundled(),
        buildStep: true,
      });

      const result = await client.evaluate('nonexistent-flag', 'default');

      expect(result.value).toBe('default');
      expect(result.reason).toBe('error');
      expect(result.errorCode).toBe('FLAG_NOT_FOUND');
      expect(result.errorMessage).toContain(
        '@vercel/flags-core: Definition not found for flag "nonexistent-flag"',
      );
    });

    it('should return FLAG_NOT_FOUND with undefined value when no defaultValue is provided for missing flag', async () => {
      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: makeBundled(),
        buildStep: true,
      });

      const result = await client.evaluate('nonexistent-flag');

      expect(result.value).toBeUndefined();
      expect(result.reason).toBe('error');
      expect(result.errorCode).toBe('FLAG_NOT_FOUND');
      expect(result.errorMessage).toContain(
        '@vercel/flags-core: Definition not found for flag "nonexistent-flag"',
      );
    });

    it('should evaluate existing paused flag', async () => {
      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: makeBundled(),
        buildStep: true,
      });

      const result = await client.evaluate('flagA');

      expect(result.value).toBe(true);
      expect(result.reason).toBe('paused');
    });

    it('should pass entities for targeting evaluation', async () => {
      const datafile = makeBundled({
        definitions: {
          'targeted-flag': {
            environments: {
              production: {
                // targets is the packed shorthand for targeting rules
                targets: [{}, { user: { id: ['user-123'] } }],
                fallthrough: 0,
              },
            },
            variants: ['default', 'targeted'],
          },
        },
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile,
        buildStep: true,
      });

      const result = await client.evaluate('targeted-flag', 'default', {
        user: { id: 'user-123' },
      });

      expect(result.value).toBe('targeted');
      expect(result.reason).toBe('target_match');
    });

    it('should use empty entities when not provided', async () => {
      const datafile = makeBundled({
        definitions: {
          'targeted-flag': {
            environments: {
              production: {
                targets: [{}, { user: { id: ['user-123'] } }],
                fallthrough: 0,
              },
            },
            variants: ['default', 'targeted'],
          },
        },
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile,
        buildStep: true,
      });

      const result = await client.evaluate('targeted-flag');

      expect(result.value).toBe('default');
      expect(result.reason).toBe('fallthrough');
    });

    it('should work with different value types', async () => {
      const datafile = makeBundled({
        definitions: {
          boolFlag: {
            environments: { production: 0 },
            variants: [true],
          },
          stringFlag: {
            environments: { production: 0 },
            variants: ['hello'],
          },
          numberFlag: {
            environments: { production: 0 },
            variants: [42],
          },
          jsonFlag: {
            environments: { production: 0 },
            variants: [{ color: 'red', size: 12 }],
          },
        },
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile,
        buildStep: true,
      });

      expect((await client.evaluate('boolFlag')).value).toBe(true);
      expect((await client.evaluate('stringFlag')).value).toBe('hello');
      expect((await client.evaluate('numberFlag')).value).toBe(42);
      expect((await client.evaluate('jsonFlag')).value).toEqual({
        color: 'red',
        size: 12,
      });
    });

    it('should call internalReportValue when projectId exists', async () => {
      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: makeBundled({ projectId: 'my-project-id' }),
        buildStep: true,
      });

      await client.evaluate('flagA');

      expect(internalReportValue).toHaveBeenCalledWith('flagA', true, {
        originProjectId: 'my-project-id',
        originProvider: 'vercel',
        reason: 'paused',
        outcomeType: 'value',
      });
    });

    it('should not call internalReportValue when projectId is missing', async () => {
      const datafile = makeBundled();
      delete (datafile as Record<string, unknown>).projectId;

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile,
        buildStep: true,
      });

      await client.evaluate('flagA');

      expect(internalReportValue).not.toHaveBeenCalled();
    });

    it('should call internalReportValue with target_match reason', async () => {
      const datafile = makeBundled({
        projectId: 'my-project-id',
        definitions: {
          'targeted-flag': {
            environments: {
              production: {
                targets: [{}, { user: { id: ['user-123'] } }],
                fallthrough: 0,
              },
            },
            variants: ['default', 'targeted'],
          },
        },
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile,
        buildStep: true,
      });

      await client.evaluate('targeted-flag', 'default', {
        user: { id: 'user-123' },
      });

      expect(internalReportValue).toHaveBeenCalledWith(
        'targeted-flag',
        'targeted',
        {
          originProjectId: 'my-project-id',
          originProvider: 'vercel',
          reason: 'target_match',
          outcomeType: 'value',
        },
      );
    });

    it('should call internalReportValue with fallthrough reason', async () => {
      const datafile = makeBundled({
        projectId: 'my-project-id',
        definitions: {
          'targeted-flag': {
            environments: {
              production: {
                targets: [{}, { user: { id: ['user-123'] } }],
                fallthrough: 0,
              },
            },
            variants: ['default', 'targeted'],
          },
        },
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile,
        buildStep: true,
      });

      // No entities provided, so no target matches → fallthrough
      await client.evaluate('targeted-flag');

      expect(internalReportValue).toHaveBeenCalledWith(
        'targeted-flag',
        'default',
        {
          originProjectId: 'my-project-id',
          originProvider: 'vercel',
          reason: 'fallthrough',
          outcomeType: 'value',
        },
      );
    });

    it('should not include outcomeType for error reason in internalReportValue', async () => {
      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: makeBundled({ projectId: 'my-project-id' }),
        buildStep: true,
      });

      await client.evaluate('nonexistent-flag', 'fallback');

      expect(internalReportValue).toHaveBeenCalledWith(
        'nonexistent-flag',
        'fallback',
        {
          originProjectId: 'my-project-id',
          originProvider: 'vercel',
          reason: 'error',
        },
      );
      // Verify outcomeType is NOT present in the call
      const callArgs = vi.mocked(internalReportValue).mock.calls[0];
      expect(callArgs?.[2]).not.toHaveProperty('outcomeType');
    });

    it('should call internalReportValue with error reason when flag is not found', async () => {
      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: makeBundled({ projectId: 'my-project-id' }),
        buildStep: true,
      });

      await client.evaluate('nonexistent-flag', 'default');

      expect(internalReportValue).toHaveBeenCalledWith(
        'nonexistent-flag',
        'default',
        {
          originProjectId: 'my-project-id',
          originProvider: 'vercel',
          reason: 'error',
        },
      );
    });
  });

  // ---------------------------------------------------------------------------
  // Concurrent initialization
  // ---------------------------------------------------------------------------
  describe('concurrent initialization', () => {
    it('should deduplicate concurrent initialize() calls', async () => {
      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, { fetch: fetchMock });

      // Call initialize three times concurrently
      const p1 = client.initialize();
      const p2 = client.initialize();
      const p3 = client.initialize();

      stream.push({ type: 'datafile', data: makeBundled() });
      await vi.advanceTimersByTimeAsync(0);

      await Promise.all([p1, p2, p3]);

      // Stream should have been fetched only once
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/stream',
        {
          headers: streamRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );

      stream.close();
      await client.shutdown();
      await vi.advanceTimersByTimeAsync(0);

      // didn't evaluate any flags, so no config reads tracked
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should deduplicate concurrent evaluate() calls that trigger initialize, and only track one read when request context is set', async () => {
      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      // Set up a fake request context so usage tracking deduplicates
      const cleanupContext = setRequestContext({
        'x-vercel-id': 'iad1::req-abc123',
        host: 'myapp.vercel.app',
      });

      const client = createClient(sdkKey, { fetch: fetchMock });

      // Three concurrent evaluates trigger lazy initialization
      const p1 = client.evaluate('flagA', undefined, undefined);
      const p2 = client.evaluate('flagA', undefined, undefined);
      const p3 = client.evaluate('flagA', undefined, undefined);

      stream.push({ type: 'datafile', data: makeBundled() });
      await vi.advanceTimersByTimeAsync(0);

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

      // All should have the same value
      expect(r1.value).toBe(true);
      expect(r2.value).toBe(true);
      expect(r3.value).toBe(true);

      // Stream should have been fetched only once
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/stream',
        {
          headers: streamRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );

      stream.close();
      await client.shutdown();

      cleanupContext();

      // Only a single config read should be tracked thanks to request context deduplication
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        {
          body: JSON.stringify([
            {
              type: 'FLAGS_CONFIG_READ',
              ts: date.getTime(),
              payload: {
                vercelRequestId: 'iad1::req-abc123',
                invocationHost: 'myapp.vercel.app',
                configOrigin: 'in-memory',
                cacheStatus: 'HIT',
                cacheAction: 'FOLLOWING',
                cacheIsFirstRead: true,
                cacheIsBlocking: false,
                duration: 0,
                configUpdatedAt: 1,
                mode: 'stream',
                revision: '1',
                environment: 'production',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: date.getTime(),
              payload: {
                flagKey: 'flagA',
                variant: undefined,
                reason: 'paused',
                evaluationCount: 3,
                periodStartedAt: minuteBucketTs(date.getTime()),
                revision: '1',
              },
            },
          ]),
          headers: ingestRequestHeaders,
          method: 'POST',
        },
      );
    });

    it('should skip tracking when request context is missing', async () => {
      const stream = createMockStream();

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, { fetch: fetchMock });

      // Three concurrent evaluates trigger lazy initialization
      const p1 = client.evaluate('flagA', undefined, undefined);
      const p2 = client.evaluate('flagA', undefined, undefined);
      const p3 = client.evaluate('flagA', undefined, undefined);

      stream.push({ type: 'datafile', data: makeBundled() });
      await vi.advanceTimersByTimeAsync(0);

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

      // All should have the same value
      expect(r1.value).toBe(true);
      expect(r2.value).toBe(true);
      expect(r3.value).toBe(true);

      // Stream should have been fetched only once
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/stream',
        {
          headers: streamRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );

      stream.close();
      await client.shutdown();
      // Config reads skip without request context, but evaluations are still reported.
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expectEvaluationOnlyIngest(3);
    });

    it('should start only one retry loop when concurrent evaluate() calls hit a failing stream', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          // Stream returns 502 — triggers retry loop
          return Promise.resolve(new Response(null, { status: 502 }));
        }
        return Promise.resolve(new Response('', { status: 200 }));
      });

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: { initTimeoutMs: 1_500 },
        polling: false,
      });

      // Three concurrent evaluates all trigger lazy initialization
      const p1 = client.evaluate('flagA');
      const p2 = client.evaluate('flagA');
      const p3 = client.evaluate('flagA');

      // Advance past the stream init timeout.
      // The minimum reconnection gap is 1s, so: attempt at t=0 (fail),
      // retry at t=1000 (fail, backoff(2) >= 1s), timeout at t=1500.
      await vi.advanceTimersByTimeAsync(1_500);

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

      // All should resolve (falling back to bundled after stream timeout)
      expect(r1.value).toBe(true);
      expect(r2.value).toBe(true);
      expect(r3.value).toBe(true);

      // Concurrent callers share the same init promise, so only one retry
      // loop is started. With 1500ms timeout: attempt at retryCount=0 fails,
      // minimum gap enforces 1s delay → retry at retryCount=1 fails at t=1000,
      // backoff(2) >= 1s exceeds remaining timeout → falls back to bundled.
      // So exactly 2 stream attempts (one loop, two iterations).
      const streamCalls = fetchMock.mock.calls.filter((call) =>
        call[0]?.toString().includes('/v1/stream'),
      );
      expect(streamCalls).toHaveLength(2);
      // Verify only one retry loop: all stream calls should have sequential
      // X-Retry-Attempt headers (0, 1) from a single loop
      const h0 = streamCalls[0]?.[1]?.headers as Record<string, string>;
      const h1 = streamCalls[1]?.[1]?.headers as Record<string, string>;
      expect(h0['X-Retry-Attempt']).toBe('0');
      expect(h1['X-Retry-Attempt']).toBe('1');

      // Retryable stream errors are silent until retries are exhausted.
      expect(errorSpy).not.toHaveBeenCalledWith(
        '@vercel/flags-core: Stream error',
        expect.anything(),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Stream initialization timeout, falling back while continuing to connect in the background',
      );
      errorSpy.mockRestore();
      warnSpy.mockRestore();

      await client.shutdown();
    });

    it('should allow re-initialization after failure', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-file',
        definitions: null,
      });

      let fetchCallCount = 0;
      const cleanupCtx = setRequestContext({ host: 'example.com' });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/datafile')) {
          fetchCallCount++;
          if (fetchCallCount <= 3) {
            // Exhaust all attempts for the first initialization
            return Promise.resolve(new Response(null, { status: 500 }));
          }
          // The next initialization succeeds
          return Promise.resolve(Response.json(makeBundled()));
        }
        if (url.includes('/v1/ingest')) return Promise.resolve(new Response());
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      // First initialize fails (no bundled, fetch returns 500)
      const rejection = expect(client.initialize()).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(300);
      await rejection;
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://flags.vercel.com/v1/datafile',
        {
          headers: datafileRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );

      // Second initialize should retry — fetch now succeeds
      await client.initialize();
      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(fetchMock).toHaveBeenCalledWith(
        'https://flags.vercel.com/v1/datafile',
        {
          headers: datafileRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );

      const result = await client.evaluate('flagA', undefined, undefined);
      expect(result.value).toBe(true);

      expect(fetchMock).toHaveBeenCalledTimes(4);
      await client.shutdown();
      expect(fetchMock).toHaveBeenCalledTimes(5);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        {
          headers: ingestRequestHeaders,
          method: 'POST',
          body: JSON.stringify([
            {
              type: 'FLAGS_CONFIG_READ',
              ts: date.getTime() + 300,
              payload: {
                invocationHost: 'example.com',
                configOrigin: 'in-memory',
                cacheStatus: 'HIT',
                cacheAction: 'NONE',
                cacheIsFirstRead: true,
                cacheIsBlocking: false,
                duration: 0,
                configUpdatedAt: 1,
                mode: 'offline',
                revision: '1',
                environment: 'production',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: date.getTime() + 300,
              payload: {
                flagKey: 'flagA',
                variant: undefined,
                reason: 'paused',
                evaluationCount: 1,
                periodStartedAt: minuteBucketTs(date.getTime() + 300),
                revision: '1',
              },
            },
          ]),
        },
      );
      cleanupCtx();
    });
  });

  // ---------------------------------------------------------------------------
  // Multiple clients
  // ---------------------------------------------------------------------------
  describe('multiple clients', () => {
    it('should maintain independent state for each client', async () => {
      const datafileA = makeBundled({
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: ['a-value', 'b-value'],
          },
        },
      });

      const datafileB = makeBundled({
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: ['a-value', 'b-value'],
          },
        },
      });

      const clientA = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: datafileA,
        buildStep: true,
      });

      const clientB = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: datafileB,
        buildStep: true,
      });

      const resultA = await clientA.evaluate('flagA');
      const resultB = await clientB.evaluate('flagA');

      expect(resultA.value).toBe('a-value');
      expect(resultB.value).toBe('b-value');

      // Shutdown one, other should still work
      await clientA.shutdown();

      const resultB2 = await clientB.evaluate('flagA');
      expect(resultB2.value).toBe('b-value');

      await clientB.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // Lazy initialization
  // ---------------------------------------------------------------------------
  describe('lazy initialization', () => {
    it('should load bundled definitions but not stream or poll on creation', () => {
      const client = createClient(sdkKey, {
        buildStep: false,
        fetch: fetchMock,
      });

      expect(client).toBeDefined();
      expect(fetchMock).not.toHaveBeenCalled();
      // Bundled definitions are read eagerly when the SDK key is known
      expect(readBundledDefinitions).toHaveBeenCalledTimes(1);
    });

    it('should read bundled definitions only once across creation and evaluation', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });
      const client = createClient(sdkKey, {
        buildStep: false,
        stream: false,
        polling: false,
        fetch: fetchMock,
      });

      const result = await client.evaluate('flagA');

      expect(result.metrics?.source).toBe('embedded');
      expect(readBundledDefinitions).toHaveBeenCalledTimes(1);
      await client.shutdown();
    });

    it('should load bundled definitions on creation by VERCEL_PROJECT_ID in OIDC mode', async () => {
      vi.stubEnv('VERCEL_PROJECT_ID', 'prj_env');
      vi.stubEnv('VERCEL_ENV', 'development');
      getVercelOidcTokenMock.mockClear();
      try {
        createClient({ buildStep: false, fetch: fetchMock });

        expect(readBundledDefinitions).toHaveBeenCalledTimes(1);
        const auth = vi.mocked(readBundledDefinitions).mock.calls[0]![0];
        expect(auth.getStaticBundledDefinitionsLookup()).toEqual({
          type: 'project-id',
          projectId: 'prj_env',
          environment: 'development',
        });
        expect(getVercelOidcTokenMock).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('should not load bundled definitions on creation in OIDC mode without a known VERCEL_ENV', () => {
      vi.stubEnv('VERCEL_PROJECT_ID', 'prj_env');
      vi.stubEnv('VERCEL_ENV', '');
      getVercelOidcTokenMock.mockClear();
      try {
        createClient({ buildStep: false, fetch: fetchMock });

        expect(readBundledDefinitions).not.toHaveBeenCalled();
        expect(getVercelOidcTokenMock).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('should not load bundled definitions on creation in OIDC mode without VERCEL_PROJECT_ID', () => {
      vi.stubEnv('VERCEL_ENV', 'production');
      vi.stubEnv('VERCEL_PROJECT_ID', '');
      getVercelOidcTokenMock.mockClear();
      try {
        createClient({ buildStep: false, fetch: fetchMock });

        expect(readBundledDefinitions).not.toHaveBeenCalled();
        expect(getVercelOidcTokenMock).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('should not load bundled definitions on creation when a datafile is provided', () => {
      createClient(sdkKey, {
        buildStep: false,
        datafile: {
          definitions: {},
          environment: 'production',
          projectId: 'prj_123',
        },
        fetch: fetchMock,
      });

      expect(readBundledDefinitions).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // Failure behavior (no sources)
  // ---------------------------------------------------------------------------
  describe('failure behavior (no sources)', () => {
    it('should return defaultValue when all data sources fail', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-file',
        definitions: null,
      });

      const client = createClient(sdkKey, {
        buildStep: false,
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      const evaluation = client.evaluate('flagA', false);
      // Initialization and the subsequent read each exhaust their fetch retries.
      await vi.advanceTimersByTimeAsync(600);
      const result = await evaluation;

      expect(result).toEqual({
        value: false,
        variantId: null,
        reason: 'error',
        errorMessage: expect.stringContaining(
          '@vercel/flags-core: No flag definitions available',
        ),
      });
    });

    it('should report FLAG_EVALUATION without revision when no datafile is available', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-file',
        definitions: null,
      });

      const client = createClient(sdkKey, {
        buildStep: false,
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      const evaluation = client.evaluate('flagA', false);
      await vi.advanceTimersByTimeAsync(600);
      await evaluation;
      await client.shutdown();

      const ingestCall = fetchMock.mock.calls.find(([input]) =>
        String(input).includes('/v1/ingest'),
      );
      const events = JSON.parse(String(ingestCall?.[1]?.body)) as Array<{
        type: string;
        payload: Record<string, unknown>;
      }>;
      const evaluations = events.filter(
        (event) => event.type === 'FLAG_EVALUATION',
      );

      expect(evaluations).toHaveLength(1);
      expect(evaluations[0]?.payload).toMatchObject({ reason: 'error' });
      expect(evaluations[0]?.payload).not.toHaveProperty('revision');
    });

    it('should throw when all data sources fail and no defaultValue provided', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'missing-file',
        definitions: null,
      });

      const client = createClient(sdkKey, {
        buildStep: false,
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      const rejection = expect(client.evaluate('flagA')).rejects.toThrow(
        '@vercel/flags-core: No flag definitions available',
      );
      // Initialization and the subsequent read each exhaust their fetch retries.
      await vi.advanceTimersByTimeAsync(600);
      await rejection;
    });

    it('should use bundled definitions when stream and polling are disabled', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled(),
      });

      const client = createClient(sdkKey, {
        buildStep: false,
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      const result = await client.evaluate('flagA');

      expect(result.value).toBe(true);
      expect(result.reason).toBe('paused');
      expect(result.metrics?.source).toBe('embedded');
    });
  });

  // ---------------------------------------------------------------------------
  // Experiment exposure reporting
  // ---------------------------------------------------------------------------
  describe('experiment exposure reporting', () => {
    const definitions: BundledDefinitions['definitions'] = {
      flagA: {
        environments: {
          production: {
            fallthrough: {
              type: 'experiment',
            },
          },
        },
        variants: ['control-a', 'treatment-a'],
        variantIds: ['control-a', 'treatment-a'],
        seed: 101,
        experiment: {
          id: 'exp_a',
          base: ['user', 'key'],
          weights: [0, 1],
          defaultVariant: 0,
          enrollmentSeed: 101,
          rampId: 'ramp_a',
          rampPercentage: 50,
        },
      },
      flagB: {
        environments: {
          production: {
            fallthrough: { type: 'experiment' },
          },
        },
        variants: ['control-b', 'treatment-b'],
        variantIds: ['control-b', 'treatment-b'],
        seed: 202,
        experiment: {
          id: 'exp_b',
          base: ['session', 'key'],
          weights: [1, 0],
          defaultVariant: 0,
          enrollmentSeed: 202,
        },
      },
    };

    const entity = {
      user: { key: 'user_123' },
      session: { key: 'session_123' },
    };

    it('reports one exposure with the exact evaluation entity', async () => {
      const reportExposures = vi.fn();
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({ definitions }),
        experimental_reportExposures: reportExposures,
      });

      const result = await client.evaluate('flagA', undefined, entity);

      expect(result).toMatchObject({
        value: 'treatment-a',
        outcomeType: 'experiment',
        experiment: {
          id: 'exp_a',
          variantId: 'treatment-a',
          base: ['user', 'key'],
          rampId: 'ramp_a',
          rampPercentage: 50,
          assignmentReason: 'experiment',
        },
      });
      expect(reportExposures).toHaveBeenCalledOnce();
      expect(reportExposures).toHaveBeenCalledWith(
        [
          {
            flagKey: 'flagA',
            experimentId: 'exp_a',
            variantId: 'treatment-a',
            base: ['user', 'key'],
            rampId: 'ramp_a',
            rampPercentage: 50,
            assignmentReason: 'experiment',
          },
        ],
        entity,
      );

      await client.shutdown();
    });

    it('does not block evaluation and drains exposure reporting on shutdown', async () => {
      let finishReporting: () => void = () => {};
      const reporting = new Promise<void>((resolve) => {
        finishReporting = resolve;
      });
      const reportExposures = vi.fn(() => reporting);
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({ definitions }),
        experimental_reportExposures: reportExposures,
      });

      await expect(
        client.evaluate('flagA', undefined, entity),
      ).resolves.toMatchObject({ value: 'treatment-a' });
      expect(reportExposures).toHaveBeenCalledOnce();

      let shutdownComplete = false;
      const shutdown = Promise.resolve(client.shutdown()).then(() => {
        shutdownComplete = true;
      });
      await Promise.resolve();
      expect(shutdownComplete).toBe(false);

      finishReporting();
      await shutdown;
      expect(shutdownComplete).toBe(true);
    });

    it('registers exposure reporting with a custom waitUntil', async () => {
      let finishReporting: () => void = () => {};
      const reporting = new Promise<void>((resolve) => {
        finishReporting = resolve;
      });
      const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({ definitions }),
        experimental_reportExposures: () => reporting,
        waitUntil,
      });

      await client.evaluate('flagA', undefined, entity);

      expect(waitUntil).toHaveBeenCalledTimes(2);
      expect(waitUntil).toHaveBeenNthCalledWith(1, expect.any(Promise));
      expect(waitUntil).toHaveBeenNthCalledWith(2, expect.any(Promise));

      finishReporting();
      await client.shutdown();
    });

    it('reports cookie overrides without evaluating the flag', async () => {
      const reportExposures = vi.fn();
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({ definitions }),
        experimental_reportExposures: reportExposures,
      });

      await client.experimental_reportOverride!({
        key: 'flagA',
        value: 'treatment-a',
        entities: entity,
      });

      expect(reportExposures).toHaveBeenCalledOnce();
      expect(reportExposures).toHaveBeenCalledWith(
        [
          {
            flagKey: 'flagA',
            experimentId: 'exp_a',
            variantId: 'treatment-a',
            base: ['user', 'key'],
            rampId: 'ramp_a',
            rampPercentage: 50,
            assignmentReason: 'override',
          },
        ],
        entity,
      );
      expect(reportExposures.mock.calls[0]?.[0][0]).not.toHaveProperty(
        'layerId',
      );

      await client.shutdown();
    });

    it('does not initialize override reporting without a reporter', async () => {
      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
      });

      await client.experimental_reportOverride!({
        key: 'flagA',
        value: true,
        entities: entity,
      });

      expect(fetchMock).not.toHaveBeenCalled();
      await client.shutdown();
    });

    it('matches object override values regardless of key order', async () => {
      const reportExposures = vi.fn();
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({
          definitions: {
            flagA: {
              ...definitions.flagA!,
              variants: [
                { enabled: true, theme: { color: 'blue', contrast: 'high' } },
              ],
              variantIds: ['treatment-a'],
            },
          },
        }),
        experimental_reportExposures: reportExposures,
      });

      await client.experimental_reportOverride!({
        key: 'flagA',
        value: {
          theme: { contrast: 'high', color: 'blue' },
          enabled: true,
        },
        entities: entity,
      });

      expect(reportExposures).toHaveBeenCalledWith(
        [expect.objectContaining({ variantId: 'treatment-a' })],
        entity,
      );
      await client.shutdown();
    });

    const layeredDefinitions: BundledDefinitions['definitions'] = {
      flagA: {
        ...definitions.flagA!,
        experiment: {
          ...definitions.flagA!.experiment!,
          layerId: 'layer_a',
        },
      },
    };

    // With salt 4242, `user_123` is in slot 369 of the layer.
    const makeLayers = (
      allocations: Packed.experimental_LayerDefinition['allocations'],
    ): BundledDefinitions['layers'] => ({
      layer_a: { salt: 4242, allocations },
    });

    it.each<{
      caseName: string;
      allocations: Packed.experimental_LayerDefinition['allocations'];
      variantId: string;
      assignmentReason: string;
    }>([
      {
        caseName: 'a single owned slot',
        allocations: { exp_a: [369] },
        variantId: 'treatment-a',
        assignmentReason: 'experiment',
      },
      {
        caseName: 'an owned range',
        allocations: { exp_a: [[300, 400]] },
        variantId: 'treatment-a',
        assignmentReason: 'experiment',
      },
      {
        caseName: 'a slot that is not owned',
        allocations: { exp_a: [] },
        variantId: 'control-a',
        assignmentReason: 'not-in-layer',
      },
      {
        caseName: 'a slot that another experiment owns',
        allocations: { exp_a: [[0, 368]], exp_c: [[369, 999]] },
        variantId: 'control-a',
        assignmentReason: 'not-in-layer',
      },
    ])('reports the layer ID for $caseName', async ({
      allocations,
      variantId,
      assignmentReason,
    }) => {
      const reportExposures = vi.fn();
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({
          definitions: layeredDefinitions,
          layers: makeLayers(allocations),
        }),
        experimental_reportExposures: reportExposures,
      });

      const result = await client.evaluate('flagA', undefined, entity);

      expect(result).toMatchObject({
        value: variantId,
        experiment: { layerId: 'layer_a', assignmentReason },
      });
      expect(reportExposures).toHaveBeenCalledOnce();
      expect(reportExposures).toHaveBeenCalledWith(
        [
          {
            flagKey: 'flagA',
            experimentId: 'exp_a',
            variantId,
            base: ['user', 'key'],
            rampId: 'ramp_a',
            rampPercentage: 50,
            layerId: 'layer_a',
            assignmentReason,
          },
        ],
        entity,
      );

      await client.shutdown();
    });

    it('reports the layer ID for overrides', async () => {
      const reportExposures = vi.fn();
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({
          definitions: layeredDefinitions,
          layers: makeLayers({ exp_a: [] }),
        }),
        experimental_reportExposures: reportExposures,
      });

      await client.experimental_reportOverride!({
        key: 'flagA',
        value: 'treatment-a',
        entities: entity,
      });

      expect(reportExposures).toHaveBeenCalledOnce();
      expect(reportExposures).toHaveBeenCalledWith(
        [
          {
            flagKey: 'flagA',
            experimentId: 'exp_a',
            variantId: 'treatment-a',
            base: ['user', 'key'],
            rampId: 'ramp_a',
            rampPercentage: 50,
            layerId: 'layer_a',
            assignmentReason: 'override',
          },
        ],
        entity,
      );

      await client.shutdown();
    });

    it.each<{
      caseName: string;
      layers: BundledDefinitions['layers'];
      variantId: string;
      assignmentReason: string;
    }>([
      {
        caseName: 'an owned slot',
        layers: makeLayers({ exp_a: [369] }),
        variantId: 'treatment-a',
        assignmentReason: 'experiment',
      },
      {
        caseName: 'a datafile without layers',
        layers: undefined,
        variantId: 'control-a',
        assignmentReason: 'not-in-layer',
      },
    ])('reads the layers of the datafile in bulk evaluations with $caseName', async ({
      layers,
      variantId,
      assignmentReason,
    }) => {
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({ definitions: layeredDefinitions, layers }),
      });

      const results = await client.bulkEvaluate([{ key: 'flagA' }], entity);

      expect(results.flagA).toMatchObject({
        value: variantId,
        experiment: { layerId: 'layer_a', assignmentReason },
      });

      await client.shutdown();
    });

    it('can disable exposure logging for a single evaluation', async () => {
      const reportExposures = vi.fn();
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({ definitions }),
        experimental_reportExposures: reportExposures,
      });

      const result = await client.evaluate('flagA', undefined, entity, {
        experimental_exposureLogging: false,
      });

      expect(result.experiment?.id).toBe('exp_a');
      expect(reportExposures).not.toHaveBeenCalled();
      await client.shutdown();
    });

    it('reports all bulk exposures in one callback', async () => {
      const reportExposures = vi.fn();
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({ definitions }),
        experimental_reportExposures: reportExposures,
      });

      await client.bulkEvaluate([{ key: 'flagA' }, { key: 'flagB' }], entity);

      expect(reportExposures).toHaveBeenCalledOnce();
      expect(reportExposures).toHaveBeenCalledWith(
        [
          {
            flagKey: 'flagA',
            experimentId: 'exp_a',
            variantId: 'treatment-a',
            base: ['user', 'key'],
            rampId: 'ramp_a',
            rampPercentage: 50,
            assignmentReason: 'experiment',
          },
          {
            flagKey: 'flagB',
            experimentId: 'exp_b',
            variantId: 'control-b',
            base: ['session', 'key'],
            assignmentReason: 'experiment',
          },
        ],
        entity,
      );

      reportExposures.mockClear();
      await client.bulkEvaluate(
        [
          { key: 'flagA', options: { experimental_exposureLogging: false } },
          { key: 'flagB' },
        ],
        entity,
      );
      expect(reportExposures).toHaveBeenCalledWith(
        [expect.objectContaining({ flagKey: 'flagB' })],
        entity,
      );

      await client.shutdown();
    });

    it('can disable exposure logging for a bulk evaluation', async () => {
      const reportExposures = vi.fn();
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({ definitions }),
        experimental_reportExposures: reportExposures,
      });

      const results = await client.bulkEvaluate(
        [{ key: 'flagA' }, { key: 'flagB' }],
        entity,
        { experimental_exposureLogging: false },
      );

      expect(results.flagA?.experiment?.id).toBe('exp_a');
      expect(results.flagB?.experiment?.id).toBe('exp_b');
      expect(reportExposures).not.toHaveBeenCalled();
      await client.shutdown();
    });

    it('does not fail evaluation when the exposure reporter fails', async () => {
      const error = new Error('analytics unavailable');
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const client = createClient<typeof entity>(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        buildStep: true,
        datafile: makeBundled({ definitions }),
        experimental_reportExposures: () => Promise.reject(error),
      });

      const result = await client.evaluate('flagA', undefined, entity);

      expect(result.value).toBe('treatment-a');
      expect(errorSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Failed to report experiment exposures',
        error,
      );
      await client.shutdown();
    });
  });

  // ---------------------------------------------------------------------------
  // Usage tracking
  // ---------------------------------------------------------------------------
  describe('usage tracking', () => {
    it('should use a custom waitUntil function for usage tracking', async () => {
      const cleanupCtx = setRequestContext({ host: 'example.com' });
      const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
      const client = createClient(sdkKey, {
        datafile: makeBundled(),
        fetch: fetchMock,
        polling: false,
        stream: false,
        waitUntil,
      });

      await client.evaluate('flagA');

      expect(waitUntil).toHaveBeenCalledOnce();
      expect(waitUntil).toHaveBeenCalledWith(expect.any(Promise));

      await client.shutdown();
      cleanupCtx();
    });

    it('should report FLAG_EVALUATION events separately per config revision', async () => {
      const makeDatafile = (revision: number) =>
        makeBundled({
          configUpdatedAt: revision * 1000,
          revision,
          definitions: {
            flagA: {
              environments: { production: 1 },
              variants: [false, true],
            },
          },
        });

      const stream = createMockStream();
      const cleanupCtx = setRequestContext({ host: 'example.com' });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) {
          return stream.response;
        }
        if (url.includes('/v1/ingest')) {
          return Promise.resolve(new Response());
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      const initPromise = client.initialize();
      stream.push({ type: 'datafile', data: makeDatafile(1) });
      await vi.advanceTimersByTimeAsync(10);
      await initPromise;

      await client.evaluate('flagA', undefined, undefined);
      await client.evaluate('flagA', undefined, undefined);

      stream.push({ type: 'datafile', data: makeDatafile(2) });
      await vi.advanceTimersByTimeAsync(50);

      await client.evaluate('flagA', undefined, undefined);

      stream.close();
      await client.shutdown();

      const ingestCall = fetchMock.mock.calls.find(([input]) =>
        String(input).includes('/v1/ingest'),
      );
      const events = JSON.parse(String(ingestCall?.[1]?.body)) as Array<{
        type: string;
        payload: { revision?: string; evaluationCount: number };
      }>;
      const evaluations = events
        .filter((event) => event.type === 'FLAG_EVALUATION')
        .map((event) => [
          event.payload.revision,
          event.payload.evaluationCount,
        ]);

      expect(evaluations).toHaveLength(2);
      expect(evaluations).toEqual(
        expect.arrayContaining([
          ['1', 2],
          ['2', 1],
        ]),
      );
      cleanupCtx();
    });

    it('should report counted FLAG_EVALUATION events', async () => {
      const cleanupCtx = setRequestContext({ host: 'example.com' });
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/ingest')) {
          return Promise.resolve(new Response(null, { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        clientName: 'checkout',
        datafile: makeBundled({
          definitions: {
            flagA: {
              variantIds: ['var_off', 'var_on'],
              environments: { production: 1 },
              variants: [false, true],
            },
            flagB: {
              environments: { production: { fallthrough: 0 } },
              variants: ['control', 'variant'],
            },
          },
        }),
      });

      await client.evaluate('flagA', undefined, undefined);
      await client.evaluate('missing-flag', false, undefined);
      await client.bulkEvaluate(
        [{ key: 'flagA' }, { key: 'flagB' }],
        undefined,
      );

      await client.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        {
          body: JSON.stringify([
            {
              type: 'FLAGS_CONFIG_READ',
              ts: date.getTime(),
              payload: {
                invocationHost: 'example.com',
                configOrigin: 'in-memory',
                cacheStatus: 'HIT',
                cacheAction: 'NONE',
                cacheIsFirstRead: true,
                cacheIsBlocking: false,
                duration: 0,
                configUpdatedAt: 1,
                mode: 'offline',
                revision: '1',
                environment: 'production',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: date.getTime(),
              payload: {
                flagKey: 'flagA',
                variant: 'var_on',
                reason: 'paused',
                evaluationCount: 2,
                periodStartedAt: minuteBucketTs(date.getTime()),
                clientName: 'checkout',
                revision: '1',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: date.getTime(),
              payload: {
                flagKey: 'missing-flag',
                variant: undefined,
                reason: 'error',
                evaluationCount: 1,
                periodStartedAt: minuteBucketTs(date.getTime()),
                clientName: 'checkout',
                revision: '1',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: date.getTime(),
              payload: {
                flagKey: 'flagB',
                variant: undefined,
                reason: 'fallthrough',
                evaluationCount: 1,
                periodStartedAt: minuteBucketTs(date.getTime()),
                clientName: 'checkout',
                revision: '1',
              },
            },
          ]),
          headers: ingestRequestHeaders,
          method: 'POST',
        },
      );

      cleanupCtx();
    });

    it('should not report FLAG_EVALUATION events when client metrics are disabled', async () => {
      const cleanupCtx = setRequestContext({ host: 'example.com' });
      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/ingest')) {
          return Promise.resolve(new Response(null, { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        stream: false,
        polling: false,
        datafile: makeBundled(),
        disableMetrics: true,
      });

      await client.evaluate('flagA', undefined, undefined);
      await client.bulkEvaluate([{ key: 'flagA' }], undefined);
      await client.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        {
          body: JSON.stringify([
            {
              type: 'FLAGS_CONFIG_READ',
              ts: date.getTime(),
              payload: {
                invocationHost: 'example.com',
                configOrigin: 'in-memory',
                cacheStatus: 'HIT',
                cacheAction: 'NONE',
                cacheIsFirstRead: true,
                cacheIsBlocking: false,
                duration: 0,
                configUpdatedAt: 1,
                mode: 'offline',
                revision: '1',
                environment: 'production',
              },
            },
          ]),
          headers: ingestRequestHeaders,
          method: 'POST',
        },
      );

      cleanupCtx();
    });

    it('should report FLAGS_CONFIG_READ when using provided datafile in build step', async () => {
      const passedDatafile = makeBundled({
        configUpdatedAt: 2,
        revision: 2,
        definitions: {
          flagA: {
            environments: { production: 1 },
            variants: [false, true],
          },
        },
      });

      const bundledDatafile = makeBundled({
        configUpdatedAt: 1,
        revision: 1,
        definitions: {
          flagA: {
            environments: { production: 0 },
            variants: [false, true],
          },
        },
      });

      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: bundledDatafile,
      });

      const client = createClient(sdkKey, {
        buildStep: true,
        fetch: fetchMock,
        datafile: passedDatafile,
      });

      await expect(
        client.evaluate('flagA', undefined, undefined),
      ).resolves.toEqual({
        metrics: {
          cacheStatus: 'HIT',
          connectionState: 'disconnected',
          mode: 'build',
          evaluationMs: 0,
          readMs: 0,
          source: 'in-memory',
        },
        outcomeType: 'value',
        reason: 'paused',
        value: true,
        variantId: null,
      });

      expect(fetchMock).not.toHaveBeenCalled();

      await client.shutdown();

      // Config reads skip without request context, but evaluations are still reported.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expectEvaluationOnlyIngest(1, [], '2');
    });

    it('should not track FLAGS_CONFIG_READ during build step (no request context)', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled({ configUpdatedAt: 1 }),
      });

      const client = createClient(sdkKey, {
        buildStep: true,
        fetch: fetchMock,
      });

      // Multiple evaluates during build
      await Promise.all([
        client.evaluate('flagA', undefined, undefined),
        client.evaluate('flagA', undefined, undefined),
      ]);
      await client.evaluate('flagA', undefined, undefined);

      await client.shutdown();
      // Config reads skip without request context, but evaluations are still reported.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expectEvaluationOnlyIngest(3);
    });

    it('should report FLAGS_CONFIG_READ with FOLLOWING cacheAction when streaming', async () => {
      const stream = createMockStream();
      const cleanupCtx = setRequestContext({ host: 'example.com' });

      fetchMock.mockImplementation((input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/v1/stream')) return stream.response;
        if (url.includes('/v1/ingest')) {
          return Promise.resolve(new Response(null, { status: 200 }));
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      });

      const client = createClient(sdkKey, {
        fetch: fetchMock,
        polling: false,
      });

      const initPromise = client.initialize();

      stream.push({
        type: 'datafile',
        data: makeBundled({ configUpdatedAt: 5 }),
      });
      await vi.advanceTimersByTimeAsync(0);
      await initPromise;

      // Evaluate while streaming
      await client.evaluate('flagA', undefined, undefined);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/stream',
        {
          headers: streamRequestHeaders,
          signal: expect.any(AbortSignal),
        },
      );
      await client.shutdown();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenLastCalledWith(
        'https://flags.vercel.com/v1/ingest',
        {
          body: JSON.stringify([
            {
              type: 'FLAGS_CONFIG_READ',
              ts: date.getTime(),
              payload: {
                invocationHost: 'example.com',
                configOrigin: 'in-memory',
                cacheStatus: 'HIT',
                cacheAction: 'FOLLOWING',
                cacheIsFirstRead: true,
                cacheIsBlocking: false,
                duration: 0,
                configUpdatedAt: 5,
                mode: 'stream',
                revision: '1',
                environment: 'production',
              },
            },
            {
              type: 'FLAG_EVALUATION',
              ts: date.getTime(),
              payload: {
                flagKey: 'flagA',
                variant: undefined,
                reason: 'paused',
                evaluationCount: 1,
                periodStartedAt: minuteBucketTs(date.getTime()),
                revision: '1',
              },
            },
          ]),
          headers: ingestRequestHeaders,
          method: 'POST',
        },
      );

      stream.close();
      cleanupCtx();
    });

    it('should not report FLAGS_CONFIG_READ during build step (no request context)', async () => {
      vi.mocked(readBundledDefinitions).mockResolvedValue({
        state: 'ok',
        definitions: makeBundled({ configUpdatedAt: 2, revision: 2 }),
      });

      const client = createClient(sdkKey, {
        buildStep: true,
        fetch: fetchMock,
      });

      await expect(
        client.evaluate('flagA', undefined, undefined),
      ).resolves.toEqual({
        metrics: {
          cacheStatus: 'HIT',
          connectionState: 'disconnected',
          mode: 'build',
          evaluationMs: 0,
          readMs: 0,
          source: 'embedded',
        },
        outcomeType: 'value',
        reason: 'paused',
        value: true,
        variantId: null,
      });

      expect(fetchMock).not.toHaveBeenCalled();

      await client.shutdown();

      // Config reads skip without request context, but evaluations are still reported.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expectEvaluationOnlyIngest(1, [], '2');
    });
  });
});
