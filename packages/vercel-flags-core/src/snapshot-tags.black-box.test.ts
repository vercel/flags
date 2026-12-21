import {
  setImmediate as realImmediate,
  setTimeout as realSleep,
} from 'node:timers/promises';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fixture from './controller/__fixtures__/snapshot-tags.json';
import {
  type BundledDefinitions,
  createClient,
  type FlagsClient,
} from './index.default';
import { readBundledDefinitions } from './utils/read-bundled-definitions';
import { computeSnapshotTag } from './utils/snapshot-tag';

vi.mock('./utils/read-bundled-definitions', () => ({
  readBundledDefinitions: vi.fn(),
}));

type Snapshot = 'rev7' | 'rev8' | 'rev8Twin';

const realTag = {
  rev7: fixture.rev7.tag,
  rev8: fixture.rev8.tag,
  rev8Twin: fixture.rev8Twin.tag,
};

function primedLine() {
  return JSON.parse(fixture.primedLine);
}

const now = 1_700_000_000_000;

/**
 * Digests finish on a real thread pool, which fake timers cannot advance, so
 * settling takes real event-loop turns around the fake-timer flushes.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 8; turn++) {
    await vi.advanceTimersByTimeAsync(0);
    await realImmediate();
    await realSleep(2);
  }
}
const clients = new Set<FlagsClient>();
const dataFetch = vi.fn<typeof fetch>();
const streamFetch = vi.fn<typeof fetch>();
let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

/** The exact server body of a fixture snapshot, with optional overrides. */
function body(name: Snapshot, overrides: Record<string, unknown> = {}) {
  return {
    ...JSON.parse(fixture[name].body),
    ...overrides,
  } as BundledDefinitions;
}

/** Held data as a client would have it after storing a snapshot. */
function held(
  name: Snapshot,
  overrides: Record<string, unknown> = {},
  tag: string | null = realTag[name],
): BundledDefinitions {
  return {
    ...body(name),
    ...(tag === null ? {} : { snapshotTag: tag }),
    ...overrides,
  } as BundledDefinitions;
}

function fullMessage(
  name: Snapshot,
  tag: unknown = realTag[name],
  data: Record<string, unknown> = {},
) {
  return {
    type: 'datafile',
    ...(tag === null ? {} : { snapshotTag: tag }),
    data: body(name, data),
  };
}

/** A full message whose changed content carries the tag of that content. */
async function changedFull(name: Snapshot, data: Record<string, unknown>) {
  return fullMessage(name, await computeSnapshotTag(body(name, data)), data);
}

function stream(granted = true) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const readable = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  return {
    response: new Response(readable, {
      headers: granted
        ? { 'x-vercel-flags-stream-capabilities': 'snapshot-tag-v2' }
        : {},
    }),
    /** Several messages in one chunk, like a server flushing them together. */
    push(...messages: unknown[]) {
      controller.enqueue(
        new TextEncoder().encode(
          `${messages.map((message) => `${JSON.stringify(message)}\n`).join('')}`,
        ),
      );
    },
    close() {
      controller.close();
    },
  };
}

function requestHeaders(call: number): Record<string, string> {
  return streamFetch.mock.calls[call]![1]!.headers as Record<string, string>;
}

function client(datafile: BundledDefinitions | undefined) {
  const instance = createClient('vf_server_review', {
    buildStep: false,
    vercel: false,
    disableMetrics: true,
    polling: false,
    staleIfError: 0,
    datafile,
    fetch: (input, init) => {
      if (String(input).endsWith('/v1/datafile')) {
        return dataFetch(input, init);
      }
      if (String(input).endsWith('/v1/stream')) {
        return streamFetch(input, init);
      }
      return Promise.resolve(new Response());
    },
  });
  clients.add(instance);
  void Promise.resolve(instance.initialize()).catch(() => {});
  return instance;
}

/** Everything the client holds, after a long silence made it stale. */
async function cacheStatusAfterSilence(
  instance: FlagsClient,
  act: () => void,
): Promise<string> {
  vi.setSystemTime(now + 3_600_000);
  act();
  await settle();
  return (await instance.getDatafile()).metrics.cacheStatus;
}

// A rejected handshake must not complete initialization. Only the startup
// timeout allows reading the stale fallback while the server catches up.
async function awaitFallback() {
  await vi.advanceTimersByTimeAsync(3_000);
  expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining('Stream initialization timeout'),
  );
  warnSpy.mockClear();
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
  dataFetch.mockReset();
  streamFetch.mockReset();
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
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
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});

