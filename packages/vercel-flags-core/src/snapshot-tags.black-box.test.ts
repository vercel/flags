import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fixture from './controller/__fixtures__/snapshot-tags.json';
import {
  type BundledDefinitions,
  createClient,
  type FlagsClient,
} from './index.default';
import { readBundledDefinitions } from './utils/read-bundled-definitions';

vi.mock('./utils/read-bundled-definitions', () => ({
  readBundledDefinitions: vi.fn(),
}));

type Snapshot = 'rev7' | 'rev8' | 'rev8Twin';

const now = 1_700_000_000_000;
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
  tag: string | null = fixture[name].tag,
): BundledDefinitions {
  return {
    ...body(name),
    digest: 'unused',
    ...(tag === null ? {} : { snapshotTag: tag }),
    ...overrides,
  } as BundledDefinitions;
}

function fullMessage(
  name: Snapshot,
  tag: unknown = fixture[name].tag,
  data: Record<string, unknown> = {},
) {
  return {
    type: 'datafile',
    ...(tag === null ? {} : { snapshotTag: tag }),
    data: body(name, data),
  };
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
        ? { 'x-vercel-flags-stream-capabilities': 'snapshot-tag' }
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
  await vi.advanceTimersByTimeAsync(0);
  return (await instance.getDatafile()).metrics.cacheStatus;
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
  expect(headers['x-vercel-flags-stream-capabilities']).toBe('snapshot-tag');
  expect(headers['X-Revision']).toBeUndefined();
  expect(headers['x-vercel-flags-snapshot-tag']).toBeUndefined();
  expect(datafile.snapshotTag).toBe(fixture.rev8.tag);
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
  expect(requestHeaders(1)['x-vercel-flags-snapshot-tag']).toBe(
    fixture.rev8.tag,
  );
  expect(requestHeaders(1)['x-vercel-flags-stream-capabilities']).toBe(
    'snapshot-tag',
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
  live.push(fullMessage('rev8', transport, { snapshotTag: fixture.rev7.tag }));
  await initial;
  const datafile = await instance.getDatafile();
  expect(datafile.snapshotTag).toBeUndefined();
  expect(datafile.revision).toBe(8);
});

it('trusts the transport tag of a full message without the capability echo', async () => {
  const live = stream(false);
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(undefined);
  const initial = instance.initialize();
  live.push(fullMessage('rev8'));
  await initial;
  expect((await instance.getDatafile()).snapshotTag).toBe(fixture.rev8.tag);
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
    row.tag && fixture[name].tag,
  );
  const instance = client(start);
  const initial = instance.initialize();
  await vi.advanceTimersByTimeAsync(0);

  const headers = requestHeaders(0);
  expect(headers['X-Revision']).toBe(String(row.xRevision));
  expect(headers['x-vercel-flags-snapshot-tag']).toBe(
    row.tag ? fixture[name].tag : undefined,
  );
  expect(headers['x-vercel-flags-stream-capabilities']).toBe('snapshot-tag');

  const primed = JSON.parse(fixture.primedLine);
  const { snapshotTag: _tag, ...untagged } = primed;
  if (row.first === 'primed') {
    live.push(primed);
  } else if (row.first === 'primedUntagged') {
    live.push(untagged);
  } else {
    live.push(fullMessage('rev8'));
  }
  await initial;
  await vi.advanceTimersByTimeAsync(0);
  const datafile = await instance.getDatafile();

  // No handshake outcome may reconnect or loop.
  expect(streamFetch).toHaveBeenCalledTimes(1);
  if (row.first === 'datafile') {
    expect(datafile.revision).toBe(8);
    expect(datafile.snapshotTag).toBe(fixture.rev8.tag);
    expect(datafile.definitions).toEqual(body('rev8').definitions);
  } else {
    // Primed messages never rewrite the held data.
    expect(datafile.revision).toBe(row.xRevision);
    expect(datafile.snapshotTag).toBe(row.tag ? fixture[name].tag : undefined);
  }
});

it('confirms a matching primed message with a tag and not a pod that is behind', async () => {
  const matching = stream();
  streamFetch.mockResolvedValueOnce(matching.response);
  const instance = client(held('rev8'));
  await vi.advanceTimersByTimeAsync(0);
  expect(
    await cacheStatusAfterSilence(instance, () =>
      matching.push(JSON.parse(fixture.primedLine)),
    ),
  ).toBe('HIT');
});

