import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectStream, PING_TIMEOUT_MS } from './stream-connection';

// Real node:http server + real fetch, so the runtime's own gzip decoder is
// exercised (the mocked-fetch tests cannot cover that).

type Handler = (
  req: IncomingMessage,
  send: (message: object) => Promise<void>,
  end: () => void,
  gzip: boolean,
) => void;

const servers: Server[] = [];
const aborts: AbortController[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const a of aborts.splice(0)) {
    a.abort();
  }
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
});

async function startServer(
  handler: Handler,
): Promise<{ host: string; requests: IncomingMessage[] }> {
  const requests: IncomingMessage[] = [];
  const server = createServer((req, res) => {
    requests.push(req);
    const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding']));
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson',
      ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
    });
    res.flushHeaders();
    // Each message is its own gzip member, written (and so flushed) at once.
    const send = (message: object): Promise<void> => {
      const line = `${JSON.stringify(message)}\n`;
      const chunk = gzip ? gzipSync(line) : Buffer.from(line);
      return new Promise((resolve) => res.write(chunk, () => resolve()));
    };
    handler(req, send, () => res.end(), gzip);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    host: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
  };
}

const datafile = (n: number) => ({
  type: 'datafile' as const,
  data: { projectId: 'p', definitions: {}, n },
});
const primed = {
  type: 'primed',
  revision: 7,
  projectId: 'p',
  environment: 'production',
};

function connect(
  host: string,
  extra: Partial<Parameters<typeof connectStream>[0]> = {},
) {
  const abortController = new AbortController();
  aborts.push(abortController);
  const cb = {
    onDatafile: vi.fn(),
    onPrimed: vi.fn(),
    onPing: vi.fn(),
    onDisconnect: vi.fn(),
    onError: vi.fn(),
  };
  const init = connectStream(
    { host, abortController, resolveToken: async () => 'vf_test', ...extra },
    cb,
  );
  return { init, cb, abortController };
}

describe('connectStream against a gzip server', () => {
  it('sends Accept-Encoding: gzip and gets each message as it is flushed', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let sendFn!: (m: object) => Promise<void>;
    const { host, requests } = await startServer((_req, send, _end, gzip) => {
      expect(gzip).toBe(true);
      sendFn = send;
      void (async () => {
        await send(datafile(1));
        await gate; // stream stays open: nothing is "end of stream"
        await send({ type: 'ping' });
        await send(datafile(2));
      })();
    });
    const { init, cb } = connect(host);
    await init;
    expect(requests[0]!.headers['accept-encoding']).toBe('gzip');
    expect(cb.onDatafile).toHaveBeenCalledTimes(1);

    release();
    await vi.waitFor(() => expect(cb.onPing).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(cb.onDatafile).toHaveBeenCalledTimes(2));
    expect(sendFn).toBeDefined();
  });

  it('delivers a ping alone in its own gzip member during a gap', async () => {
    let sendFn!: (m: object) => Promise<void>;
    const { host } = await startServer((_req, send) => {
      sendFn = send;
      void send(datafile(1));
    });
    const { init, cb } = connect(host);
    await init;
    await sendFn({ type: 'ping' });
    await vi.waitFor(() => expect(cb.onPing).toHaveBeenCalledTimes(1));
    await sendFn({ type: 'ping' });
    await vi.waitFor(() => expect(cb.onPing).toHaveBeenCalledTimes(2));
    expect(cb.onDatafile).toHaveBeenCalledTimes(1);
  });

  it('handles primed messages and reconnects with x-revision', async () => {
    let n = 0;
    const { host, requests } = await startServer((_req, send, end) => {
      n++;
      if (n === 1) {
        void send(datafile(1)).then(end);
      } else {
        void send(primed);
      }
    });
    let calls = 0;
    const { init, cb } = connect(host, {
      revision: () => (calls++ === 0 ? undefined : 7),
    });
    await init;
    await vi.waitFor(() => expect(cb.onPrimed).toHaveBeenCalledTimes(1), {
      timeout: 5000,
    });
    expect(requests).toHaveLength(2);
    expect(requests[0]!.headers['x-revision']).toBeUndefined();
    expect(requests[1]!.headers['x-revision']).toBe('7');
    expect(requests[1]!.headers['accept-encoding']).toBe('gzip');
    expect(cb.onPrimed).toHaveBeenCalledWith(primed);
  });

  it('works when the server answers identity (no gzip)', async () => {
    const { host } = await startServer((_req, send) => {
      void send(datafile(1)).then(() => send({ type: 'ping' }));
    });
    // Ask for identity, as Bun does: server must not compress.
    const identityFetch: typeof fetch = (url, init) =>
      fetch(url, {
        ...init,
        headers: {
          ...(init?.headers as object),
          'Accept-Encoding': 'identity',
        },
      });
    const { init, cb } = connect(host, { fetch: identityFetch });
    await init;
    await vi.waitFor(() => expect(cb.onPing).toHaveBeenCalledTimes(1));
  });

  it('still works with old-style plain NDJSON from a server that ignores gzip', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(`${JSON.stringify(datafile(1))}\n`);
      setTimeout(() => res.write(`${JSON.stringify({ type: 'ping' })}\n`), 20);
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { init, cb } = connect(host);
    await init;
    await vi.waitFor(() => expect(cb.onPing).toHaveBeenCalledTimes(1));
  });

  it('ping timeout still fires on a silent gzip stream and reconnects', async () => {
    const { host, requests } = await startServer((_req, send) => {
      void send(datafile(1)); // then silence; connection stays open
    });
    // Only fake the timers the client uses; sockets keep running for real.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { init, cb } = connect(host);
    await init;
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PING_TIMEOUT_MS + 1);
    // Reconnect backoff also uses setTimeout; step through it.
    for (let i = 0; i < 50 && requests.length < 2; i++) {
      await vi.advanceTimersByTimeAsync(500);
      await new Promise((r) => setImmediate(r));
    }
    vi.useRealTimers();
    expect(requests.length).toBeGreaterThanOrEqual(2);
    // Ping timeout renews the transport silently.
    expect(cb.onError).not.toHaveBeenCalled();
  });
});
