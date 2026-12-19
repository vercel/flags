import { waitUntil } from '@vercel/functions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Auth } from '../controller/auth';
import { setRequestContext } from '../test-utils';
import { ResolutionReason } from '../types';
import {
  EVALUATING_OIDC_TOKEN_HEADER,
  FLUSH_REASON_HEADER,
  type IngestOptions,
} from './ingest';
import { UsageTracker } from './usage-tracker';

type SerializedConfigReadEvent = {
  type: 'FLAGS_CONFIG_READ';
  ts: number;
  payload: {
    deploymentId?: string;
    region?: string;
    invocationHost?: string;
    vercelRequestId?: string;
    cacheStatus?: string;
    cacheAction?: string;
    cacheIsBlocking?: boolean;
    cacheIsFirstRead?: boolean;
    duration?: number;
    configUpdatedAt?: number;
    configOrigin?: string;
    mode?: string;
    revision?: string;
    environment?: string;
  };
};

type SerializedEvaluationEvent = {
  type: 'FLAG_EVALUATION';
  ts: number;
  payload: {
    flagKey: string;
    variant: string;
    reason: ResolutionReason;
    clientName?: string;
    revision?: string;
    evaluationCount: number;
    periodStartedAt: number;
  };
};

const getVercelOidcTokenMock = vi.hoisted(() => vi.fn());

vi.mock('@vercel/oidc', () => ({
  getVercelOidcToken: getVercelOidcTokenMock,
}));

// Mock @vercel/functions
vi.mock('@vercel/functions', () => ({
  waitUntil: vi.fn(),
}));

const waitUntilMock = vi.mocked(waitUntil);

const fetchMock = vi.fn<typeof fetch>();

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function jsonResponse(
  body: unknown,
  init?: { status?: number; headers?: Record<string, string> },
): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status: init?.status ?? 200,
      headers: {
        'Content-Type': 'application/json',
        ...init?.headers,
      },
    }),
  );
}

let cleanupContext: (() => void) | undefined;

beforeEach(() => {
  // Set up request context so trackRead doesn't skip (it's skipped when ctx is unavailable)
  cleanupContext = setRequestContext({ host: 'example.com' });
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  waitUntilMock.mockReset();
});