it('cold start announces the capability and stores the transport tag', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(undefined);
  const initial = instance.initialize();
  live.push(fullMessage('rev8'));
  await initial;
  const datafile = await instance.getDatafile();

  const headers = requestHeaders(0);
  expect(headers['x-vercel-flags-stream-capabilities']).toBe('snapshot-tag-v2');
  expect(headers['X-Revision']).toBeUndefined();
  expect(headers['x-vercel-flags-snapshot-tag']).toBeUndefined();
  expect(datafile.snapshotTag).toBe(realTag.rev8);
  expect(datafile.revision).toBe(8);
});

it('sends the held revision with its tag on the next connection', async () => {
  const first = stream();
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  const instance = client(undefined);
  const initial = instance.initialize();
  first.push(fullMessage('rev8'));
  await initial;
  first.close();
  await vi.advanceTimersByTimeAsync(1_000);

  expect(requestHeaders(1)['X-Revision']).toBe('8');
  expect(requestHeaders(1)['x-vercel-flags-snapshot-tag']).toBe(realTag.rev8);
  expect(requestHeaders(1)['x-vercel-flags-stream-capabilities']).toBe(
    'snapshot-tag-v2',
  );
});

it.each([
  ['absent', null],
  ['malformed', 'v1:short'],
  ['padded', 'v1:4A4Zw3Q380YOhNM2kRp4I='],
  ['not a string', 8],
])('drops the tag of a full message when the transport tag is %s, even with a body tag', async (_kind, transport) => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(undefined);
  const initial = instance.initialize();
  live.push(fullMessage('rev8', transport, { snapshotTag: realTag.rev7 }));
  await initial;
  const datafile = await instance.getDatafile();
  expect(datafile.snapshotTag).toBeUndefined();
  expect(datafile.revision).toBe(8);
});

it('verifies the tag of a full message even without the capability echo', async () => {
  const live = stream(false);
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(undefined);
  const initial = instance.initialize();
  live.push(fullMessage('rev8'));
  await initial;
  expect((await instance.getDatafile()).snapshotTag).toBe(realTag.rev8);
});

it.each(
  fixture.handshake.map((row, index) => ({ ...row, index })),
)('handshake row $index: granted=$granted xRevision=$xRevision tag=$tag first=$first', async (row) => {
  const live = stream(row.granted);
  streamFetch.mockResolvedValueOnce(live.response);
  const name = (row.tag ?? 'rev8') as Snapshot;
  const start = held(
    name,
    { revision: row.xRevision },
    row.tag && realTag[name],
  );
  const instance = client(start);
  const initial = instance.initialize();
  await settle();

  const headers = requestHeaders(0);
  expect(headers['X-Revision']).toBe(String(row.xRevision));
  expect(headers['x-vercel-flags-snapshot-tag']).toBe(
    row.tag ? realTag[name] : undefined,
  );
  expect(headers['x-vercel-flags-stream-capabilities']).toBe('snapshot-tag-v2');

  const primed = primedLine();
  const { snapshotTag: _tag, ...untagged } = primed;
  if (row.first === 'primed') {
    live.push(primed);
  } else if (row.first === 'primedUntagged') {
    live.push(untagged);
  } else {
    live.push(fullMessage('rev8'));
  }
  await initial;
  await settle();
  const datafile = await instance.getDatafile();

  // No handshake outcome may reconnect or loop.
  expect(streamFetch).toHaveBeenCalledTimes(1);
  if (row.first === 'datafile') {
    expect(datafile.revision).toBe(8);
    expect(datafile.snapshotTag).toBe(realTag.rev8);
    expect(datafile.definitions).toEqual(body('rev8').definitions);
  } else {
    // Primed messages never rewrite the held data.
    expect(datafile.revision).toBe(row.xRevision);
    expect(datafile.snapshotTag).toBe(row.tag ? realTag[name] : undefined);
  }
});

it('confirms a matching primed message with a tag and not a pod that is behind', async () => {
  const matching = stream();
  streamFetch.mockResolvedValueOnce(matching.response);
  const instance = client(held('rev8'));
  await settle();
  expect(
    await cacheStatusAfterSilence(instance, () => matching.push(primedLine())),
  ).toBe('HIT');
});

it('keeps newer data unconfirmed when the pod is behind, even after a ping', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8', { revision: 9 }, realTag.rev8Twin));
  await settle();
  const status = await cacheStatusAfterSilence(instance, () =>
    live.push(primedLine(), { type: 'ping' }),
  );
  expect(status).toBe('STALE');
  const datafile = await instance.getDatafile();
  expect(datafile.revision).toBe(9);
  expect(datafile.snapshotTag).toBe(realTag.rev8Twin);
  expect(streamFetch).toHaveBeenCalledTimes(1);
});

