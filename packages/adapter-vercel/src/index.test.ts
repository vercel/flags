import {
  type FlagsClient,
  flagsClient,
  resetDefaultFlagsClient,
} from '@vercel/flags-core';
import type { Adapter, Origin, ProviderData } from 'flags';
import { flag } from 'flags/next';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from 'vitest';
import {
  createVercelAdapter,
  getProviderData,
  resetDefaultVercelAdapter,
  vercelAdapter,
} from '.';

const mocks = vi.hoisted(() => {
  return {
    headers: vi.fn(),
    cookies: vi.fn(() => ({ get: vi.fn() })),
  };
});

vi.mock('next/headers', async (importOriginal) => {
  const mod = await importOriginal<typeof import('next/headers')>();
  return {
    ...mod,
    headers: mocks.headers,
    cookies: mocks.cookies,
  };
});

// Mock @vercel/functions
vi.mock('@vercel/functions', () => ({
  waitUntil: vi.fn(),
}));

const server = setupServer();

function createNdjsonStream(messages: object[]): ReadableStream {
  return new ReadableStream({
    async start(controller) {
      for (const message of messages) {
        controller.enqueue(
          new TextEncoder().encode(`${JSON.stringify(message)}\n`),
        );
      }
      controller.close();
    },
  });
}

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('createVercelAdapter', () => {
  let originalFlagsSecret: string | undefined;
  let originalFlags: string | undefined;

  beforeAll(() => {
    originalFlagsSecret = process.env.FLAGS_SECRET;
    originalFlags = process.env.FLAGS;
    process.env.FLAGS_SECRET = 'a'.repeat(32);
    process.env.FLAGS = 'vf_server_test_sdk_key';
  });

  afterAll(() => {
    process.env.FLAGS_SECRET = originalFlagsSecret;
    process.env.FLAGS = originalFlags;
  });

  beforeEach(() => {
    resetDefaultFlagsClient();
    resetDefaultVercelAdapter();
  });

  it('separates deferred evaluations and skips override reports', async () => {
    const evaluate = vi.fn().mockResolvedValue({ value: 'test' });
    const bulkEvaluate = vi.fn().mockResolvedValue({ a: { value: 'test' } });
    const factory = createVercelAdapter({
      evaluate,
      bulkEvaluate,
      experimental_reportOverride: vi.fn(),
      origin: flagsClient.origin,
    } as unknown as FlagsClient);
    const options = { experimental_exposureLogging: false };
    const adapter = factory(options);
    expect(adapter.adapterId).not.toBe(factory().adapterId);
    expect(adapter.adapterId).toBe(factory(options).adapterId);
    expect(adapter.experimental_reportOverride).toBeUndefined();
    const entities = { team: { id: 't' } };
    const request = {
      entities,
      headers: undefined as never,
      cookies: undefined as never,
    };
    await adapter.decide({ ...request, key: 'a' });
    expect(evaluate).toHaveBeenCalledWith('a', undefined, entities, options);
    const flags = [{ key: 'a' }];
    await adapter.bulkDecide!({ ...request, flags });
    expect(bulkEvaluate).toHaveBeenCalledWith(flags, entities, options);
  });

  it('returns a full definition', () => {
    const adapter = createVercelAdapter(flagsClient);

    const amended = adapter();
    expect(amended).toHaveProperty('decide');
    expect(amended).toHaveProperty('origin', {
      provider: 'vercel',
      sdkKey: 'vf_server_test_sdk_key',
    } satisfies Origin);
  });

  it('returns origin when created with sdkKey string', () => {
    const adapter = createVercelAdapter('vf_client_my_sdk_key');

    const amended = adapter();
    expect(amended).toHaveProperty('decide');
    expect(amended).toHaveProperty('origin', {
      provider: 'vercel',
      sdkKey: 'vf_client_my_sdk_key',
    } satisfies Origin);
  });

  it('returns origin when created with a connected projectId', () => {
    const adapter = createVercelAdapter({ projectId: 'prj_source' });

    expect(adapter()).toHaveProperty('origin', {
      provider: 'vercel',
      sdkKey: undefined,
      projectId: 'prj_source',
    } satisfies Origin);
  });

  it('rejects an invalid projectId', () => {
    expect(() => createVercelAdapter({ projectId: 'prj_a/b' })).toThrow(
      '@vercel/flags-core: Invalid projectId',
    );
  });

  it('forwards override observations to the flags client', async () => {
    const reportOverride = vi.fn();
    const fakeClient = {
      origin: { provider: 'vercel', sdkKey: 'vf_x' },
      experimental_reportOverride: reportOverride,
    } as unknown as typeof flagsClient;
    const adapter = createVercelAdapter(fakeClient)();
    const entities = { user: { key: 'user_1' } };

    await adapter.experimental_reportOverride?.({
      key: 'checkout',
      value: 'treatment',
      entities,
    });

    expect(reportOverride).toHaveBeenCalledWith({
      key: 'checkout',
      value: 'treatment',
      entities,
    });
  });

  it('does not expose override reporting when the flags client does not support it', () => {
    const fakeClient: FlagsClient = { ...flagsClient };
    delete fakeClient.experimental_reportOverride;

    const adapter = createVercelAdapter(fakeClient)();

    expect(adapter.experimental_reportOverride).toBeUndefined();
  });

  it('has correct types', () => {
    const adapter = createVercelAdapter(flagsClient);
    type SampleValue = boolean;
    type SampleEvaluationContext = { user: { id: string } };
    const instance = adapter<SampleValue, SampleEvaluationContext>();
    expectTypeOf(instance).toEqualTypeOf<
      Adapter<SampleValue, SampleEvaluationContext>
    >();
    expectTypeOf(instance.decide)
      .parameter(0)
      .toHaveProperty('entities')
      .toEqualTypeOf<SampleEvaluationContext | undefined>();
  });

  describe('adapterId', () => {
    it('shares one adapterId across all adapters from the same factory call', () => {
      const adapter = createVercelAdapter(flagsClient);
      const a = adapter();
      const b = adapter();
      expect(a).toBe(b);
      expect(a.adapterId).toBeDefined();
      expect(a.adapterId).toBe(b.adapterId);
    });

    it('uses different adapterIds across separate factory calls', () => {
      const adapterA = createVercelAdapter('vf_client_key_a');
      const adapterB = createVercelAdapter('vf_client_key_b');
      expect(adapterA().adapterId).not.toBe(adapterB().adapterId);
    });
  });

  describe('bulkDecide', () => {
    it('forwards to flagsClient.bulkEvaluate with mapped flags and entities', async () => {
      const bulkEvaluateMock = vi
        .fn()
        .mockResolvedValue({ a: { value: 'x' }, b: { value: 'y' } });
      const fakeClient = {
        origin: { provider: 'vercel', sdkKey: 'vf_x' },
        bulkEvaluate: bulkEvaluateMock,
      } as unknown as typeof flagsClient;

      const adapter = createVercelAdapter(fakeClient)();
      const result = await adapter.bulkDecide!({
        flags: [{ key: 'a', defaultValue: 'da' }, { key: 'b' }],
        entities: { user: { id: 'u1' } } as any,
        headers: undefined as any,
        cookies: undefined as any,
      });

      expect(bulkEvaluateMock).toHaveBeenCalledTimes(1);
      expect(bulkEvaluateMock).toHaveBeenCalledWith(
        [
          { key: 'a', defaultValue: 'da' },
          { key: 'b', defaultValue: undefined },
        ],
        { user: { id: 'u1' } },
      );
      expect(result).toEqual({ a: 'x', b: 'y' });
    });

    it('omits keys whose EvaluationResult.value is undefined', async () => {
      const fakeClient = {
        origin: { provider: 'vercel', sdkKey: 'vf_x' },
        bulkEvaluate: vi.fn().mockResolvedValue({
          a: { value: 'ok' },
          b: { value: undefined, reason: 'error', errorMessage: 'nope' },
        }),
      } as unknown as typeof flagsClient;

      const adapter = createVercelAdapter(fakeClient)();
      const result = await adapter.bulkDecide!({
        flags: [{ key: 'a' }, { key: 'b' }],
        headers: undefined as any,
        cookies: undefined as any,
      });
      expect(result).toEqual({ a: 'ok' });
      expect('b' in result).toBe(false);
    });
  });
});

