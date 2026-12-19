import { StandardResolutionReasons } from '@openfeature/server-sdk';
import { describe, expect, it, vi } from 'vitest';
import * as fns from './controller-fns';
import { createCreateRawClient } from './create-raw-client';
import { VercelProvider } from './openfeature.default';
import type {
  ControllerInterface,
  Datafile,
  FlagsClient,
  Packed,
} from './types';

function createStaticController(opts: {
  data: Packed.Data;
  projectId: string;
  environment: string;
}): ControllerInterface {
  const datafile: Datafile = {
    ...opts.data,
    projectId: opts.projectId,
    environment: opts.environment,
    metrics: {
      readMs: 0,
      source: 'in-memory',
      cacheStatus: 'HIT',
      connectionState: 'connected',
      mode: 'streaming',
    },
  };
  return {
    initialize: () => Promise.resolve(),
    read: () => Promise.resolve(datafile),
    getDatafile: () => Promise.resolve(datafile),
    shutdown: () => {},
  };
}

const createRawClient = createCreateRawClient(fns);

describe('VercelProvider', () => {
  describe('the extensions for the Flags SDK', () => {
    it('turns off the report of values of the Flags SDK, because the client reports them', () => {
      const controller = createStaticController({
        data: { definitions: {}, segments: {} },
        projectId: 'test',
        environment: 'production',
      });
      const provider = new VercelProvider(createRawClient({ controller }));

      expect(provider.config).toEqual({ reportValue: false });
    });

    it('gives an override of the Flags SDK to the client, with the context as entities', async () => {
      const experimental_reportOverride = vi.fn(async () => {});
      const client = {
        experimental_reportOverride,
      } as unknown as ConstructorParameters<typeof VercelProvider>[0];
      const provider = new VercelProvider(client as never);

      await provider.experimental_reportOverride({
        key: 'show-banner',
        value: true,
        context: { targetingKey: 'user-1' },
      });

      expect(experimental_reportOverride).toHaveBeenCalledWith({
        key: 'show-banner',
        value: true,
        entities: { targetingKey: 'user-1' },
      });
    });

    it('does nothing for an override when the client can not report it', async () => {
      const provider = new VercelProvider({} as never);
      await expect(
        provider.experimental_reportOverride({
          key: 'a',
          value: true,
          context: {},
        }),
      ).resolves.toBeUndefined();
    });
  });

  it('includes the experiment assignment reason with and without provider options', async () => {
    const evaluate = vi.fn(async () => ({
      value: 'control',
      reason: StandardResolutionReasons.STATIC,
      experiment: { assignmentReason: 'experiment' },
    }));
    const provider = new VercelProvider({ evaluate } as unknown as FlagsClient);
    const details = await provider.resolveObjectEvaluation(
      'steps',
      null,
      {},
      undefined,
      {
        experimental_exposureLogging: false,
      },
    );
    expect(details.flagMetadata).toEqual({
      'vercel.assignmentReason': 'experiment',
    });
    expect(evaluate).toHaveBeenCalledWith(
      'steps',
      null,
      {},
      { experimental_exposureLogging: false },
    );
    const plain = await provider.resolveStringEvaluation(
      'steps',
      'control',
      {},
    );
    expect(plain.flagMetadata).toEqual(details.flagMetadata);
  });

  it('defers only the selected flags on a shared provider, including overrides', async () => {
    const evaluate = vi.fn(async (_key, value) => ({ value }));
    const experimental_reportOverride = vi.fn();
    const providerOptions = { experimental_exposureLogging: false };
    const client = {
      evaluate,
      experimental_reportOverride,
    } as unknown as FlagsClient;
    const provider = new VercelProvider(client);
    const context = { targetingKey: 'team' };
    await provider.resolveBooleanEvaluation(
      'a',
      true,
      context,
      undefined,
      providerOptions,
    );
    await provider.resolveStringEvaluation(
      'b',
      'test',
      context,
      undefined,
      providerOptions,
    );
    await provider.resolveNumberEvaluation(
      'c',
      1,
      context,
      undefined,
      providerOptions,
    );
    await provider.resolveObjectEvaluation(
      'd',
      {},
      context,
      undefined,
      providerOptions,
    );
    await provider.resolveBooleanEvaluation('automatic', false, context);
    expect(evaluate.mock.calls).toEqual([
      ['a', true, context, providerOptions],
      ['b', 'test', context, providerOptions],
      ['c', 1, context, providerOptions],
      ['d', {}, context, providerOptions],
      ['automatic', false, context, undefined],
    ]);
    await provider.experimental_reportOverride({
      key: 'a',
      value: false,
      context,
      providerOptions,
    });
    await provider.experimental_reportOverride({
      key: 'automatic',
      value: true,
      context,
    });
    expect(experimental_reportOverride).toHaveBeenCalledOnce();
    expect(experimental_reportOverride).toHaveBeenCalledWith({
      key: 'automatic',
      value: true,
      entities: context,
    });
  });

  describe('constructor', () => {
    it('should accept a FlagsClient', () => {
      const controller = createStaticController({
        data: { definitions: {}, segments: {} },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      expect(provider.metadata.name).toBe('vercel-nodejs-provider');
      expect(provider.runsOn).toBe('server');
    });

    it('should accept a connection string', () => {
      const connectionString =
        'flags:edgeConfigId=test&edgeConfigToken=test&sdkKey=vf_server_test_key';
      const provider = new VercelProvider(connectionString);

      expect(provider.metadata.name).toBe('vercel-nodejs-provider');
      expect(provider.runsOn).toBe('server');
    });
  });

  describe('resolveBooleanEvaluation', () => {
    it('should resolve a boolean flag', async () => {
      const controller = createStaticController({
        data: {
          definitions: {
            'boolean-flag': {
              environments: { production: 0 },
              variants: [true],
            } as Packed.FlagDefinition,
          },
          segments: {},
        },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveBooleanEvaluation(
        'boolean-flag',
        false,
        {},
      );

      expect(result.value).toBe(true);
      expect(result.reason).toBe(StandardResolutionReasons.STATIC);
    });

    it('should return default value when flag is not found', async () => {
      const controller = createStaticController({
        data: { definitions: {}, segments: {} },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveBooleanEvaluation(
        'nonexistent-flag',
        false,
        {},
      );

      expect(result.value).toBe(false);
      expect(result.reason).toBe(StandardResolutionReasons.ERROR);
      expect(result.errorMessage).toContain('Definition not found');
    });

    it('should use fallthrough outcome for active flags', async () => {
      const controller = createStaticController({
        data: {
          definitions: {
            'active-flag': {
              environments: {
                production: {
                  fallthrough: 1,
                },
              },
              variants: [false, true],
            } as Packed.FlagDefinition,
          },
          segments: {},
        },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveBooleanEvaluation(
        'active-flag',
        false,
        {},
      );

      expect(result.value).toBe(true);
      expect(result.reason).toBe(StandardResolutionReasons.DEFAULT);
    });
  });

  describe('resolveStringEvaluation', () => {
    it('should resolve a string flag', async () => {
      const controller = createStaticController({
        data: {
          definitions: {
            'string-flag': {
              environments: { production: 0 },
              variants: ['variant-a'],
            } as Packed.FlagDefinition,
          },
          segments: {},
        },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveStringEvaluation(
        'string-flag',
        'default',
        {},
      );

      expect(result.value).toBe('variant-a');
      expect(result).not.toHaveProperty('flagMetadata');
      expect(result.reason).toBe(StandardResolutionReasons.STATIC);
    });

    it('should return default value when flag is not found', async () => {
      const controller = createStaticController({
        data: { definitions: {}, segments: {} },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveStringEvaluation(
        'nonexistent-flag',
        'default',
        {},
      );

      expect(result.value).toBe('default');
      expect(result.reason).toBe(StandardResolutionReasons.ERROR);
      expect(result.errorMessage).toContain('Definition not found');
    });
  });

  describe('resolveNumberEvaluation', () => {
    it('should resolve a number flag', async () => {
      const controller = createStaticController({
        data: {
          definitions: {
            'number-flag': {
              environments: { production: 0 },
              variants: [42],
            } as Packed.FlagDefinition,
          },
          segments: {},
        },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveNumberEvaluation(
        'number-flag',
        0,
        {},
      );

      expect(result.value).toBe(42);
      expect(result.reason).toBe(StandardResolutionReasons.STATIC);
    });

    it('should return default value when flag is not found', async () => {
      const controller = createStaticController({
        data: { definitions: {}, segments: {} },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveNumberEvaluation(
        'nonexistent-flag',
        100,
        {},
      );

      expect(result.value).toBe(100);
      expect(result.reason).toBe(StandardResolutionReasons.ERROR);
      expect(result.errorMessage).toContain('Definition not found');
    });
  });

  describe('resolveObjectEvaluation', () => {
    it('should resolve an object flag', async () => {
      const controller = createStaticController({
        data: {
          definitions: {
            'object-flag': {
              environments: { production: 0 },
              variants: ['value'],
            } as Packed.FlagDefinition,
          },
          segments: {},
        },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveObjectEvaluation(
        'object-flag',
        {},
        {},
      );

      expect(result.value).toEqual('value');
      expect(result.reason).toBe(StandardResolutionReasons.STATIC);
    });

    it('should return default value when flag is not found', async () => {
      const controller = createStaticController({
        data: { definitions: {}, segments: {} },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveObjectEvaluation(
        'nonexistent-flag',
        { default: true },
        {},
      );

      expect(result.value).toEqual({ default: true });
      expect(result.reason).toBe(StandardResolutionReasons.ERROR);
      expect(result.errorMessage).toContain('Definition not found');
    });
  });

  describe('initialize', () => {
    it('should initialize without errors', async () => {
      const controller = createStaticController({
        data: { definitions: {}, segments: {} },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      await expect(provider.initialize()).resolves.toBeUndefined();
    });
  });

  describe('onClose', () => {
    it('should close without errors', async () => {
      const controller = createStaticController({
        data: { definitions: {}, segments: {} },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      await expect(provider.onClose()).resolves.toBeUndefined();
    });
  });

  describe('context passing', () => {
    it('should pass evaluation context to the client', async () => {
      const controller = createStaticController({
        data: {
          definitions: {
            'context-flag': {
              environments: {
                production: {
                  targets: [{}, { user: { id: ['user-123'] } }],
                  fallthrough: 0,
                },
              },
              variants: ['variant-a', 'variant-b'],
            } as Packed.FlagDefinition,
          },
          segments: {},
        },
        projectId: 'test',
        environment: 'production',
      });
      const client = createRawClient({ controller });
      const provider = new VercelProvider(client);

      const result = await provider.resolveStringEvaluation(
        'context-flag',
        'default',
        { user: { id: 'user-123' } },
      );

      expect(result.value).toBe('variant-b');
      expect(result.reason).toBe(StandardResolutionReasons.TARGETING_MATCH);
    });
  });
});

it('passes individual defaults and exposure settings in one client call', async () => {
  const bulkEvaluate = vi.fn().mockResolvedValue({
    a: { value: true, reason: 'fallthrough' },
    b: { value: 'bad', reason: 'fallthrough' },
  });
  const provider = new VercelProvider({
    bulkEvaluate,
  } as unknown as FlagsClient);
  const options = { experimental_exposureLogging: false };
  const results = await provider.experimental_resolveBulkEvaluation(
    [
      {
        key: 'a',
        type: 'boolean',
        defaultValue: false,
        providerOptions: options,
      },
      { key: 'b', type: 'number', defaultValue: 7 },
    ],
    { targetingKey: 'user' },
  );
  expect(bulkEvaluate).toHaveBeenCalledOnce();
  expect(bulkEvaluate).toHaveBeenCalledWith(
    [
      { key: 'a', defaultValue: false, options },
      { key: 'b', defaultValue: 7 },
    ],
    { targetingKey: 'user' },
  );
  expect(results[0]?.value).toBe(true);
  expect(results[1]).toMatchObject({ value: 7, errorCode: 'TYPE_MISMATCH' });
});