it('reconnects once without revision and tag after a granted primed with another tag, and never confirms through the same chunk', async () => {
  const first = stream();
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  const instance = client(held('rev8', {}, realTag.rev8Twin));
  await settle();

  first.push(primedLine(), { type: 'ping' });
  await settle();
  await awaitFallback();
  const status = (await instance.getDatafile()).metrics.cacheStatus;
  expect(status).toBe('STALE');
  expect(streamFetch).toHaveBeenCalledTimes(2);
  const headers = requestHeaders(1);
  expect(headers['X-Revision']).toBeUndefined();
  expect(headers['x-vercel-flags-snapshot-tag']).toBeUndefined();
  expect(headers['x-vercel-flags-stream-capabilities']).toBe('snapshot-tag-v2');

  // The twin correction arrives as a full snapshot, replacing the held body.
  second.push(fullMessage('rev8'));
  await settle();
  const datafile = await instance.getDatafile();
  expect(datafile.snapshotTag).toBe(realTag.rev8);
  expect(datafile.definitions).toEqual(body('rev8').definitions);
  expect(datafile.metrics.cacheStatus).toBe('HIT');

  // A second mismatch while nothing changed would loop; it must not.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(streamFetch).toHaveBeenCalledTimes(2);
});

it('does not loop when a withheld connection still gets a mismatching primed message', async () => {
  const first = stream();
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  const instance = client(held('rev8', {}, null));
  await settle();
  first.push(primedLine());
  await settle();
  expect(streamFetch).toHaveBeenCalledTimes(2);
  second.push(primedLine());
  await awaitFallback();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(streamFetch).toHaveBeenCalledTimes(2);
  expect((await instance.getDatafile()).snapshotTag).toBeUndefined();
});

it('keeps hints withheld across retries until a full snapshot is stored', async () => {
  const first = stream();
  const third = stream();
  const fourth = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(third.response)
    .mockResolvedValueOnce(fourth.response);
  const instance = client(held('rev8', {}, realTag.rev8Twin));
  await settle();
  first.push(primedLine());
  await vi.advanceTimersByTimeAsync(1_500);

  for (const call of [1, 2]) {
    expect(requestHeaders(call)['X-Revision']).toBeUndefined();
    expect(requestHeaders(call)['x-vercel-flags-snapshot-tag']).toBeUndefined();
    expect(requestHeaders(call)['x-vercel-flags-stream-capabilities']).toBe(
      'snapshot-tag-v2',
    );
  }
  third.push(fullMessage('rev8'));
  await settle();
  third.close();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(requestHeaders(3)['X-Revision']).toBe('8');
  expect(requestHeaders(3)['x-vercel-flags-snapshot-tag']).toBe(realTag.rev8);
  void instance;
  void fourth;
});

it('treats a granted primed message for another environment as a mismatch', async () => {
  const first = stream();
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  client(held('rev8'));
  await settle();
  first.push({ ...primedLine(), environment: 'preview' });
  await settle();
  expect(streamFetch).toHaveBeenCalledTimes(2);
  expect(requestHeaders(1)['X-Revision']).toBeUndefined();
});

it('keeps legacy identity recovery without the capability echo', async () => {
  const first = stream(false);
  const second = stream(false);
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  client(held('rev8'));
  await settle();
  first.push({
    type: 'primed',
    revision: 8,
    projectId: 'prj_other',
    environment: 'production',
  });
  await settle();
  expect(streamFetch).toHaveBeenCalledTimes(2);
  expect(requestHeaders(1)['X-Revision']).toBeUndefined();
  expect(requestHeaders(1)['x-vercel-flags-stream-capabilities']).toBe(
    'snapshot-tag-v2',
  );
});

it('accepts a same-revision twin with a new tag at an equal configUpdatedAt and changes the definitions', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8'));
  await settle();
  live.push(fullMessage('rev8Twin'));
  await settle();
  const datafile = await instance.getDatafile();
  expect(datafile.snapshotTag).toBe(realTag.rev8Twin);
  expect(datafile.definitions.checkout).toEqual({ variants: [false, true] });
});

it('does not regress an ahead client on older full messages or attach their tag', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8'));
  await settle();
  live.push(primedLine());
  await instance.initialize();
  live.push(fullMessage('rev7'));
  await settle();
  const datafile = await instance.getDatafile();
  expect(datafile.revision).toBe(8);
  expect(datafile.snapshotTag).toBe(realTag.rev8);
  expect(datafile.definitions).toEqual(body('rev8').definitions);
});