describe('when used with getProviderData', () => {
  let originalFlags: string | undefined;

  beforeAll(() => {
    originalFlags = process.env.FLAGS;
    process.env.FLAGS = 'vf_server_test_sdk_key';
  });

  afterAll(() => {
    process.env.FLAGS = originalFlags;
  });

  beforeEach(() => {
    resetDefaultFlagsClient();
    resetDefaultVercelAdapter();

    // Mock the datafile endpoint for getDatafile
    server.use(
      http.get('https://flags.vercel.com/v1/datafile', () => {
        return HttpResponse.json({
          projectId: 'prj_xxx',
          definitions: {},
          segments: {},
        });
      }),
    );
  });

  it('returns data', async () => {
    const testFlag = flag({
      key: 'test-flag',
      adapter: vercelAdapter(),
    });

    const providerData = await getProviderData({ testFlag });

    expect(providerData).toEqual({
      definitions: {
        'test-flag': {
          declaredInCode: true,
          description: undefined,
          defaultValue: undefined,
          options: undefined,
          origin: {
            provider: 'vercel',
            projectId: 'prj_xxx',
          },
        },
      },
      hints: [],
    } satisfies ProviderData);
  });

  it('uses the project named by the origin without fetching', async () => {
    const datafileRequests = vi.fn();
    server.use(
      http.get('https://flags.vercel.com/v1/datafile', () => {
        datafileRequests();
        return HttpResponse.json({
          projectId: 'prj_xxx',
          definitions: {},
          segments: {},
        });
      }),
    );

    const connectedClient = {
      origin: { provider: 'vercel', projectId: 'prj_source' },
    } as unknown as FlagsClient;
    const testFlag = flag({
      key: 'test-flag',
      adapter: createVercelAdapter(connectedClient)(),
    });

    const providerData = await getProviderData({ testFlag });

    expect(datafileRequests).not.toHaveBeenCalled();
    expect(providerData.definitions['test-flag']?.origin).toEqual({
      provider: 'vercel',
      projectId: 'prj_source',
    });
  });

  describe('when the project has no datafile yet', () => {
    const env = ['VERCEL_PROJECT_ID', 'VERCEL_OIDC_TOKEN'] as const;
    let originalEnv: Record<string, string | undefined>;

    // Like the token of `vercel env pull`, which names the project
    function oidcToken(claims: object): string {
      const encode = (value: object) =>
        Buffer.from(JSON.stringify(value)).toString('base64url');
      const exp = Math.floor(Date.now() / 1000) + 3600;
      return `${encode({ alg: 'RS256' })}.${encode({ exp, ...claims })}.signature`;
    }

    beforeEach(() => {
      originalEnv = Object.fromEntries(env.map((k) => [k, process.env[k]]));
      // Locally there is no VERCEL_PROJECT_ID
      delete process.env.VERCEL_PROJECT_ID;
      // Vercel Flags is not activated for the project
      server.use(
        http.get('https://flags.vercel.com/v1/datafile', () =>
          HttpResponse.json({ error: 'not found' }, { status: 404 }),
        ),
      );
    });

    afterEach(() => {
      for (const k of env) {
        if (originalEnv[k] === undefined) delete process.env[k];
        else process.env[k] = originalEnv[k];
      }
    });

    it('falls back to the project of the OIDC token', async () => {
      process.env.VERCEL_OIDC_TOKEN = oidcToken({ project_id: 'prj_local' });
      const testFlag = flag({
        key: 'test-flag',
        adapter: createVercelAdapter()(),
      });

      const providerData = await getProviderData({ testFlag });

      expect(providerData.definitions['test-flag']?.origin).toEqual({
        provider: 'vercel',
        projectId: 'prj_local',
      });
    });

    it('throws when the OIDC token names no project', async () => {
      process.env.VERCEL_OIDC_TOKEN = oidcToken({});
      const testFlag = flag({
        key: 'test-flag',
        adapter: createVercelAdapter()(),
      });

      await expect(getProviderData({ testFlag })).rejects.toThrow();
    });

    it('does not fall back for an SDK key', async () => {
      // An SDK key can belong to another project than the OIDC token
      process.env.VERCEL_OIDC_TOKEN = oidcToken({ project_id: 'prj_local' });
      // Another key than in the tests above, so that its client has no data
      const testFlag = flag({
        key: 'test-flag',
        adapter: createVercelAdapter('vf_server_inactive_sdk_key')(),
      });

      await expect(getProviderData({ testFlag })).rejects.toThrow();
    });
  });
});

