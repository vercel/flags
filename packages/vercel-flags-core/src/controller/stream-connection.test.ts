import { setImmediate as nodeSetImmediate } from 'node:timers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isBun } from '../utils/runtime';
import { computeSnapshotTag } from '../utils/snapshot-tag';
import { connectStream } from './stream-connection';

vi.mock('../utils/runtime', () => ({ isBun: vi.fn(() => false) }));

const HOST = 'https://flags.vercel.com';
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.mocked(isBun).mockReturnValue(false);
});

function createNdjsonStream(
  messages: object[],
  options?: { delayMs?: number; keepOpen?: boolean },
): ReadableStream {
  const { delayMs = 0, keepOpen = false } = options ?? {};
  return new ReadableStream({
    async start(controller) {
      for (const message of messages) {
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
        controller.enqueue(
          new TextEncoder().encode(`${JSON.stringify(message)}\n`),
        );
      }
      if (!keepOpen) {
        controller.close();
      }
    },
  });
}

function streamResponse(
  body: ReadableStream | null,
  status = 200,
): Promise<Response> {
  return Promise.resolve(
    new Response(body, {
      status,
      headers: { 'Content-Type': 'application/x-ndjson' },
    }),
  );
}

function ndjsonResponse(messages: object[], options?: { keepOpen?: boolean }) {
  return streamResponse(createNdjsonStream(messages, options));
}

const datafileMsg = (definitions = {}) => ({
  type: 'datafile' as const,
  data: { projectId: 'test', definitions },
});