it('catches up from an older revision and replaces the tag with it', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev7'));
  await settle();
  live.push(fullMessage('rev8'));
  await settle();
  const datafile = await instance.getDatafile();
  expect(datafile.revision).toBe(8);
  expect(datafile.snapshotTag).toBe(realTag.rev8);
});

it('replaces data of another identity with its tag, even at an older revision', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8'));
  await settle();
  live.push(await changedFull('rev7', { projectId: 'prj_other' }));
  await settle();
  const datafile = await instance.getDatafile();
  expect(datafile.projectId).toBe('prj_other');
  expect(datafile.snapshotTag).toBe(
    await computeSnapshotTag(body('rev7', { projectId: 'prj_other' })),
  );
});

it('keeps supplied data tagless when it has no tag and never invents one', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8', {}, null));
  await settle();
  // Legacy server: full message without any tag for the same revision.
  live.push(fullMessage('rev8', null));
  await settle();
  expect((await instance.getDatafile()).snapshotTag).toBeUndefined();
});

it.each([
  'older timestamp',
  'lower untagged revision',
] as const)('keeps hints withheld and ignores pings after a rejected resync: %s', async (reason) => {
  const [first, resync, retry, next] = [
    stream(),
    stream(),
    stream(),
    stream(),
  ] as const;
  for (const connection of [first, resync, retry, next]) {
    streamFetch.mockResolvedValueOnce(connection.response);
  }
  const instance = client(held('rev8Twin'));
  let initialized = false;
  const init = Promise.resolve(instance.initialize()).then(() => {
    initialized = true;
  });
  first.push(primedLine());
  await settle();
  expect(streamFetch).toHaveBeenCalledTimes(2);

  const rejected =
    reason === 'older timestamp'
      ? await changedFull('rev8', {
          configUpdatedAt: Number(body('rev8').configUpdatedAt) - 1,
        })
      : fullMessage('rev7', null);
  resync.push(rejected, { type: 'ping' });
  await settle();
  expect(initialized).toBe(false);
  expect(streamFetch).toHaveBeenCalledTimes(2);
  resync.close();
  await vi.advanceTimersByTimeAsync(1_000);
  for (const call of [1, 2]) {
    expect(requestHeaders(call)['X-Revision']).toBeUndefined();
    expect(requestHeaders(call)['x-vercel-flags-snapshot-tag']).toBeUndefined();
  }
  retry.push(fullMessage('rev8'));
  await init;
  expect((await instance.getDatafile()).snapshotTag).toBe(realTag.rev8);
  retry.close();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(requestHeaders(3)['X-Revision']).toBe('8');
  expect(requestHeaders(3)['x-vercel-flags-snapshot-tag']).toBe(realTag.rev8);
  expect(dataFetch).not.toHaveBeenCalled();
});

it('does not refresh an established stream through a ping after a corrupt snapshot', async () => {
  const live = stream();
  const resync = stream();
  streamFetch
    .mockResolvedValueOnce(live.response)
    .mockResolvedValueOnce(resync.response);
  const instance = client(undefined);
  live.push(fullMessage('rev7'));
  await instance.initialize();
  const corrupt = fullMessage('rev8Twin', realTag.rev8);
  live.push(corrupt);
  await settle();
  const status = await cacheStatusAfterSilence(instance, () =>
    resync.push(corrupt, { type: 'ping' }),
  );
  expect(status).toBe('STALE');
  expect((await instance.getDatafile()).snapshotTag).toBe(realTag.rev7);
  expect(streamFetch).toHaveBeenCalledTimes(2);
  resync.push(fullMessage('rev8'));
  await settle();
  expect((await instance.getDatafile()).metrics.cacheStatus).toBe('HIT');
});

it('recomputes held contents on a granted primed even when the stored tag matches (nested mutation)', async () => {
  const first = stream();
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  const supplied = held('rev8');
  const instance = client(supplied);
  await settle();
  // The supplied object's nested contents are shared with the held data.
  (supplied.definitions as any).checkout.variants[0] = false;
  let initialized = false;
  const init = Promise.resolve(instance.initialize()).then(() => {
    initialized = true;
  });
  first.push(primedLine(), { type: 'ping' });
  await settle();
  expect(initialized).toBe(false);
  expect(streamFetch).toHaveBeenCalledTimes(2);
  expect(requestHeaders(1)['X-Revision']).toBeUndefined();
  expect(requestHeaders(1)['x-vercel-flags-snapshot-tag']).toBeUndefined();

  // The same revision, tag and timestamp heals the mutated contents.
  second.push(fullMessage('rev8'));
  await init;
  const datafile = await instance.getDatafile();
  expect(datafile.definitions).toEqual(body('rev8').definitions);
  expect(datafile.snapshotTag).toBe(realTag.rev8);
  expect(datafile.metrics.cacheStatus).toBe('HIT');
  expect(streamFetch).toHaveBeenCalledTimes(2);
});