describe('vercelAdapter', () => {
  let originalFlagsSecret: string | undefined;
  let originalFlags: string | undefined;

  beforeEach(() => {
    originalFlagsSecret = process.env.FLAGS_SECRET;
    originalFlags = process.env.FLAGS;
    process.env.FLAGS_SECRET = 'a'.repeat(32);
    process.env.FLAGS = 'vf_server_test_sdk_key';

    resetDefaultFlagsClient();
    resetDefaultVercelAdapter();
  });

  afterEach(() => {
    process.env.FLAGS_SECRET = originalFlagsSecret;
    process.env.FLAGS = originalFlags;
  });

  // Skipped: Next.js 16+ has stricter request scope checking for headers()
  // that cannot be easily mocked in unit tests. The adapter functionality
  // is tested through integration tests instead.
  it.skip('resolves when called', async () => {
    mocks.headers.mockReturnValueOnce(new Headers());

    const definitions = {
      projectId: 'test-project',
      definitions: {
        'test-flag': {
          variantIds: undefined,
          environments: { production: 0 },
          variants: [true],
          seed: undefined,
        },
      },
      segments: {},
    };

    server.use(
      http.get('https://flags.vercel.com/v1/stream', () => {
        return new HttpResponse(
          createNdjsonStream([{ type: 'datafile', data: definitions }]),
          { headers: { 'Content-Type': 'application/x-ndjson' } },
        );
      }),
    );

    const testFlag = flag({ key: 'test-flag', adapter: vercelAdapter() });
    await expect(testFlag()).resolves.toEqual(true);
  });

  describe('origin', () => {
    it('sets vercel origin when using default adapter', () => {
      const testFlag = flag({ key: 'test-flag', adapter: vercelAdapter() });
      expect(testFlag.origin).toEqual({
        provider: 'vercel',
        sdkKey: 'vf_server_test_sdk_key',
      } satisfies Origin);
    });

    it('sets vercel origin when using adapter created with sdkKey', () => {
      const adapter = createVercelAdapter('vf_client_my_sdk_key');
      const testFlag = flag({ key: 'test-flag', adapter: adapter() });
      expect(testFlag.origin).toEqual({
        provider: 'vercel',
        sdkKey: 'vf_client_my_sdk_key',
      } satisfies Origin);
    });
  });
});