it('keeps newer data unconfirmed when the pod is behind, even after a ping', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8', { revision: 9 }, fixture.rev8Twin.tag));
  await vi.advanceTimersByTimeAsync(0);
  const status = await cacheStatusAfterSilence(instance, () =>
    live.push(JSON.parse(fixture.primedLine), { type: 'ping' }),
  );
  expect(status).toBe('STALE');
  const datafile = await instance.getDatafile();
  expect(datafile.revision).toBe(9);
  expect(datafile.snapshotTag).toBe(fixture.rev8Twin.tag);
  expect(streamFetch).toHaveBeenCalledTimes(1);
});

it('reconnects once without revision and tag after a granted primed with another tag, and never confirms through the same chunk', async () => {
  const first = stream();
  const second = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response);
  const instance = client(held('rev8', {}, fixture.rev8Twin.tag));
  await vi.advanceTimersByTimeAsync(0);

  const status = await cacheStatusAfterSilence(instance, () =>
    first.push(JSON.parse(fixture.primedLine), { type: 'ping' }),
  );
  expect(status).toBe('STALE');
  expect(streamFetch).toHaveBeenCalledTimes(2);
  const headers = requestHeaders(1);
  expect(headers['X-Revision']).toBeUndefined();
  expect(headers['x-vercel-flags-snapshot-tag']).toBeUndefined();
  expect(headers['x-vercel-flags-stream-capabilities']).toBe('snapshot-tag');

  // The twin correction arrives as a full snapshot, replacing the held body.
  second.push(fullMessage('rev8'));
  await vi.advanceTimersByTimeAsync(0);
  const datafile = await instance.getDatafile();
  expect(datafile.snapshotTag).toBe(fixture.rev8.tag);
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
  await vi.advanceTimersByTimeAsync(0);
  first.push(JSON.parse(fixture.primedLine));
  await vi.advanceTimersByTimeAsync(0);
  expect(streamFetch).toHaveBeenCalledTimes(2);
  second.push(JSON.parse(fixture.primedLine));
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
  const instance = client(held('rev8', {}, fixture.rev8Twin.tag));
  await vi.advanceTimersByTimeAsync(0);
  first.push(JSON.parse(fixture.primedLine));
  await vi.advanceTimersByTimeAsync(5_000);

  for (const call of [1, 2]) {
    expect(requestHeaders(call)['X-Revision']).toBeUndefined();
    expect(requestHeaders(call)['x-vercel-flags-snapshot-tag']).toBeUndefined();
    expect(requestHeaders(call)['x-vercel-flags-stream-capabilities']).toBe(
      'snapshot-tag',
    );
  }
  third.push(fullMessage('rev8'));
  await vi.advanceTimersByTimeAsync(0);
  third.close();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(requestHeaders(3)['X-Revision']).toBe('8');
  expect(requestHeaders(3)['x-vercel-flags-snapshot-tag']).toBe(
    fixture.rev8.tag,
  );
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
  await vi.advanceTimersByTimeAsync(0);
  first.push({ ...JSON.parse(fixture.primedLine), environment: 'preview' });
  await vi.advanceTimersByTimeAsync(0);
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
  await vi.advanceTimersByTimeAsync(0);
  first.push({
    type: 'primed',
    revision: 8,
    projectId: 'prj_other',
    environment: 'production',
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(streamFetch).toHaveBeenCalledTimes(2);
  expect(requestHeaders(1)['X-Revision']).toBeUndefined();
  expect(requestHeaders(1)['x-vercel-flags-stream-capabilities']).toBe(
    'snapshot-tag',
  );
});

it('accepts a same-revision twin with a new tag at an equal configUpdatedAt and changes the definitions', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8'));
  await vi.advanceTimersByTimeAsync(0);
  live.push(fullMessage('rev8Twin'));
  await vi.advanceTimersByTimeAsync(0);
  const datafile = await instance.getDatafile();
  expect(datafile.snapshotTag).toBe(fixture.rev8Twin.tag);
  expect(datafile.definitions.checkout).toEqual({ variants: [false, true] });
});

it('does not regress an ahead client on older full messages or attach their tag', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8'));
  await vi.advanceTimersByTimeAsync(0);
  live.push(fullMessage('rev7'));
  await vi.advanceTimersByTimeAsync(0);
  const datafile = await instance.getDatafile();
  expect(datafile.revision).toBe(8);
  expect(datafile.snapshotTag).toBe(fixture.rev8.tag);
  expect(datafile.definitions).toEqual(body('rev8').definitions);
});

it('catches up from an older revision and replaces the tag with it', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev7'));
  await vi.advanceTimersByTimeAsync(0);
  live.push(fullMessage('rev8'));
  await vi.advanceTimersByTimeAsync(0);
  const datafile = await instance.getDatafile();
  expect(datafile.revision).toBe(8);
  expect(datafile.snapshotTag).toBe(fixture.rev8.tag);
});