describe('connectStream', () => {
  describe('connection success', () => {
    it('should resolve when first datafile message is received', async () => {
      const definitions = { projectId: 'test', definitions: {} };

      fetchMock.mockImplementation(() =>
        ndjsonResponse([{ type: 'datafile', data: definitions }]),
      );

      const abortController = new AbortController();
      const onDatafile = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile },
      );

      expect(onDatafile).toHaveBeenCalledWith(definitions);
      abortController.abort();
    });

    it('should call onDatafile callback with parsed data', async () => {
      const definitions = {
        projectId: 'test',
        definitions: { flag: { variants: [true] } },
      };

      fetchMock.mockImplementation(() =>
        ndjsonResponse([{ type: 'datafile', data: definitions }]),
      );

      const abortController = new AbortController();
      const onDatafile = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile },
      );

      expect(onDatafile).toHaveBeenCalledTimes(1);
      expect(onDatafile).toHaveBeenCalledWith(definitions);
      abortController.abort();
    });

    it('should ignore ping messages', async () => {
      const definitions = { projectId: 'test', definitions: {} };

      fetchMock.mockImplementation(() =>
        ndjsonResponse([
          { type: 'ping' },
          { type: 'datafile', data: definitions },
          { type: 'ping' },
        ]),
      );

      const abortController = new AbortController();
      const onDatafile = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile },
      );

      expect(onDatafile).toHaveBeenCalledTimes(1);
      expect(onDatafile).toHaveBeenCalledWith(definitions);
      abortController.abort();
    });

    it('should handle NDJSON messages split across chunks', async () => {
      const definitions = { projectId: 'test', definitions: { flag: true } };
      const fullMessage = JSON.stringify({
        type: 'datafile',
        data: definitions,
      });
      const part1 = fullMessage.slice(0, 20);
      const part2 = `${fullMessage.slice(20)}\n`;

      fetchMock.mockImplementation(() =>
        streamResponse(
          new ReadableStream({
            async start(controller) {
              controller.enqueue(new TextEncoder().encode(part1));
              await new Promise((r) => setTimeout(r, 10));
              controller.enqueue(new TextEncoder().encode(part2));
              controller.close();
            },
          }),
        ),
      );

      const abortController = new AbortController();
      const onDatafile = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile },
      );

      expect(onDatafile).toHaveBeenCalledWith(definitions);
      abortController.abort();
    });

    it('should skip empty lines in stream', async () => {
      const definitions = { projectId: 'test', definitions: {} };

      fetchMock.mockImplementation(() =>
        streamResponse(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('\n\n'));
              controller.enqueue(
                new TextEncoder().encode(
                  JSON.stringify({ type: 'datafile', data: definitions }) +
                    '\n',
                ),
              );
              controller.enqueue(new TextEncoder().encode('\n'));
              controller.close();
            },
          }),
        ),
      );

      const abortController = new AbortController();
      const onDatafile = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile },
      );

      expect(onDatafile).toHaveBeenCalledTimes(1);
      abortController.abort();
    });
  });

  describe('headers', () => {
    beforeEach(() => {
      fetchMock.mockImplementation(() => ndjsonResponse([datafileMsg()]));
    });

    it('should include Authorization header with Bearer token', async () => {
      const abortController = new AbortController();
      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_my_key'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      const headers = fetchMock.mock.calls[0]![1]!.headers as Record<
        string,
        string
      >;
      expect(headers.Authorization).toBe('Bearer vf_my_key');
      abortController.abort();
    });

    it('should include User-Agent header with version', async () => {
      const abortController = new AbortController();
      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      const headers = fetchMock.mock.calls[0]![1]!.headers as Record<
        string,
        string
      >;
      expect(headers['User-Agent']).toMatch(/^VercelFlagsCore\//);
      abortController.abort();
    });

    it('should include X-Retry-Attempt header starting at 0', async () => {
      const abortController = new AbortController();
      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      const headers = fetchMock.mock.calls[0]![1]!.headers as Record<
        string,
        string
      >;
      expect(headers['X-Retry-Attempt']).toBe('0');
      abortController.abort();
    });
  });

  describe('retry behavior', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('should increment X-Retry-Attempt on reconnect after stream closes', async () => {
      let requestCount = 0;

      fetchMock.mockImplementation(() => {
        requestCount++;
        return ndjsonResponse([datafileMsg()], { keepOpen: requestCount >= 2 });
      });

      const abortController = new AbortController();
      const onDisconnect = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn(), onDisconnect },
      );

      // Advance past the reconnection backoff delay
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(0);

      expect(requestCount).toBeGreaterThanOrEqual(2);
      const h0 = fetchMock.mock.calls[0]![1]!.headers as Record<string, string>;
      const h1 = fetchMock.mock.calls[1]![1]!.headers as Record<string, string>;
      expect(h0['X-Retry-Attempt']).toBe('0');
      expect(h1['X-Retry-Attempt']).toBe('1');
      expect(onDisconnect).toHaveBeenCalled();

      abortController.abort();
    });

    it('should resolve a fresh token on reconnect', async () => {
      let requestCount = 0;
      const resolveToken = vi
        .fn<() => Promise<string>>()
        .mockResolvedValueOnce('token-1')
        .mockResolvedValueOnce('token-2');

      fetchMock.mockImplementation(() => {
        requestCount++;
        return ndjsonResponse([datafileMsg()], { keepOpen: requestCount >= 2 });
      });

      const abortController = new AbortController();

      await connectStream(
        { host: HOST, resolveToken, abortController, fetch: fetchMock },
        { onDatafile: vi.fn() },
      );

      // Advance past the reconnection backoff delay
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(0);

      expect(resolveToken).toHaveBeenCalledTimes(2);
      const h0 = fetchMock.mock.calls[0]![1]!.headers as Record<string, string>;
      const h1 = fetchMock.mock.calls[1]![1]!.headers as Record<string, string>;
      expect(h0.Authorization).toBe('Bearer token-1');
      expect(h1.Authorization).toBe('Bearer token-2');

      abortController.abort();
    });

    it('should reset retryCount to 0 after receiving datafile', async () => {
      let requestCount = 0;

      fetchMock.mockImplementation(() => {
        requestCount++;
        return ndjsonResponse([datafileMsg()], { keepOpen: requestCount >= 3 });
      });

      const abortController = new AbortController();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      // Advance past first reconnection backoff
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(0);

      // Advance past second reconnection backoff
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(0);

      expect(requestCount).toBeGreaterThanOrEqual(3);

      // Each reconnect after successful datafile should reset to 0, then increment by 1
      const h0 = fetchMock.mock.calls[0]![1]!.headers as Record<string, string>;
      const h1 = fetchMock.mock.calls[1]![1]!.headers as Record<string, string>;
      const h2 = fetchMock.mock.calls[2]![1]!.headers as Record<string, string>;
      expect(h0['X-Retry-Attempt']).toBe('0');
      expect(h1['X-Retry-Attempt']).toBe('1');
      expect(h2['X-Retry-Attempt']).toBe('1');

      abortController.abort();
    });

    it('should enforce minimum delay between reconnection attempts when retryCount resets', async () => {
      let requestCount = 0;

      fetchMock.mockImplementation(() => {
        requestCount++;
        return ndjsonResponse([datafileMsg()], { keepOpen: requestCount >= 4 });
      });

      const abortController = new AbortController();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      // After the first stream closes, retryCount was reset to 0 then
      // incremented to 1 — backoff(1) = 0 but minimum gap is 1s.
      // Advance 999ms — not enough for the minimum gap
      await vi.advanceTimersByTimeAsync(999);
      expect(requestCount).toBe(1);

      // Advance past the 1s minimum gap
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(0);
      expect(requestCount).toBe(2);

      // Same pattern for the next reconnection
      await vi.advanceTimersByTimeAsync(999);
      expect(requestCount).toBe(2);

      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(0);
      expect(requestCount).toBe(3);

      abortController.abort();
    });

    it('should call onDisconnect when stream ends normally', async () => {
      let requestCount = 0;

      fetchMock.mockImplementation(() => {
        requestCount++;
        return ndjsonResponse([datafileMsg()], { keepOpen: requestCount >= 2 });
      });

      const abortController = new AbortController();
      const onDisconnect = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn(), onDisconnect },
      );

      // Advance past the reconnection backoff delay
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(0);

      expect(onDisconnect).toHaveBeenCalled();

      abortController.abort();
    });
  });

  describe('failure cases', () => {
    // Note: 401 response behavior is tested through Controller
    // which handles the timeout fallback. The stream-connection aborts on 401
    // but the promise resolution is handled by the timeout mechanism in
    // Controller.

    it('should reject if resolving the token fails before first datafile', async () => {
      const authError = new Error('auth unavailable');
      const resolveToken = vi
        .fn<() => Promise<string>>()
        .mockRejectedValue(authError);
      const abortController = new AbortController();

      const promise = connectStream(
        { host: HOST, resolveToken, abortController, fetch: fetchMock },
        { onDatafile: vi.fn() },
      );

      await expect(promise).rejects.toBe(authError);
      expect(resolveToken).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(abortController.signal.aborted).toBe(true);
    });

    it('should retry on error before first datafile and reject when aborted', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let requestCount = 0;

      fetchMock.mockImplementation(() => {
        requestCount++;
        return Promise.resolve(new Response(null, { status: 500 }));
      });

      const abortController = new AbortController();

      const promise = connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      // First request fires immediately, first retry has 0ms backoff
      await vi.advanceTimersByTimeAsync(0);
      // Advance past the second retry backoff (1s base + jitter)
      await vi.advanceTimersByTimeAsync(2000);
      await vi.advanceTimersByTimeAsync(0);

      expect(requestCount).toBeGreaterThanOrEqual(2);

      // Abort to stop retries
      abortController.abort();

      // The init promise should reject since no data was received
      await expect(promise).rejects.toThrow(
        'stream: aborted before receiving data',
      );

      errorSpy.mockRestore();
      vi.useRealTimers();
    });

    it('should retry if response has no body and reject when aborted', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let requestCount = 0;

      fetchMock.mockImplementation(() => {
        requestCount++;
        return Promise.resolve(
          new Response(null, {
            status: 200,
            headers: { 'Content-Type': 'application/x-ndjson' },
          }),
        );
      });

      const abortController = new AbortController();

      const promise = connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      // First request fires immediately, first retry has 0ms backoff
      await vi.advanceTimersByTimeAsync(0);
      // Advance past the second retry backoff (1s base + jitter)
      await vi.advanceTimersByTimeAsync(2000);
      await vi.advanceTimersByTimeAsync(0);

      expect(requestCount).toBeGreaterThanOrEqual(2);

      // Abort to stop retries
      abortController.abort();

      // The init promise should reject since no data was received
      await expect(promise).rejects.toThrow(
        'stream: aborted before receiving data',
      );

      errorSpy.mockRestore();
      vi.useRealTimers();
    });

    it('should call onDisconnect on error after initial data received', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let requestCount = 0;

      fetchMock.mockImplementation(() => {
        requestCount++;
        if (requestCount === 1) {
          return ndjsonResponse([datafileMsg()]);
        }
        return Promise.resolve(new Response(null, { status: 500 }));
      });

      const abortController = new AbortController();
      const onDisconnect = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn(), onDisconnect },
      );

      // Advance past the reconnection backoff delay
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(0);

      expect(onDisconnect).toHaveBeenCalled();

      abortController.abort();
      errorSpy.mockRestore();
      vi.useRealTimers();
    });

    it('should log the underlying error once max retries are exceeded', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      // Every attempt fails with the same network-style error.
      fetchMock.mockImplementation(() =>
        Promise.reject(new Error('fetch failed')),
      );

      const abortController = new AbortController();

      const promise = connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );
      // Attach the rejection expectation up front so the rejection is never
      // briefly unhandled while we drive the timers below.
      const rejection = expect(promise).rejects.toThrow(
        'stream: max retry count exceeded before receiving data',
      );

      // Drive the retry loop to exhaustion (MAX_RETRY_COUNT = 15, backoff caps
      // at 60s). Advancing past the max backoff repeatedly walks every attempt.
      for (let i = 0; i <= 16; i++) {
        await vi.advanceTimersByTimeAsync(61_000);
      }

      await rejection;

      // Retryable failures stay silent; the underlying error surfaces only here.
      expect(errorSpy).toHaveBeenCalledWith(
        '@vercel/flags-core: Max retry count exceeded',
        expect.objectContaining({ message: 'fetch failed' }),
      );

      abortController.abort();
      errorSpy.mockRestore();
      vi.useRealTimers();
    });

    it('should stop when abortController is aborted externally', async () => {
      fetchMock.mockImplementation((_input, init) =>
        streamResponse(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  `${JSON.stringify({
                    type: 'datafile',
                    data: { projectId: 'test', definitions: {} },
                  })}\n`,
                ),
              );
              // Keep stream open
              init?.signal?.addEventListener('abort', () => {
                controller.close();
              });
            },
          }),
        ),
      );

      const abortController = new AbortController();
      const onDatafile = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile },
      );

      expect(onDatafile).toHaveBeenCalledTimes(1);

      // Abort externally
      abortController.abort();

      // Should stop without errors
      expect(abortController.signal.aborted).toBe(true);
    });
  });

  describe('ping timeout', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('should abort connection when no messages received within ping timeout', async () => {
      let requestCount = 0;

      fetchMock.mockImplementation((_input, init) => {
        requestCount++;
        return streamResponse(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(`${JSON.stringify(datafileMsg())}\n`),
              );
              // Keep stream open — simulates a zombie connection
              init?.signal?.addEventListener('abort', () => {
                controller.close();
              });
            },
          }),
        );
      });

      const abortController = new AbortController();
      const onDisconnect = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn(), onDisconnect },
      );

      expect(requestCount).toBe(1);

      // Advance past the 90s ping timeout
      await vi.advanceTimersByTimeAsync(90_000);
      // Allow microtasks from stream cancellation to settle
      await vi.advanceTimersByTimeAsync(0);
      // Advance past the reconnection backoff (min 1s gap)
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(0);

      expect(onDisconnect).not.toHaveBeenCalled();

      // Should have attempted reconnection
      expect(requestCount).toBe(2);

      abortController.abort();
    });

    it('should reset timeout on each ping', async () => {
      let streamController: ReadableStreamDefaultController<Uint8Array>;

      fetchMock.mockImplementation((_input, init) =>
        streamResponse(
          new ReadableStream({
            start(c) {
              streamController = c;
              c.enqueue(
                new TextEncoder().encode(`${JSON.stringify(datafileMsg())}\n`),
              );
              init?.signal?.addEventListener('abort', () => {
                c.close();
              });
            },
          }),
        ),
      );

      const abortController = new AbortController();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      // Send pings at 30s intervals (before the 90s timeout)
      for (let i = 0; i < 5; i++) {
        await vi.advanceTimersByTimeAsync(30_000);
        streamController!.enqueue(
          new TextEncoder().encode(`${JSON.stringify({ type: 'ping' })}\n`),
        );
        await vi.advanceTimersByTimeAsync(0);
      }

      // 150s total elapsed but no timeout because pings kept resetting it
      // Verify no reconnection was attempted (still on the original connection)
      expect(fetchMock).toHaveBeenCalledTimes(1);

      abortController.abort();
    });

    it('should not start timeout before initial data received', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      fetchMock.mockImplementation((_input, init) =>
        streamResponse(
          new ReadableStream({
            start(controller) {
              // Keep stream open without sending any data
              init?.signal?.addEventListener('abort', () => {
                controller.close();
              });
            },
          }),
        ),
      );

      const abortController = new AbortController();

      const promise = connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      // Advance past 90s — ping timeout should NOT fire since no initial data
      await vi.advanceTimersByTimeAsync(90_000);
      await vi.advanceTimersByTimeAsync(0);

      // No reconnection should have been triggered (timeout only starts after initial data)
      expect(fetchMock).toHaveBeenCalledTimes(1);

      abortController.abort();
      await expect(promise).rejects.toThrow(
        'stream: aborted before receiving data',
      );

      errorSpy.mockRestore();
    });
  });

  describe('multiple datafile messages', () => {
    it('should call onDatafile for each datafile but only resolve once', async () => {
      const data1 = { projectId: 'test', definitions: { v: 1 } };
      const data2 = { projectId: 'test', definitions: { v: 2 } };

      fetchMock.mockImplementation(() =>
        ndjsonResponse([
          { type: 'datafile', data: data1 },
          { type: 'datafile', data: data2 },
        ]),
      );

      const abortController = new AbortController();
      const onDatafile = vi.fn();

      const promise = connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile },
      );

      // Should resolve (not hang waiting for more data)
      await promise;

      // Wait for all messages to be processed
      await vi.waitFor(() => {
        expect(onDatafile).toHaveBeenCalledTimes(2);
      });

      expect(onDatafile).toHaveBeenNthCalledWith(1, data1);
      expect(onDatafile).toHaveBeenNthCalledWith(2, data2);

      abortController.abort();
    });
  });

  describe('Accept-Encoding header', () => {
    beforeEach(() => {
      fetchMock.mockImplementation(() => ndjsonResponse([datafileMsg()]));
    });

    it('should request an uncompressed body on Bun, whose streaming decoder withholds small first messages', async () => {
      vi.mocked(isBun).mockReturnValue(true);
      const abortController = new AbortController();
      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      const headers = fetchMock.mock.calls[0]![1]!.headers as Record<
        string,
        string
      >;
      expect(headers['Accept-Encoding']).toBe('identity');
      abortController.abort();
    });

    it('should leave content negotiation to the runtime when not on Bun', async () => {
      const abortController = new AbortController();
      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      const headers = fetchMock.mock.calls[0]![1]!.headers as Record<
        string,
        string
      >;
      expect(headers['Accept-Encoding']).toBeUndefined();
      abortController.abort();
    });
  });

  describe('X-Revision header', () => {
    beforeEach(() => {
      fetchMock.mockImplementation(() => ndjsonResponse([datafileMsg()]));
    });

    it('should include X-Revision header when revision is provided', async () => {
      const abortController = new AbortController();
      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
          revision: () => 42,
        },
        { onDatafile: vi.fn() },
      );

      const headers = fetchMock.mock.calls[0]![1]!.headers as Record<
        string,
        string
      >;
      expect(headers['X-Revision']).toBe('42');
      abortController.abort();
    });

    it('should not include X-Revision header when revision is undefined', async () => {
      const abortController = new AbortController();
      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn() },
      );

      const headers = fetchMock.mock.calls[0]![1]!.headers as Record<
        string,
        string
      >;
      expect(headers['X-Revision']).toBeUndefined();
      abortController.abort();
    });

    it('should call revision getter on each reconnect to get latest value', async () => {
      vi.useFakeTimers();
      let requestCount = 0;
      let currentRevision = 5;

      fetchMock.mockImplementation(() => {
        requestCount++;
        const nextRevision = currentRevision + 1;
        return ndjsonResponse(
          [
            {
              type: 'datafile',
              data: {
                projectId: 'test',
                definitions: {},
                revision: nextRevision,
              },
            },
          ],
          { keepOpen: requestCount >= 3 },
        );
      });

      const abortController = new AbortController();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
          revision: () => currentRevision,
        },
        {
          onDatafile: (data) => {
            // Simulate controller updating revision from received datafile
            currentRevision = (data as Record<string, unknown>)
              .revision as number;
            return true;
          },
        },
      );

      // First request should send revision 5
      const h0 = fetchMock.mock.calls[0]![1]!.headers as Record<string, string>;
      expect(h0['X-Revision']).toBe('5');

      // Advance past reconnection backoff
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(0);

      // Second request should send the updated revision (6), not the initial (5)
      const h1 = fetchMock.mock.calls[1]![1]!.headers as Record<string, string>;
      expect(h1['X-Revision']).toBe('6');

      // Advance past reconnection backoff again
      await vi.advanceTimersByTimeAsync(1000);
      await vi.advanceTimersByTimeAsync(0);

      // Third request should send the updated revision (7)
      const h2 = fetchMock.mock.calls[2]![1]!.headers as Record<string, string>;
      expect(h2['X-Revision']).toBe('7');

      abortController.abort();
      vi.useRealTimers();
    });
  });

  describe('primed message', () => {
    it('should resolve init promise when primed message is received', async () => {
      const primedMsg = {
        type: 'primed' as const,
        revision: 33,
        projectId: 'prj_test',
        environment: 'production',
      };

      fetchMock.mockImplementation(() => ndjsonResponse([primedMsg]));

      const abortController = new AbortController();
      const onDatafile = vi.fn();
      const onPrimed = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
          revision: () => 33,
        },
        { onDatafile, onPrimed },
      );

      expect(onDatafile).not.toHaveBeenCalled();
      expect(onPrimed).toHaveBeenCalledWith(
        primedMsg,
        undefined,
        expect.any(Function),
      );
      abortController.abort();
    });

    it('should call onPrimed but not onDatafile for primed messages', async () => {
      const primedMsg = {
        type: 'primed' as const,
        revision: 5,
        projectId: 'prj_test',
        environment: 'production',
      };

      fetchMock.mockImplementation(() =>
        ndjsonResponse([
          primedMsg,
          { type: 'datafile', data: { projectId: 'test', definitions: {} } },
        ]),
      );

      const abortController = new AbortController();
      const onDatafile = vi.fn();
      const onPrimed = vi.fn();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
          revision: () => 5,
        },
        { onDatafile, onPrimed },
      );

      // Wait for all messages to be processed
      await vi.waitFor(() => {
        expect(onDatafile).toHaveBeenCalledTimes(1);
      });

      expect(onPrimed).toHaveBeenCalledTimes(1);
      expect(onPrimed).toHaveBeenCalledWith(
        primedMsg,
        undefined,
        expect.any(Function),
      );
      abortController.abort();
    });

    it('should reset ping timeout on primed message', async () => {
      vi.useFakeTimers();
      let streamController: ReadableStreamDefaultController<Uint8Array>;

      fetchMock.mockImplementation((_input, init) =>
        streamResponse(
          new ReadableStream({
            start(c) {
              streamController = c;
              c.enqueue(
                new TextEncoder().encode(
                  `${JSON.stringify({
                    type: 'primed',
                    revision: 1,
                    projectId: 'prj_test',
                    environment: 'production',
                  })}\n`,
                ),
              );
              init?.signal?.addEventListener('abort', () => {
                c.close();
              });
            },
          }),
        ),
      );

      const abortController = new AbortController();

      await connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_test'),
          abortController,
          fetch: fetchMock,
          revision: () => 1,
        },
        { onDatafile: vi.fn(), onPrimed: vi.fn() },
      );

      // Send pings at 30s intervals (before the 90s timeout)
      for (let i = 0; i < 4; i++) {
        await vi.advanceTimersByTimeAsync(30_000);
        streamController!.enqueue(
          new TextEncoder().encode(`${JSON.stringify({ type: 'ping' })}\n`),
        );
        await vi.advanceTimersByTimeAsync(0);
      }

      // 120s elapsed but no timeout because pings kept resetting it
      // Verify no reconnection was attempted (still on the original connection)
      expect(fetchMock).toHaveBeenCalledTimes(1);

      abortController.abort();
      vi.useRealTimers();
    });
  });
});