afterEach(() => {
  cleanupContext?.();
  cleanupContext = undefined;
  fetchMock.mockReset();
  getVercelOidcTokenMock.mockReset();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function createAuth(sdkKey = 'test-key'): Auth {
  return {
    sdkKey,
    resolveToken: () => Promise.resolve(sdkKey),
    getStaticBundledDefinitionsLookup: () => undefined,
    resolveBundledDefinitionsLookup: () =>
      Promise.resolve({ type: 'sdk-key', sdkKey }),
  };
}

function createTracker(sdkKey = 'test-key', options?: Partial<IngestOptions>) {
  return new UsageTracker({
    auth: createAuth(sdkKey),
    host: 'https://example.com',
    fetch: fetchMock,
    waitUntil,
    ...options,
  });
}

function getBody(callIndex = 0): unknown {
  const [, init] = fetchMock.mock.calls[callIndex]!;
  return JSON.parse(init!.body as string);
}

function getHeaders(callIndex = 0): Record<string, string> {
  const [, init] = fetchMock.mock.calls[callIndex]!;
  return init!.headers as Record<string, string>;
}

describe('UsageTracker', () => {
  describe('constructor', () => {
    it('should create an instance with sdkKey and host', () => {
      const tracker = createTracker();
      expect(tracker).toBeInstanceOf(UsageTracker);
    });
  });

  describe('trackRead', () => {
    it('should skip when request context is unavailable', async () => {
      // Remove the request context set up in beforeEach
      cleanupContext?.();
      cleanupContext = undefined;

      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();
      tracker.trackRead();
      await tracker.shutdown();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should batch events and send them after flush', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const events = getBody() as SerializedConfigReadEvent[];
      expect(events).toHaveLength(1);
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.type).toBe('FLAGS_CONFIG_READ');
      expect(event.ts).toBeTypeOf('number');
    });

    it('should timestamp config read events when they are tracked', async () => {
      vi.useFakeTimers();
      const trackedAt = new Date('2026-01-01T00:00:00.000Z');
      vi.setSystemTime(trackedAt);
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead();
      vi.setSystemTime(new Date(trackedAt.getTime() + 10_000));
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      expect(events[0]?.ts).toBe(trackedAt.getTime());
    });

    it('should include deployment ID and region from environment', async () => {
      vi.stubEnv('VERCEL_DEPLOYMENT_ID', 'dpl_123');
      vi.stubEnv('VERCEL_REGION', 'iad1');

      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.deploymentId).toBe('dpl_123');
      expect(event.payload.region).toBe('iad1');
    });

    it('should batch multiple events', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      // Track multiple reads with different request contexts so they won't be deduplicated
      for (let i = 0; i < 3; i++) {
        cleanupContext?.();
        cleanupContext = setRequestContext({
          host: 'example.com',
          'x-vercel-id': `req-${i}`,
        });
        tracker.trackRead();
      }
      await tracker.shutdown();

      const events = getBody() as Array<{ type: string }>;
      expect(events).toHaveLength(3);
    });

    it('should send correct authorization header', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = new UsageTracker({
        auth: createAuth('my-secret-key'),
        host: 'https://example.com',
        fetch: fetchMock,
        waitUntil,
      });

      tracker.trackRead();
      await tracker.shutdown();

      expect(getHeaders().Authorization).toBe('Bearer my-secret-key');
    });

    it('should send evaluating OIDC header when SDK key auth is used', async () => {
      getVercelOidcTokenMock.mockResolvedValue('oidc-token');
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker('my-secret-key');

      tracker.trackRead();
      await tracker.shutdown();

      expect(getHeaders().Authorization).toBe('Bearer my-secret-key');
      expect(getHeaders()[EVALUATING_OIDC_TOKEN_HEADER]).toBe('oidc-token');
    });

    it('should omit evaluating OIDC header when OIDC is unavailable', async () => {
      getVercelOidcTokenMock.mockRejectedValue(new Error('No OIDC'));
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker('my-secret-key');

      tracker.trackRead();
      await tracker.shutdown();

      expect(getHeaders().Authorization).toBe('Bearer my-secret-key');
      expect(getHeaders()[EVALUATING_OIDC_TOKEN_HEADER]).toBeUndefined();
    });

    it('should not send evaluating OIDC header when OIDC is primary auth', async () => {
      getVercelOidcTokenMock.mockResolvedValue('evaluating-oidc-token');
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = new UsageTracker({
        auth: {
          resolveToken: () => Promise.resolve('primary-oidc-token'),
          getStaticBundledDefinitionsLookup: () => undefined,
          resolveBundledDefinitionsLookup: () =>
            Promise.resolve({
              type: 'project-id',
              projectId: 'prj_123',
              environment: 'production',
            }),
        },
        host: 'https://example.com',
        fetch: fetchMock,
        waitUntil,
      });

      tracker.trackRead();
      await tracker.shutdown();

      expect(getHeaders().Authorization).toBe('Bearer primary-oidc-token');
      expect(getHeaders()[EVALUATING_OIDC_TOKEN_HEADER]).toBeUndefined();
    });

    it('should send correct content-type header', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      expect(getHeaders()['Content-Type']).toBe('application/json');
    });

    it('should send user-agent header', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      expect(getHeaders()['User-Agent']).toMatch(/^VercelFlagsCore\//);
    });

    it('should send shutdown as the flush reason header for shutdown flushes', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      expect(getHeaders()[FLUSH_REASON_HEADER]).toBe('shutdown');
    });

    it('should not send empty batches', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      // Shut down without tracking anything
      await tracker.shutdown();

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should handle fetch errors gracefully', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      // Should not throw, errors are logged via console.error
      expect(consoleSpy).toHaveBeenCalled();
    });

    it('should handle non-ok responses gracefully', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      fetchMock.mockResolvedValue(new Response(null, { status: 500 }));

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      // Should not throw, errors are logged via console.error
      expect(consoleSpy).toHaveBeenCalled();
    });

    it('should send x-vercel-debug-ingest header in debug mode', async () => {
      vi.stubEnv('DEBUG', '@vercel/flags-core');
      vi.resetModules();
      const { UsageTracker: FreshUsageTracker } = await import(
        './usage-tracker'
      );
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      fetchMock.mockImplementation(() =>
        jsonResponse(
          { ok: true },
          { headers: { 'x-vercel-id': 'iad1::abcdef-1234' } },
        ),
      );

      const tracker = new FreshUsageTracker({
        auth: createAuth('test-key'),
        host: 'https://example.com',
        fetch: fetchMock,
        waitUntil,
      });

      tracker.trackRead();
      await tracker.shutdown();

      expect(getHeaders()['x-vercel-debug-ingest']).toBe('1');
      expect(consoleSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Ingest response 200 for 1 events on iad1::abcdef-1234',
      );

      consoleSpy.mockRestore();
    });

    it('should not send x-vercel-debug-ingest header when not in debug mode', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      expect(getHeaders()['x-vercel-debug-ingest']).toBeUndefined();
    });

    it('should log ingest response in debug mode', async () => {
      vi.stubEnv('DEBUG', '@vercel/flags-core');
      vi.resetModules();
      const { UsageTracker: FreshUsageTracker } = await import(
        './usage-tracker'
      );
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = new FreshUsageTracker({
        auth: createAuth('test-key'),
        host: 'https://example.com',
        fetch: fetchMock,
        waitUntil,
      });

      tracker.trackRead();
      await tracker.shutdown();

      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          '@vercel/flags-core: Ingest response 200 for 1 events',
        ),
      );
    });
  });

  describe('trackEvaluation', () => {
    it('should include the config revision as a string when provided', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
        revision: 7,
      });
      await tracker.shutdown();

      const events = getBody() as SerializedEvaluationEvent[];
      expect(events).toHaveLength(1);
      expect(events[0]?.payload.revision).toBe('7');
    });

    it('should include revision 0', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
        revision: 0,
      });
      await tracker.shutdown();

      const events = getBody() as SerializedEvaluationEvent[];
      expect(events[0]?.payload.revision).toBe('0');
    });

    it('should omit revision when it is undefined', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
      });
      await tracker.shutdown();

      const events = getBody() as SerializedEvaluationEvent[];
      expect(events).toHaveLength(1);
      expect(events[0]?.payload).not.toHaveProperty('revision');
    });

    it('should not merge evaluations of different revisions', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      const base = {
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
      };
      tracker.trackEvaluation({ ...base, revision: 1 });
      tracker.trackEvaluation({ ...base, revision: 1 });
      tracker.trackEvaluation({ ...base, revision: 2 });
      tracker.trackEvaluation(base);
      await tracker.shutdown();

      const events = getBody() as SerializedEvaluationEvent[];
      expect(events).toHaveLength(3);
      expect(
        events.map((event) => [
          event.payload.revision,
          event.payload.evaluationCount,
        ]),
      ).toEqual(
        expect.arrayContaining([
          ['1', 2],
          ['2', 1],
          [undefined, 1],
        ]),
      );
    });

    it('should aggregate matching evaluations into counted buckets', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
        clientName: 'checkout',
      });
      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
        clientName: 'checkout',
      });
      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_disabled',
        reason: ResolutionReason.FALLTHROUGH,
        clientName: 'checkout',
      });

      await tracker.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const events = getBody() as SerializedEvaluationEvent[];
      expect(events).toHaveLength(2);
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'FLAG_EVALUATION',
          payload: expect.objectContaining({
            flagKey: 'flag-a',
            variant: 'var_enabled',
            reason: ResolutionReason.FALLTHROUGH,
            clientName: 'checkout',
            evaluationCount: 2,
            periodStartedAt: expect.any(Number),
          }),
        }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          payload: expect.objectContaining({
            flagKey: 'flag-a',
            variant: 'var_disabled',
            reason: ResolutionReason.FALLTHROUGH,
            clientName: 'checkout',
            evaluationCount: 1,
            periodStartedAt: expect.any(Number),
          }),
        }),
      );
    });

    it('should preserve evaluation timestamps and bucket periodStartedAt to the current minute', async () => {
      vi.useFakeTimers();
      const trackedAt = new Date('2026-01-01T00:00:15.123Z');
      const bucketTs = new Date('2026-01-01T00:00:00.000Z').getTime();
      vi.setSystemTime(trackedAt);
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
      });
      vi.setSystemTime(new Date(trackedAt.getTime() + 10_000));
      await tracker.shutdown();

      const events = getBody() as SerializedEvaluationEvent[];
      expect(events[0]?.ts).toBe(trackedAt.getTime());
      expect(events[0]?.payload.periodStartedAt).toBe(bucketTs);
    });

    it('should keep exact minute boundaries in the same bucket', async () => {
      vi.useFakeTimers();
      const trackedAt = new Date('2026-01-01T00:01:00.000Z');
      vi.setSystemTime(trackedAt);
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
      });

      await tracker.shutdown();

      const events = getBody() as SerializedEvaluationEvent[];
      expect(events[0]?.ts).toBe(trackedAt.getTime());
      expect(events[0]?.payload.periodStartedAt).toBe(trackedAt.getTime());
    });

    it('should aggregate matching evaluations in the same minute bucket', async () => {
      vi.useFakeTimers();
      const bucketTs = new Date('2026-01-01T00:00:00.000Z').getTime();
      vi.setSystemTime(new Date('2026-01-01T00:00:15.000Z'));
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
      });
      vi.setSystemTime(new Date('2026-01-01T00:00:59.999Z'));
      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
      });
      vi.setSystemTime(new Date('2026-01-01T00:01:10.000Z'));
      await tracker.shutdown();

      const events = getBody() as SerializedEvaluationEvent[];
      expect(events).toHaveLength(1);
      expect(events[0]?.ts).toBe(
        new Date('2026-01-01T00:00:15.000Z').getTime(),
      );
      expect(events[0]?.payload.periodStartedAt).toBe(bucketTs);
      expect(events[0]?.payload.evaluationCount).toBe(2);
    });

    it('should keep matching evaluations in different minute buckets separate', async () => {
      vi.useFakeTimers();
      const firstBucketTs = new Date('2026-01-01T00:00:00.000Z').getTime();
      const secondBucketTs = new Date('2026-01-01T00:01:00.000Z').getTime();
      vi.setSystemTime(new Date('2026-01-01T00:00:59.999Z'));
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
      });
      vi.setSystemTime(new Date('2026-01-01T00:01:00.001Z'));
      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_enabled',
        reason: ResolutionReason.FALLTHROUGH,
      });
      await tracker.shutdown();

      const events = getBody() as SerializedEvaluationEvent[];
      expect(events).toHaveLength(2);
      expect(events).toContainEqual({
        type: 'FLAG_EVALUATION',
        ts: new Date('2026-01-01T00:00:59.999Z').getTime(),
        payload: {
          flagKey: 'flag-a',
          variant: 'var_enabled',
          reason: ResolutionReason.FALLTHROUGH,
          evaluationCount: 1,
          periodStartedAt: firstBucketTs,
        },
      });
      expect(events).toContainEqual({
        type: 'FLAG_EVALUATION',
        ts: new Date('2026-01-01T00:01:00.001Z').getTime(),
        payload: {
          flagKey: 'flag-a',
          variant: 'var_enabled',
          reason: ResolutionReason.FALLTHROUGH,
          evaluationCount: 1,
          periodStartedAt: secondBucketTs,
        },
      });
    });

    it('should send read and evaluation events in the same flush payload', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead({ configOrigin: 'in-memory' });
      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_0',
        reason: ResolutionReason.FALLTHROUGH,
      });
      await tracker.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getBody()).toEqual([
        expect.objectContaining({ type: 'FLAGS_CONFIG_READ' }),
        {
          type: 'FLAG_EVALUATION',
          ts: expect.any(Number),
          payload: {
            flagKey: 'flag-a',
            variant: 'var_0',
            reason: ResolutionReason.FALLTHROUGH,
            evaluationCount: 1,
            periodStartedAt: expect.any(Number),
          },
        },
      ]);
    });

    it('should reset the idle flush timer when evaluations keep arriving', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:10.000Z'));
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_0',
        reason: ResolutionReason.FALLTHROUGH,
      });

      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchMock).not.toHaveBeenCalled();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_0',
        reason: ResolutionReason.FALLTHROUGH,
      });

      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchMock).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);

      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });
      const events = getBody() as SerializedEvaluationEvent[];
      expect(events[0]?.payload.evaluationCount).toBe(2);
      expect(getHeaders()[FLUSH_REASON_HEADER]).toBe('idle_timeout');
    });

    it('should aggregate repeated evaluations of the same bucket into a single event', async () => {
      vi.useFakeTimers();
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      // Track the same bucket repeatedly.
      for (let i = 0; i < 60; i++) {
        tracker.trackEvaluation({
          flagKey: 'flag-a',
          variant: 'var_0',
          reason: ResolutionReason.FALLTHROUGH,
        });
      }

      // No flush fires before the idle window elapses.
      await vi.advanceTimersByTimeAsync(4999);
      expect(fetchMock).not.toHaveBeenCalled();

      // The aggregated event still carries the full repeated count.
      await tracker.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const events = getBody() as SerializedEvaluationEvent[];
      expect(events).toHaveLength(1);
      expect(events[0]?.payload.evaluationCount).toBe(60);
      expect(getHeaders()[FLUSH_REASON_HEADER]).toBe('shutdown');
    });

    it('should track when request context is unavailable', async () => {
      cleanupContext?.();
      cleanupContext = undefined;
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_0',
        reason: ResolutionReason.FALLTHROUGH,
      });
      await tracker.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getBody()).toEqual([
        {
          type: 'FLAG_EVALUATION',
          ts: expect.any(Number),
          payload: {
            flagKey: 'flag-a',
            variant: 'var_0',
            reason: ResolutionReason.FALLTHROUGH,
            evaluationCount: 1,
            periodStartedAt: expect.any(Number),
          },
        },
      ]);
    });
  });

  describe('shutdown', () => {
    it('should trigger immediate flush of pending events', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead();

      // Shut down immediately instead of waiting for timeout
      await tracker.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('should keep the waitUntil promise pending until the scheduled ingest completes', async () => {
      vi.useFakeTimers();
      const fetchDeferred = deferred<Response>();
      fetchMock.mockImplementation(() => fetchDeferred.promise);

      const tracker = createTracker();
      tracker.trackRead();

      // Trigger the scheduled flush via the idle window.
      await vi.advanceTimersByTimeAsync(5000);

      expect(waitUntilMock).toHaveBeenCalledTimes(1);
      const pending = waitUntilMock.mock.calls[0]![0] as Promise<void>;
      let settled = false;
      void pending.then(() => {
        settled = true;
      });

      // Ingest has started but not resolved; the waitUntil promise must wait.
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getHeaders()[FLUSH_REASON_HEADER]).toBe('idle_timeout');
      expect(settled).toBe(false);

      fetchDeferred.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await pending;
      expect(settled).toBe(true);
    });

    it('should drain a pending scheduled batch without double-sending', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      // Both events sit in a pending scheduled batch (idle timer running).
      tracker.trackRead();
      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_0',
        reason: ResolutionReason.FALLTHROUGH,
      });

      await tracker.shutdown();

      // Exactly one ingest batch carrying both events; the trailing
      // safety-net flush is a no-op (maps already cleared).
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getBody()).toHaveLength(2);
      expect(getHeaders()[FLUSH_REASON_HEADER]).toBe('shutdown');
    });

    it('should send max_timeout as the flush reason header for max-window flushes', async () => {
      vi.useFakeTimers();
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackEvaluation({
        flagKey: 'flag-a',
        variant: 'var_0',
        reason: ResolutionReason.FALLTHROUGH,
      });

      for (let elapsed = 0; elapsed < 56000; elapsed += 4000) {
        await vi.advanceTimersByTimeAsync(4000);
        expect(fetchMock).not.toHaveBeenCalled();
        tracker.trackEvaluation({
          flagKey: 'flag-a',
          variant: 'var_0',
          reason: ResolutionReason.FALLTHROUGH,
        });
      }

      await vi.advanceTimersByTimeAsync(4000);

      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });
      expect(getHeaders()[FLUSH_REASON_HEADER]).toBe('max_timeout');
    });

    it('should be safe to call shutdown multiple times', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();
      await tracker.shutdown();
      await tracker.shutdown();

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('request context deduplication', () => {
    it('should deduplicate events with the same request context', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const cleanupContext = setRequestContext({
        'x-vercel-id': 'test-request-id',
        host: 'example.com',
      });

      const tracker = createTracker();

      // Track multiple times with same context
      tracker.trackRead();
      tracker.trackRead();
      tracker.trackRead();
      await tracker.shutdown();

      // Only one event should be recorded due to deduplication
      const events = getBody() as Array<{ type: string }>;
      expect(events).toHaveLength(1);

      cleanupContext();
    });

    it('should include headers from request context', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const cleanupContext = setRequestContext({
        'x-vercel-id': 'req_123',
        host: 'myapp.vercel.app',
      });

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.vercelRequestId).toBe('req_123');
      expect(event.payload.invocationHost).toBe('myapp.vercel.app');

      cleanupContext();
    });
  });

  describe('cross-instance deduplication', () => {
    it('should not deduplicate across separate UsageTracker instances', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const cleanupContext = setRequestContext({
        'x-vercel-id': 'shared-request-id',
        host: 'example.com',
      });

      const tracker1 = new UsageTracker({
        auth: createAuth('key-1'),
        host: 'https://example.com',
        fetch: fetchMock,
        waitUntil,
      });

      const tracker2 = new UsageTracker({
        auth: createAuth('key-2'),
        host: 'https://example.com',
        fetch: fetchMock,
        waitUntil,
      });

      // Both trackers track with the same request context
      tracker1.trackRead();
      tracker2.trackRead();
      await tracker1.shutdown();
      await tracker2.shutdown();

      // Each tracker should have sent its own event
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(getBody(0)).toHaveLength(1);
      expect(getBody(1)).toHaveLength(1);

      cleanupContext();
    });
  });

  describe('retry behavior', () => {
    it('should retry on non-ok response and succeed', async () => {
      let requestCount = 0;
      fetchMock.mockImplementation(async () => {
        requestCount++;
        if (requestCount < 3) {
          return new Response('Internal Server Error', { status: 500 });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      // 2 failed + 1 success = 3 total
      expect(requestCount).toBe(3);
    });

    it('should retry on fetch error and succeed', async () => {
      let requestCount = 0;
      fetchMock.mockImplementation(async () => {
        requestCount++;
        if (requestCount < 3) {
          throw new TypeError('Failed to fetch');
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      const tracker = createTracker();

      tracker.trackRead();
      await tracker.shutdown();

      // 2 failed + 1 success = 3 total
      expect(requestCount).toBe(3);
    });

    it('should log a structured warning when all retries are exhausted', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      fetchMock.mockResolvedValue(new Response('err', { status: 500 }));

      const tracker = createTracker();
      tracker.trackRead();
      await tracker.shutdown();

      // All 3 attempts fail; SDK logs an extra "Dropped" line
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const droppedLogs = consoleSpy.mock.calls.filter(
        ([msg]) =>
          typeof msg === 'string' && msg.includes('Dropped 1 events after 3'),
      );
      expect(droppedLogs).toHaveLength(1);

      consoleSpy.mockRestore();
    });

    it('should not log the exhaustion warning when a retry eventually succeeds', async () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      let requestCount = 0;
      fetchMock.mockImplementation(async () => {
        requestCount++;
        if (requestCount < 3) {
          return new Response('err', { status: 500 });
        }
        return jsonResponse({ ok: true });
      });

      const tracker = createTracker();
      tracker.trackRead();
      await tracker.shutdown();

      const droppedLogs = consoleSpy.mock.calls.filter(
        ([msg]) => typeof msg === 'string' && msg.includes('Dropped'),
      );
      expect(droppedLogs).toHaveLength(0);

      consoleSpy.mockRestore();
    });
  });

  describe('batch size limit', () => {
    it('should not trigger a flush based on batch size', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      for (let i = 0; i < 2500; i++) {
        tracker.trackEvaluation({
          flagKey: `flag-${i}`,
          variant: 'var_0',
          reason: ResolutionReason.FALLTHROUGH,
        });
      }

      // Flushing is purely time-based; no count threshold fires.
      expect(fetchMock).not.toHaveBeenCalled();

      await tracker.shutdown();
      expect(fetchMock).toHaveBeenCalled();
    });

    it('should split a flush of more than 2000 events into multiple POSTs', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      for (let i = 0; i < 2500; i++) {
        tracker.trackEvaluation({
          flagKey: `flag-${i}`,
          variant: 'var_0',
          reason: ResolutionReason.FALLTHROUGH,
        });
      }

      await tracker.shutdown();

      // Each POST stays at or below the 2000-event chunk size, and both
      // chunks belong to the same flush (same flush reason header).
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(getBody(0)).toHaveLength(2000);
      expect(getBody(1)).toHaveLength(500);
      expect(getHeaders(0)[FLUSH_REASON_HEADER]).toBe('shutdown');
      expect(getHeaders(1)[FLUSH_REASON_HEADER]).toBe('shutdown');
    });
  });

  describe('error handling in trackRead', () => {
    it('should catch and log errors without throwing', async () => {
      // Set up a broken request context that throws
      const SYMBOL_FOR_REQ_CONTEXT = Symbol.for('@vercel/request-context');
      (globalThis as any)[SYMBOL_FOR_REQ_CONTEXT] = {
        get: () => {
          throw new Error('Context error');
        },
      };

      const tracker = createTracker();

      // Should not throw
      expect(() => tracker.trackRead()).not.toThrow();

      // Clean up
      delete (globalThis as any)[SYMBOL_FOR_REQ_CONTEXT];
    });
  });

  describe('trackRead options', () => {
    it('should include configOrigin in the event payload', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead({ configOrigin: 'in-memory' });
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.configOrigin).toBe('in-memory');
    });

    it('should include cacheStatus in the event payload', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead({ configOrigin: 'in-memory', cacheStatus: 'HIT' });
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.cacheStatus).toBe('HIT');
    });

    it('should include cacheIsFirstRead in the event payload', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead({ configOrigin: 'in-memory', cacheIsFirstRead: true });
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.cacheIsFirstRead).toBe(true);
    });

    it('should include cacheIsBlocking in the event payload', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead({ configOrigin: 'in-memory', cacheIsBlocking: true });
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.cacheIsBlocking).toBe(true);
    });

    it('should include duration in the event payload', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      tracker.trackRead({ configOrigin: 'in-memory', duration: 150 });
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.duration).toBe(150);
    });

    it('should include configUpdatedAt in the event payload', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      const timestamp = Date.now();
      tracker.trackRead({
        configOrigin: 'in-memory',
        configUpdatedAt: timestamp,
      });
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.configUpdatedAt).toBe(timestamp);
    });

    it('should include all options in the event payload', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      const timestamp = Date.now();
      tracker.trackRead({
        configOrigin: 'in-memory',
        cacheStatus: 'MISS',
        cacheIsFirstRead: true,
        cacheIsBlocking: true,
        duration: 200,
        configUpdatedAt: timestamp,
      });
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.configOrigin).toBe('in-memory');
      expect(event.payload.cacheStatus).toBe('MISS');
      expect(event.payload.cacheIsFirstRead).toBe(true);
      expect(event.payload.cacheIsBlocking).toBe(true);
      expect(event.payload.duration).toBe(200);
      expect(event.payload.configUpdatedAt).toBe(timestamp);
    });

    it('should omit undefined options from the event payload', async () => {
      fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

      const tracker = createTracker();

      // Only pass configOrigin, omit others
      tracker.trackRead({ configOrigin: 'embedded' });
      await tracker.shutdown();

      const events = getBody() as SerializedConfigReadEvent[];
      const event = events[0] as SerializedConfigReadEvent;
      expect(event.payload.configOrigin).toBe('embedded');
      expect(event.payload.cacheStatus).toBeUndefined();
      expect(event.payload.cacheIsFirstRead).toBeUndefined();
      expect(event.payload.cacheIsBlocking).toBeUndefined();
      expect(event.payload.duration).toBeUndefined();
      expect(event.payload.configUpdatedAt).toBeUndefined();
    });
  });
});