it.each([
  true,
  false,
])('requests one clean snapshot after corruption and does not initialize until recovery (grant: %s)', async (granted) => {
  const first = stream(granted);
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  const instance = client(held('rev7'));
  let initialized = false;
  const init = Promise.resolve(instance.initialize()).then(() => {
    initialized = true;
  });
  const corrupt = fullMessage('rev8', realTag.rev8, {
    definitions: { changed: { variants: [1] } },
  });
  await settle();
  first.push(corrupt, { type: 'ping' });
  await settle();
  expect(streamFetch).toHaveBeenCalledTimes(2);
  expect(requestHeaders(1)['X-Revision']).toBeUndefined();
  expect(requestHeaders(1)['x-vercel-flags-snapshot-tag']).toBeUndefined();
  second.push(corrupt, { type: 'ping' });
  await settle();
  expect(initialized).toBe(false);
  expect(streamFetch).toHaveBeenCalledTimes(2);
  second.push(fullMessage('rev8'));
  await init;
  const datafile = await instance.getDatafile();
  expect(datafile.definitions).toEqual(body('rev8').definitions);
  expect(datafile.snapshotTag).toBe(realTag.rev8);
  expect(datafile.metrics.cacheStatus).toBe('HIT');
});

it('keeps legacy servers and untagged data working without hashing anything', async () => {
  const digest = vi.spyOn(crypto.subtle, 'digest');
  const live = stream(false);
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev7', {}, null));
  await settle();
  expect(requestHeaders(0)['x-vercel-flags-snapshot-tag']).toBeUndefined();
  live.push(fullMessage('rev8', null), { type: 'ping' });
  await settle();
  const datafile = await instance.getDatafile();
  expect(datafile.revision).toBe(8);
  expect(datafile.snapshotTag).toBeUndefined();
  expect(
    await cacheStatusAfterSilence(instance, () =>
      live.push({ ...primedLine(), snapshotTag: undefined }),
    ),
  ).toBe('HIT');
  expect(digest).not.toHaveBeenCalled();
});

it('treats a v1 tag and the old capability as legacy, never as v2', async () => {
  const digest = vi.spyOn(crypto.subtle, 'digest');
  const live = stream();
  streamFetch.mockResolvedValueOnce(
    new Response(live.response.body, {
      headers: { 'x-vercel-flags-stream-capabilities': 'snapshot-tag' },
    }),
  );
  const instance = client(undefined);
  const initial = instance.initialize();
  live.push(fullMessage('rev8', 'v1:4A4Zw3Q380YOhNM2kRp4IA'));
  await initial;
  expect((await instance.getDatafile()).snapshotTag).toBeUndefined();
  expect(digest).not.toHaveBeenCalled();
});

function bundledOnlyClient() {
  const instance = createClient('vf_server_review', {
    buildStep: false,
    vercel: false,
    disableMetrics: true,
    polling: false,
    stream: false,
    fetch: (input, init) => dataFetch(input, init),
  });
  clients.add(instance);
  return instance;
}

it('skips corrupt tagged bundled data instead of serving it with the tag stripped', async () => {
  vi.mocked(readBundledDefinitions).mockResolvedValue({
    definitions: held('rev7', {}, 'v2:AAAAAAAAAAAAAAAAAAAAAA'),
    state: 'ok',
  });
  dataFetch.mockImplementation(async () => Response.json(body('rev8')));
  const datafile = await bundledOnlyClient().getDatafile();
  expect(datafile.revision).toBe(8);
  expect(dataFetch).toHaveBeenCalledTimes(1);
});

it('serves verified tagged bundled data', async () => {
  vi.mocked(readBundledDefinitions).mockResolvedValue({
    definitions: held('rev7', {}, realTag.rev7),
    state: 'ok',
  });
  const datafile = await bundledOnlyClient().getDatafile();
  expect(datafile.revision).toBe(7);
  expect(datafile.snapshotTag).toBe(realTag.rev7);
  expect(dataFetch).not.toHaveBeenCalled();
});