describe('snapshot tags', () => {
  const TAG = 'v2:4A4Zw3Q380YOhNM2kRp4IA';
  const primed = {
    type: 'primed',
    revision: 8,
    projectId: 'prj_fixture',
    environment: 'production',
    snapshotTag: TAG,
  };

  function echo(value: string | null, messages: object[]) {
    return Promise.resolve(
      new Response(createNdjsonStream(messages), {
        headers:
          value === null ? {} : { 'x-vercel-flags-stream-capabilities': value },
      }),
    );
  }

  async function run(
    config: Partial<Parameters<typeof connectStream>[0]> = {},
  ) {
    const abortController = new AbortController();
    const onPrimed = vi.fn();
    const onDatafile = vi.fn();
    await connectStream(
      {
        host: HOST,
        resolveToken: () => Promise.resolve('vf_key'),
        abortController,
        fetch: fetchMock,
        ...config,
      },
      { onDatafile, onPrimed },
    );
    abortController.abort();
    return { onPrimed, onDatafile };
  }

  const headersOf = (call: number) =>
    fetchMock.mock.calls[call]![1]!.headers as Record<string, string>;

  it('always announces the capability, without a revision', async () => {
    fetchMock.mockImplementation(() => ndjsonResponse([datafileMsg()]));
    await run();
    expect(headersOf(0)['x-vercel-flags-stream-capabilities']).toBe(
      'snapshot-tag-v2',
    );
    expect(headersOf(0)['X-Revision']).toBeUndefined();
  });

  it('sends the held tag only together with a revision', async () => {
    fetchMock.mockImplementation(() => ndjsonResponse([datafileMsg()]));
    await run({ revision: () => 8, snapshotTag: () => TAG });
    expect(headersOf(0)['X-Revision']).toBe('8');
    expect(headersOf(0)['x-vercel-flags-snapshot-tag']).toBe(TAG);

    fetchMock.mockClear();
    await run({ revision: () => undefined, snapshotTag: () => TAG });
    expect(headersOf(0)['x-vercel-flags-snapshot-tag']).toBeUndefined();
  });

  it('does not send an invalid held tag', async () => {
    fetchMock.mockImplementation(() => ndjsonResponse([datafileMsg()]));
    await run({ revision: () => 8, snapshotTag: () => 'v2:bad' });
    expect(headersOf(0)['X-Revision']).toBe('8');
    expect(headersOf(0)['x-vercel-flags-snapshot-tag']).toBeUndefined();
  });

  it.each([
    ['snapshot-tag-v2', true],
    ['other, snapshot-tag-v2', true],
    ['snapshot-tag-v2,other', true],
    [' snapshot-tag-v2 ', true],
    ['snapshot-tags', false],
    ['xsnapshot-tag-v2', false],
    ['', false],
    [null, false],
  ])('reads the capability echo %j as granted=%s', async (value, granted) => {
    fetchMock.mockImplementation(() => echo(value, [primed]));
    const { onPrimed } = await run();
    expect(onPrimed).toHaveBeenCalledTimes(1);
    expect(onPrimed.mock.calls[0]![1]).toBe(granted ? true : undefined);
    expect(onPrimed.mock.calls[0]![0].snapshotTag).toBe(
      granted ? TAG : undefined,
    );
  });

  it('judges the echo per attempt', async () => {
    const abortController = new AbortController();
    const onPrimed = vi.fn();
    fetchMock
      .mockImplementationOnce(() => echo('snapshot-tag-v2', [primed]))
      .mockImplementationOnce(() => echo(null, [primed]));
    vi.useFakeTimers();
    try {
      await connectStream(
        {
          host: HOST,
          resolveToken: async () => 'k',
          abortController,
          fetch: fetchMock,
        },
        { onDatafile: vi.fn(), onPrimed },
      );
      await vi.advanceTimersByTimeAsync(2_000);
    } finally {
      abortController.abort();
      vi.useRealTimers();
    }
    expect(onPrimed.mock.calls.map((call) => call[1])).toEqual([
      true,
      undefined,
    ]);
  });

  describe('full snapshots', () => {
    const content = { projectId: 'p', revision: 3 };
    const granted = 'snapshot-tag-v2';
    const turn = () =>
      new Promise<void>((resolve) => nodeSetImmediate(resolve));

    async function runMessages(
      value: string | null,
      messages: object[],
      callbacks: Partial<Parameters<typeof connectStream>[1]> = {},
    ) {
      const abortController = new AbortController();
      const onDatafile = vi.fn();
      const onRejectedDatafile = vi.fn();
      fetchMock.mockImplementationOnce(() => echo(value, messages));
      const init = connectStream(
        {
          host: HOST,
          resolveToken: () => Promise.resolve('vf_key'),
          abortController,
          fetch: fetchMock,
        },
        { onDatafile, onRejectedDatafile, ...callbacks },
      );
      init.catch(() => {});
      return { init, onDatafile, onRejectedDatafile, abortController };
    }

    it('takes the verified tag of a full message from the transport, not from data', async () => {
      const tag = await computeSnapshotTag(content);
      const stale = 'v2:ct-ADFTOwKV0qS0qNjhP5Q';
      const { init, onDatafile, abortController } = await runMessages(granted, [
        {
          type: 'datafile',
          snapshotTag: tag,
          data: { ...content, snapshotTag: stale },
        },
      ]);
      await init;
      abortController.abort();
      expect(onDatafile).toHaveBeenCalledWith({ ...content, snapshotTag: tag });
    });

    it.each([
      ['no transport tag', undefined],
      ['an older tag version', 'v1:4A4Zw3Q380YOhNM2kRp4IA'],
      ['a non-tag', 'nope'],
    ])('treats a full message with %s as legacy, dropping the body tag and not hashing', async (_kind, transportTag) => {
      const digest = vi.spyOn(crypto.subtle, 'digest');
      const { init, onDatafile, abortController } = await runMessages(granted, [
        {
          type: 'datafile',
          snapshotTag: transportTag,
          data: { ...content, snapshotTag: 'v2:ct-ADFTOwKV0qS0qNjhP5Q' },
        },
      ]);
      await init;
      abortController.abort();
      expect(onDatafile).toHaveBeenCalledWith(content);
      expect(digest).not.toHaveBeenCalled();
      digest.mockRestore();
    });

    it('verifies a tagged broadcast even without the capability echo', async () => {
      const tag = await computeSnapshotTag(content);
      const { init, onDatafile, abortController } = await runMessages(null, [
        { type: 'datafile', snapshotTag: tag, data: content },
      ]);
      await init;
      abortController.abort();
      expect(onDatafile).toHaveBeenCalledWith({ ...content, snapshotTag: tag });
    });

    it.each([
      ['a tag of other content', 'v2:AAAAAAAAAAAAAAAAAAAAAA'],
      ['a malformed v2 tag', 'v2:short'],
    ])('rejects a full message with %s without storing, retrying or resolving init', async (_kind, tag) => {
      vi.useFakeTimers();
      try {
        const { init, onDatafile, onRejectedDatafile, abortController } =
          await runMessages(granted, [
            { type: 'datafile', snapshotTag: tag, data: content },
            { type: 'ping' },
          ]);
        let resolved = false;
        init.then(
          () => {
            resolved = true;
          },
          () => {},
        );
        for (let i = 0; i < 10; i++) {
          await vi.advanceTimersByTimeAsync(0);
          await turn();
        }
        expect(onRejectedDatafile).toHaveBeenCalledTimes(1);
        expect(onDatafile).not.toHaveBeenCalled();
        expect(resolved).toBe(false);
        abortController.abort();
        await vi.advanceTimersByTimeAsync(2_000);
      } finally {
        vi.useRealTimers();
      }
    });

    it('handles messages in order: a slow primed handler holds back the following full snapshot', async () => {
      const tag = await computeSnapshotTag(content);
      const events: string[] = [];
      let release!: () => void;
      const { abortController } = await runMessages(
        granted,
        [
          { ...primed, type: 'primed' },
          { type: 'datafile', snapshotTag: tag, data: content },
        ],
        {
          onPrimed: async () => {
            events.push('primed:start');
            await new Promise<void>((resolve) => {
              release = resolve;
            });
            events.push('primed:end');
            return true;
          },
          onDatafile: () => {
            events.push('datafile');
            return true;
          },
        },
      );
      for (let i = 0; i < 20; i++) {
        await turn();
      }
      expect(events).toEqual(['primed:start']);
      release();
      for (let i = 0; i < 20; i++) {
        await turn();
      }
      expect(events).toEqual(['primed:start', 'primed:end', 'datafile']);
      abortController.abort();
    });

    it('never commits a verified snapshot after the connection was aborted meanwhile', async () => {
      const tag = await computeSnapshotTag(content);
      const { onDatafile, abortController } = await runMessages(granted, [
        { type: 'datafile', snapshotTag: tag, data: content },
      ]);
      // Aborted synchronously, while the digest is still pending.
      abortController.abort();
      for (let i = 0; i < 20; i++) {
        await turn();
      }
      expect(onDatafile).not.toHaveBeenCalled();
    });
  });
});