it('replaces data of another identity with its tag, even at an older revision', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8'));
  await vi.advanceTimersByTimeAsync(0);
  live.push(fullMessage('rev7', fixture.rev7.tag, { projectId: 'prj_other' }));
  await vi.advanceTimersByTimeAsync(0);
  const datafile = await instance.getDatafile();
  expect(datafile.projectId).toBe('prj_other');
  expect(datafile.snapshotTag).toBe(fixture.rev7.tag);
});

it('keeps supplied data tagless when it has no tag and never invents one', async () => {
  const live = stream();
  streamFetch.mockResolvedValueOnce(live.response);
  const instance = client(held('rev8', {}, null));
  await vi.advanceTimersByTimeAsync(0);
  // Legacy server: full message without any tag for the same revision.
  live.push(fullMessage('rev8', null));
  await vi.advanceTimersByTimeAsync(0);
  expect((await instance.getDatafile()).snapshotTag).toBeUndefined();
});

it('keeps hints withheld and unconfirmed when the full snapshot is rejected, until one is stored', async () => {
  const first = stream();
  const second = stream();
  const third = stream();
  const fourth = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response)
    .mockResolvedValueOnce(third.response)
    .mockResolvedValueOnce(fourth.response);
  // The held twin is newer than the full snapshot, which is therefore rejected.
  const newer = Number(body('rev8').configUpdatedAt) + 1_000;
  const instance = client(
    held('rev8', { configUpdatedAt: newer }, fixture.rev8Twin.tag),
  );
  await vi.advanceTimersByTimeAsync(0);
  first.push(JSON.parse(fixture.primedLine));
  await vi.advanceTimersByTimeAsync(0);
  expect(streamFetch).toHaveBeenCalledTimes(2);

  // Rejected full, then a ping: nothing may confirm the stale held data.
  const status = await cacheStatusAfterSilence(instance, () =>
    second.push(fullMessage('rev8'), { type: 'ping' }),
  );
  expect(status).toBe('STALE');
  expect((await instance.getDatafile()).snapshotTag).toBe(fixture.rev8Twin.tag);

  // Further connections stay withheld and do not reconnect-loop.
  second.close();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(streamFetch).toHaveBeenCalledTimes(3);
  expect(requestHeaders(2)['X-Revision']).toBeUndefined();
  expect(requestHeaders(2)['x-vercel-flags-snapshot-tag']).toBeUndefined();

  // A stored full snapshot restores the hints.
  third.push(
    fullMessage('rev8', fixture.rev8.tag, { configUpdatedAt: newer + 1 }),
  );
  await vi.advanceTimersByTimeAsync(0);
  third.close();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(requestHeaders(3)['X-Revision']).toBe('8');
  expect(requestHeaders(3)['x-vercel-flags-snapshot-tag']).toBe(
    fixture.rev8.tag,
  );
  expect(streamFetch).toHaveBeenCalledTimes(4);
  void fourth;
});

it('keeps hints withheld and unconfirmed when a lower untagged resync follows a mismatch and a ping', async () => {
  const first = stream();
  const second = stream();
  const third = stream();
  const fourth = stream();
  streamFetch
    .mockResolvedValueOnce(first.response)
    .mockResolvedValueOnce(second.response)
    .mockResolvedValueOnce(third.response)
    .mockResolvedValueOnce(fourth.response);
  const instance = client(held('rev8', {}, fixture.rev8Twin.tag));
  await vi.advanceTimersByTimeAsync(0);
  first.push(JSON.parse(fixture.primedLine));
  await vi.advanceTimersByTimeAsync(0);
  expect(streamFetch).toHaveBeenCalledTimes(2);

  const status = await cacheStatusAfterSilence(instance, () =>
    second.push(fullMessage('rev7', null), { type: 'ping' }),
  );
  expect(status).toBe('STALE');
  expect((await instance.getDatafile()).revision).toBe(8);

  second.close();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(streamFetch).toHaveBeenCalledTimes(3);
  expect(requestHeaders(2)['X-Revision']).toBeUndefined();
  expect(requestHeaders(2)['x-vercel-flags-snapshot-tag']).toBeUndefined();

  // Valid recovery: a stored full snapshot restores the hints.
  const newer = Number(body('rev8').configUpdatedAt) + 1_000;
  third.push(fullMessage('rev8', fixture.rev8.tag, { configUpdatedAt: newer }));
  await vi.advanceTimersByTimeAsync(0);
  third.close();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(requestHeaders(3)['X-Revision']).toBe('8');
  expect(requestHeaders(3)['x-vercel-flags-snapshot-tag']).toBe(
    fixture.rev8.tag,
  );
  void fourth;
});