describe('runtime ingest transport', () => {
  const FLAGS_CONTEXT_SYMBOL = Symbol.for('@vercel/flags-context');

  type RuntimeIngestPayload = {
    headers: Record<string, string>;
    body: { type: string; ts: number; payload: object }[];
  };

  let ingestMock: ReturnType<
    typeof vi.fn<(p: RuntimeIngestPayload) => boolean>
  >;

  beforeEach(() => {
    ingestMock = vi.fn<(p: RuntimeIngestPayload) => boolean>();
    Object.defineProperty(globalThis, FLAGS_CONTEXT_SYMBOL, {
      value: { ingest: ingestMock },
      configurable: true,
    });
  });

  afterEach(() => {
    delete (globalThis as Record<symbol, unknown>)[FLAGS_CONTEXT_SYMBOL];
  });

  it('delivers events through the runtime without fetch', async () => {
    ingestMock.mockReturnValue(true);

    const tracker = createTracker();
    tracker.trackEvaluation({
      flagKey: 'my-flag',
      variant: 'on',
      reason: ResolutionReason.RULE_MATCH,
    });

    await vi.waitFor(() => expect(ingestMock).toHaveBeenCalledTimes(1));

    const { headers, body } = ingestMock.mock.calls[0]![0];
    expect(headers.Authorization).toBe('Bearer test-key');
    expect(headers[FLUSH_REASON_HEADER]).toBe('immediate');
    expect(headers[EVALUATING_OIDC_TOKEN_HEADER]).toBeUndefined();
    expect(body).toHaveLength(1);
    expect(body[0]!.type).toBe('FLAG_EVALUATION');

    // The flush is registered with waitUntil, but it is already settled when
    // the runtime accepted every event, so it never extends the invocation.
    expect(waitUntilMock).toHaveBeenCalledTimes(1);
    await waitUntilMock.mock.calls[0]![0];

    expect(fetchMock).not.toHaveBeenCalled();
    expect(getVercelOidcTokenMock).not.toHaveBeenCalled();
  });

  it('omits the authorization header without an SDK key', async () => {
    ingestMock.mockReturnValue(true);

    const resolveToken = vi.fn();
    const tracker = new UsageTracker({
      waitUntil,
      auth: {
        sdkKey: undefined,
        resolveToken,
        getStaticBundledDefinitionsLookup: () => undefined,
        resolveBundledDefinitionsLookup: () =>
          Promise.resolve({
            type: 'project-id' as const,
            projectId: 'prj_1',
            environment: 'production',
          }),
      },
      host: 'https://example.com',
      fetch: fetchMock,
    });
    tracker.trackEvaluation({
      flagKey: 'my-flag',
      variant: 'on',
      reason: ResolutionReason.RULE_MATCH,
    });

    await vi.waitFor(() => expect(ingestMock).toHaveBeenCalledTimes(1));

    const { headers } = ingestMock.mock.calls[0]![0];
    expect(headers.Authorization).toBeUndefined();
    expect(headers[EVALUATING_OIDC_TOKEN_HEADER]).toBeUndefined();
    expect(resolveToken).not.toHaveBeenCalled();
    expect(getVercelOidcTokenMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('delivers each event separately', async () => {
    ingestMock.mockReturnValue(true);

    const tracker = createTracker();
    tracker.trackRead();
    tracker.trackEvaluation({
      flagKey: 'my-flag',
      variant: 'on',
      reason: ResolutionReason.RULE_MATCH,
    });

    await vi.waitFor(() => expect(ingestMock).toHaveBeenCalledTimes(2));
    const types = ingestMock.mock.calls.flatMap((call) =>
      call[0].body.map((event) => event.type),
    );
    expect(types).toEqual(
      expect.arrayContaining(['FLAGS_CONFIG_READ', 'FLAG_EVALUATION']),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Guards against flushing once per evaluation, which repeats the flush
  // work for every flag a bulk evaluation tracks.
  it('flushes evaluations tracked synchronously together, as bulkEvaluate does', async () => {
    ingestMock.mockReturnValue(true);

    const tracker = createTracker();
    for (const flagKey of ['flag-a', 'flag-b', 'flag-a']) {
      tracker.trackEvaluation({
        flagKey,
        variant: 'on',
        reason: ResolutionReason.RULE_MATCH,
      });
    }

    expect(ingestMock).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(ingestMock).toHaveBeenCalledTimes(2));

    const payloads = ingestMock.mock.calls.flatMap((call) =>
      call[0].body.map((event) => event.payload),
    );
    expect(payloads).toEqual([
      expect.objectContaining({ flagKey: 'flag-a', evaluationCount: 2 }),
      expect.objectContaining({ flagKey: 'flag-b', evaluationCount: 1 }),
    ]);
    expect(waitUntilMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to fetch for events the runtime does not accept', async () => {
    ingestMock.mockReturnValue(false);
    fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

    const tracker = createTracker();
    tracker.trackEvaluation({
      flagKey: 'my-flag',
      variant: 'on',
      reason: ResolutionReason.RULE_MATCH,
    });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const events = getBody() as SerializedEvaluationEvent[];
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('FLAG_EVALUATION');
  });

  it('drains the HTTP fallback before shutdown resolves', async () => {
    ingestMock.mockReturnValue(false);

    let resolveFetch!: (response: Response | PromiseLike<Response>) => void;
    fetchMock.mockImplementation(
      () => new Promise<Response>((res) => (resolveFetch = res)),
    );

    const tracker = createTracker();
    tracker.trackEvaluation({
      flagKey: 'my-flag',
      variant: 'on',
      reason: ResolutionReason.RULE_MATCH,
    });

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    let shutdownResolved = false;
    const shutdown = tracker.shutdown().then(() => {
      shutdownResolved = true;
    });

    // Let any settled promises run: shutdown must still be waiting on the
    // in-flight fallback send.
    await new Promise((res) => setTimeout(res, 0));
    expect(shutdownResolved).toBe(false);

    resolveFetch(jsonResponse({ ok: true }));
    await shutdown;

    const events = getBody() as SerializedEvaluationEvent[];
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('FLAG_EVALUATION');
  });

  it('uses the scheduler when the runtime does not provide a transport', async () => {
    delete (globalThis as Record<symbol, unknown>)[FLAGS_CONTEXT_SYMBOL];
    fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

    const tracker = createTracker();
    tracker.trackEvaluation({
      flagKey: 'my-flag',
      variant: 'on',
      reason: ResolutionReason.RULE_MATCH,
    });

    expect(waitUntilMock).toHaveBeenCalledTimes(1);
    await tracker.shutdown();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('batches over HTTP for another project even when the runtime provides a transport', async () => {
    ingestMock.mockReturnValue(true);
    fetchMock.mockImplementation(() => jsonResponse({ ok: true }));

    const tracker = new UsageTracker({
      waitUntil,
      auth: {
        sourceProjectId: 'prj_source',
        resolveToken: () => Promise.resolve('oidc-token'),
        getStaticBundledDefinitionsLookup: () => undefined,
        resolveBundledDefinitionsLookup: () =>
          Promise.resolve({
            type: 'project-id' as const,
            projectId: 'prj_source',
            environment: 'production',
          }),
      },
      host: 'https://example.com',
      fetch: fetchMock,
    });
    for (let i = 0; i < 5; i++) {
      tracker.trackEvaluation({
        flagKey: `flag-${i}`,
        variant: 'on',
        reason: ResolutionReason.RULE_MATCH,
      });
    }

    expect(ingestMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    await tracker.shutdown();

    expect(ingestMock).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getBody()).toHaveLength(5);
    expect(getHeaders()).toMatchObject({
      Authorization: 'Bearer oidc-token',
      'X-Vercel-Flags-Project-Id': 'prj_source',
    });
  });
});
