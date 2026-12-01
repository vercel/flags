/**
 * Black-box tests for evaluate() and bulkEvaluate() with an entities loader.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type BundledDefinitions,
  createClient,
  type FlagsClient,
} from './index.default';
import { internalReportValue } from './lib/report-value';
import { Comparator } from './types';
import { readBundledDefinitions } from './utils/read-bundled-definitions';

vi.mock('./utils/read-bundled-definitions', () => ({
  readBundledDefinitions: vi.fn(() =>
    Promise.resolve({ definitions: null, state: 'missing-file' }),
  ),
}));

vi.mock('./lib/report-value', () => ({
  internalReportValue: vi.fn(),
}));

type Entities = { user: { id: string } };

const sdkKey = 'vf_server_fake';
const fetchMock = vi.fn<typeof fetch>();
const clients = new Set<FlagsClient<Entities>>();

const definitions: BundledDefinitions['definitions'] = {
  paused: {
    environments: { production: 1 },
    variants: [false, true],
  },
  singleVariant: {
    environments: { production: { fallthrough: 1 } },
    variants: [false, true],
  },
  emptyTargets: {
    environments: {
      production: { targets: [{}, { user: { id: [] } }], fallthrough: 0 },
    },
    variants: [false, true],
  },
  targeted: {
    environments: {
      production: {
        targets: [{}, { user: { id: ['user_1'] } }],
        fallthrough: 0,
      },
    },
    variants: [false, true],
  },
  ruled: {
    environments: {
      production: {
        rules: [
          {
            conditions: [[['user', 'id'], Comparator.EQ, 'user_1']],
            outcome: 1,
          },
        ],
        fallthrough: 0,
      },
    },
    variants: [false, true],
  },
  split: {
    seed: 7,
    environments: {
      production: {
        fallthrough: {
          type: 'split',
          base: ['user', 'id'],
          weights: [0, 1],
          defaultVariant: 0,
        },
      },
    },
    variants: [false, true],
  },
  reusesPaused: {
    environments: { production: { reuse: 'preview' }, preview: 1 },
    variants: [false, true],
  },
  reusesTargeted: {
    environments: {
      production: { reuse: 'preview' },
      preview: { targets: [{}, { user: { id: ['user_1'] } }], fallthrough: 0 },
    },
    variants: [false, true],
  },
  pausedExperiment: {
    environments: { production: 1 },
    variants: ['control', 'treatment'],
    variantIds: ['control', 'treatment'],
    experiment: {
      id: 'exp_1',
      base: ['user', 'id'],
      weights: [0, 1],
      defaultVariant: 0,
      enrollmentSeed: 1,
    },
  },
};

function makeDatafile(): BundledDefinitions {
  return {
    definitions,
    segments: {},
    environment: 'production',
    projectId: 'prj_123',
    configUpdatedAt: 1,
    digest: 'abc',
    revision: 1,
  };
}

function makeClient(
  options: Parameters<typeof createClient<Entities>>[1] = {},
): FlagsClient<Entities> {
  const client = createClient<Entities>(sdkKey, {
    fetch: fetchMock,
    stream: false,
    polling: false,
    datafile: makeDatafile(),
    ...options,
  });
  clients.add(client);
  return client;
}

function loader() {
  return vi.fn(async (): Promise<Entities> => ({ user: { id: 'user_1' } }));
}

describe('lazy entities (black-box)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.mocked(readBundledDefinitions).mockClear();
    vi.mocked(internalReportValue).mockReset();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => new Response());
  });

  afterEach(async () => {
    for (const client of clients) {
      await client.shutdown();
    }
    clients.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('evaluate()', () => {
    it.each([
      ['paused', true, 'paused'],
      ['singleVariant', true, 'fallthrough'],
      ['emptyTargets', false, 'fallthrough'],
      ['reusesPaused', true, 'paused'],
    ])('does not load entities for %s', async (flagKey, value, reason) => {
      const client = makeClient();
      const loadEntities = loader();

      const result = await client.evaluate(flagKey, false, loadEntities);

      expect(result).toMatchObject({ value, reason });
      expect(loadEntities).not.toHaveBeenCalled();
      expect(internalReportValue).toHaveBeenCalledOnce();
    });

    it('does not load entities for a flag that is not defined', async () => {
      const client = makeClient();
      const loadEntities = loader();

      const result = await client.evaluate('missing', 'default', loadEntities);

      expect(result).toMatchObject({
        value: 'default',
        reason: 'error',
        errorCode: 'FLAG_NOT_FOUND',
      });
      expect(loadEntities).not.toHaveBeenCalled();
    });

    it.each([
      ['targeted', 'target_match'],
      ['ruled', 'rule_match'],
      ['split', 'fallthrough'],
      ['reusesTargeted', 'target_match'],
    ])('loads entities once for %s', async (flagKey, reason) => {
      const client = makeClient();
      const loadEntities = loader();

      const result = await client.evaluate(flagKey, false, loadEntities);

      expect(result).toMatchObject({ value: true, reason });
      expect(loadEntities).toHaveBeenCalledOnce();
      // The skipped evaluation without entities reports nothing.
      expect(internalReportValue).toHaveBeenCalledOnce();
      expect(internalReportValue).toHaveBeenCalledWith(flagKey, true, {
        originProjectId: 'prj_123',
        originProvider: 'vercel',
        reason,
        outcomeType: reason === 'fallthrough' ? 'split' : 'value',
      });
    });

    it('accepts a loader that returns the entities synchronously', async () => {
      const client = makeClient();
      const loadEntities = vi.fn(() => ({ user: { id: 'user_1' } }));

      const result = await client.evaluate('targeted', false, loadEntities);

      expect(result).toMatchObject({ value: true, reason: 'target_match' });
      expect(loadEntities).toHaveBeenCalledOnce();
    });

    it('loads entities for a paused flag that is linked to an experiment and reports the exposure with them', async () => {
      const reportExposures = vi.fn();
      const client = makeClient({
        experimental_reportExposures: reportExposures,
      });
      const loadEntities = loader();

      const result = await client.evaluate(
        'pausedExperiment',
        'control',
        loadEntities,
      );

      expect(result).toMatchObject({ value: 'treatment', reason: 'paused' });
      expect(loadEntities).toHaveBeenCalledOnce();
      expect(reportExposures).toHaveBeenCalledOnce();
      expect(reportExposures).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            flagKey: 'pausedExperiment',
            experimentId: 'exp_1',
            variantId: 'treatment',
          }),
        ],
        { user: { id: 'user_1' } },
      );
    });

    it('rejects when the loader rejects', async () => {
      const client = makeClient();
      const error = new Error('team read failed');

      await expect(
        client.evaluate('targeted', false, () => Promise.reject(error)),
      ).rejects.toBe(error);
    });

    it('does not load entities when no datafile can be read', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      fetchMock.mockImplementation(async (input) => {
        if (String(input).includes('/v1/datafile')) {
          throw new Error('network down');
        }
        return new Response();
      });
      const client = makeClient({ datafile: undefined, buildStep: true });
      const loadEntities = loader();

      const evaluation = client.evaluate('targeted', false, loadEntities);
      // Let the one-time fetch use up its retries.
      await vi.advanceTimersByTimeAsync(1_000);
      const result = await evaluation;

      expect(result).toMatchObject({ value: false, reason: 'error' });
      expect(loadEntities).not.toHaveBeenCalled();
      expect(errorSpy.mock.calls).toEqual([]);
    });

    it('evaluates a plain entities object as before', async () => {
      const client = makeClient();

      const result = await client.evaluate('targeted', false, {
        user: { id: 'user_1' },
      });

      expect(result).toMatchObject({ value: true, reason: 'target_match' });
    });
  });

  describe('bulkEvaluate()', () => {
    it('does not load entities when no flag can read them', async () => {
      const client = makeClient();
      const loadEntities = loader();

      const results = await client.bulkEvaluate(
        [
          { key: 'paused', defaultValue: false },
          { key: 'singleVariant', defaultValue: false },
          { key: 'missing', defaultValue: false },
        ],
        loadEntities,
      );

      expect(results).toMatchObject({
        paused: { value: true, reason: 'paused' },
        singleVariant: { value: true, reason: 'fallthrough' },
        missing: { value: false, errorCode: 'FLAG_NOT_FOUND' },
      });
      expect(loadEntities).not.toHaveBeenCalled();
      expect(internalReportValue).toHaveBeenCalledTimes(3);
    });

    it('loads entities once when one or more flags can read them', async () => {
      const client = makeClient();
      const loadEntities = loader();

      const results = await client.bulkEvaluate(
        [
          { key: 'paused', defaultValue: false },
          { key: 'targeted', defaultValue: false },
          { key: 'ruled', defaultValue: false },
          { key: 'missing', defaultValue: false },
        ],
        loadEntities,
      );

      expect(results).toMatchObject({
        paused: { value: true, reason: 'paused' },
        targeted: { value: true, reason: 'target_match' },
        ruled: { value: true, reason: 'rule_match' },
        missing: { value: false, errorCode: 'FLAG_NOT_FOUND' },
      });
      expect(loadEntities).toHaveBeenCalledOnce();
      // Each flag is reported once, including the flag that is not defined.
      expect(internalReportValue).toHaveBeenCalledTimes(4);
    });
  });
});
