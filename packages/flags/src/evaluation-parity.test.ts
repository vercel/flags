import { trace } from '@opentelemetry/api';
import {
  createClient,
  type experimental_Exposure,
  type Packed,
} from '@vercel/flags-core';
import { VercelProvider } from '@vercel/flags-core/openfeature';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { providerWith } from './__fixtures__/provider';
import { evaluate, getEvaluatedFlagValues } from './evaluate';
import { flag } from './flag';
import type { Flag } from './flag-types';
import { encryptOverrides } from './lib/crypto';
import type { EvaluationContext } from './provider-types';
import { runtime } from './runtime';
import { defineSource } from './source';
import type { JsonValue } from './types';

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';
const modes = ['sequential', 'concurrent', 'array', 'record'] as const;
type Mode = (typeof modes)[number];

async function read(
  mode: Mode,
  flags: Flag<JsonValue>[],
  ignoreOverrides = false,
) {
  const options = { ignoreOverrides };
  switch (mode) {
    case 'sequential': {
      const values = [];
      for (const f of flags) {
        values.push(await f(options));
      }
      return values;
    }
    case 'concurrent':
      return Promise.all(flags.map((f) => f(options)));
    case 'array':
      return evaluate(flags, options);
    case 'record': {
      // Different names for repeated reads of the same flag.
      const entries = flags.map((f, i) => [`slot-${i}`, f] as const);
      const result = await evaluate(Object.fromEntries(entries), options);
      return entries.map(([name]) => result[name]);
    }
  }
}

async function compareWithSequential<T>(run: (mode: Mode) => Promise<T>) {
  const reference = await run('sequential');
  for (const mode of modes.slice(1)) {
    expect(await run(mode), mode).toEqual(reference);
  }
}

function bulkProvider(decide: Parameters<typeof providerWith>[0]) {
  const bulk = vi.fn(
    (items: readonly { key: string }[], ctx: EvaluationContext) =>
      items.map(({ key }) => ({ value: decide(key, ctx), reason: 'STATIC' })),
  );
  const provider = providerWith(decide, {
    experimental_resolveBulkEvaluation: bulk,
  });
  function evaluatedKeys() {
    return [
      ...provider.resolve.mock.calls.map(([key]) => key),
      ...bulk.mock.calls.flatMap(([items]) => items.map((item) => item.key)),
    ].sort();
  }
  return { provider, bulk, evaluatedKeys };
}

// Replay the same order and duplicates on all four paths, including in CI.
function shuffledReads(flags: Flag<JsonValue>[], seed: number) {
  function index(length: number) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * length);
  }
  const repeats = 1 + index(5);
  for (let i = 0; i < repeats; i++) {
    flags.push(flags[index(flags.length)]!);
  }
  for (let i = flags.length - 1; i > 0; i--) {
    const j = index(i + 1);
    [flags[i], flags[j]] = [flags[j]!, flags[i]!];
  }
  return flags;
}

function request(cookie = '') {
  return new Request('https://shop.example/', { headers: { cookie } });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each([false, true])('evaluation parity (tracing: %s)', (tracing) => {
  function instrument() {
    const emit = vi.fn();
    if (tracing) {
      vi.stubGlobal(
        Symbol.for('flags:global-trace'),
        trace.getTracerProvider(),
      );
      vi.stubGlobal(Symbol.for('flags:global-logger'), { emit });
    }
    return emit;
  }

  const cases = ['alice', 'bob']
    .flatMap((user) =>
      [false, true].flatMap((invalid) =>
        [undefined, true, false, 'invalid'].map((override) => ({
          user,
          invalid,
          override,
        })),
      ),
    )
    .map((input, i) => ({ ...input, seed: (i + 1) * 7919 }));

  it.each(
    cases,
  )('matches sequential reads for $user, invalid schema value: $invalid, override: $override', async ({
    user,
    invalid,
    override,
    seed,
  }) => {
    const emit = instrument();
    const reportValue = vi.fn();
    vi.stubGlobal(Symbol.for('@vercel/request-context'), {
      get: () => ({ flags: { reportValue } }),
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cookie =
      override === undefined
        ? ''
        : `flag-overrides=${await encryptOverrides({ banner: override }, secret)}`;
    const context = { targetingKey: user };
    const decide = (key: string, ctx: EvaluationContext) => {
      if (key === 'ids') {
        return invalid ? [0] : [ctx.targetingKey];
      }
      return ctx.targetingKey === 'alice';
    };
    const { provider, bulk, evaluatedKeys } = bulkProvider(decide);
    const source = defineSource({
      provider,
      getEvaluationContext: () => context,
    });
    const banner = flag<boolean>({
      key: 'banner',
      source,
      options: [false, true],
      additionalOptions: false,
    });
    const ids = flag<string[]>({
      key: 'ids',
      source,
      type: 'json',
      schema: { type: 'array', items: { type: 'string' } },
      defaultValue: [],
    });
    const other = flag<boolean>({ key: 'other', source });
    const flags = shuffledReads([ids, banner, other], seed);
    await compareWithSequential(async (mode) => {
      vi.clearAllMocks();
      const result = await runtime.onInvoke(
        request(cookie),
        async () => {
          const values = await read(mode, flags);
          const displayed = await getEvaluatedFlagValues();
          const direct = await read(mode, flags, true);
          expect(await getEvaluatedFlagValues()).toEqual(displayed);
          expect(await read(mode, flags)).toEqual(values);
          expect(await read(mode, flags, true)).toEqual(direct);
          return {
            values,
            direct,
            displayed,
            reports: reportValue.mock.calls
              .map(([key, value]) => [key, value])
              .sort(),
            logs: emit.mock.calls
              .map(([event]) => event.attributes)
              .sort((a, b) =>
                a['feature_flag.key'].localeCompare(b['feature_flag.key']),
              ),
          };
        },
        { secret },
      );
      // An invalid override can use a separate provider call. Compare
      // the evaluated keys, not the number of batches.
      const expectedKeys = ['banner', 'ids', 'ids', 'other', 'other'];
      if (typeof override !== 'boolean') {
        expectedKeys.push('banner');
      }
      expect(evaluatedKeys(), mode).toEqual(expectedKeys.sort());
      expect(
        bulk.mock.calls.some(([items]) => items.length > 1),
        mode,
      ).toBe(mode !== 'sequential');
      expect(result.reports, mode).toHaveLength(3);
      expect(result.logs, mode).toHaveLength(tracing ? 4 * flags.length : 0);
      expect(result.displayed, mode).toEqual({
        banner: typeof override === 'boolean' ? override : user === 'alice',
        ids: invalid ? [] : [user],
        other: user === 'alice',
      });
      return result;
    });
  });

  it.each(
    modes,
  )('%s: isolates an error without a default and retains the successful value', async (mode) => {
    instrument();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const decide = (key: string) => (key === 'bad' ? 'wrong type' : true);
    const { provider, bulk } = bulkProvider(decide);
    const source = defineSource({ provider });
    const good = flag<boolean>({ key: 'good', source });
    const bad = flag<boolean>({ key: 'bad', source });
    await runtime.onInvoke(request(), async () => {
      await expect(read(mode, [good, bad])).rejects.toMatchObject({
        flagKey: 'bad',
        code: 'TYPE_MISMATCH',
      });
      await expect(bad()).rejects.toMatchObject({
        flagKey: 'bad',
        code: 'TYPE_MISMATCH',
      });
      expect(await good()).toBe(true);
      expect(await getEvaluatedFlagValues()).toEqual({ good: true });
    });
    expect(bulk).toHaveBeenCalledTimes(mode === 'sequential' ? 0 : 1);
  });

  it('preserves Vercel targeting, rollout assignments and exposures across requests', async () => {
    instrument();
    const exposures: experimental_Exposure[] = [];
    const experiment: Packed.FlagDefinition = {
      seed: 101,
      environments: { production: { fallthrough: { type: 'experiment' } } },
      variants: ['control', 'treatment'],
      variantIds: ['control', 'treatment'],
      experiment: {
        id: 'exp',
        base: ['user', 'key'],
        weights: [1, 1],
        defaultVariant: 0,
        enrollmentSeed: 101,
      },
    };
    const client = createClient('vf_server_test', {
      stream: false,
      polling: false,
      disableMetrics: true,
      experimental_reportExposures(events) {
        exposures.push(...events);
      },
      datafile: {
        environment: 'production',
        projectId: 'prj_test',
        segments: { beta: { include: { user: { key: ['user-1'] } } } },
        definitions: {
          targeted: {
            variants: [false, true],
            environments: {
              production: {
                targets: [{}, { user: { key: ['user-0'] } }],
                rules: [
                  {
                    conditions: [
                      ['segment', 'oneOf' as Packed.Condition[1], ['beta']],
                    ],
                    outcome: 1,
                  },
                ],
                fallthrough: 0,
              },
            },
          },
          rollout: {
            seed: 42,
            variants: [false, true],
            environments: {
              production: {
                fallthrough: {
                  type: 'rollout',
                  base: ['user', 'key'],
                  startTimestamp: 1,
                  slots: [[50_000, 1]],
                  finalPromille: 50_000,
                  rollFromVariant: 0,
                  rollToVariant: 1,
                  defaultVariant: 0,
                },
              },
            },
          },
          experiment,
          deferred: experiment,
        },
      },
    });
    const provider = new VercelProvider(client);
    const bulk = vi.spyOn(provider, 'experimental_resolveBulkEvaluation');
    const source = defineSource({
      provider,
      getEvaluationContext: ({ request }) => ({
        user: { key: request.headers.get('x-user')! },
      }),
    });
    const targeted = flag<boolean>({ source, key: 'targeted' });
    const rollout = flag<boolean>({ source, key: 'rollout' });
    const experimentFlag = flag<string>({
      source,
      key: 'experiment',
      type: 'string',
    });
    const deferred = flag<string>({
      source,
      key: 'deferred',
      type: 'string',
      providerOptions: { experimental_exposureLogging: false },
    });
    const assignments = new Set<string>();
    const buckets = new Set<boolean>();
    try {
      for (let i = 0; i < 16; i++) {
        const user = `user-${i}`;
        const flags = [
          targeted,
          rollout,
          experimentFlag,
          deferred,
          experimentFlag,
        ];
        // Vary order and duplicates without relying on a random CI seed.
        const offset = i % flags.length;
        const ordered = [...flags.slice(offset), ...flags.slice(0, offset)];
        await compareWithSequential(async (mode) => {
          exposures.length = 0;
          bulk.mockClear();
          const req = request();
          req.headers.set('x-user', user);
          const values = await runtime.onInvoke(req, async () => {
            const results = await read(mode, ordered);
            expect(await targeted()).toBe(i < 2);
            buckets.add(await rollout());
            const variant = await experimentFlag();
            assignments.add(variant);
            expect(await deferred()).toBe(variant);
            expect(exposures).toMatchObject([
              {
                flagKey: 'experiment',
                variantId: variant,
                assignmentReason: 'experiment',
              },
            ]);
            return results;
          });
          expect(bulk).toHaveBeenCalledTimes(mode === 'sequential' ? 0 : 1);
          return values;
        });
      }
      expect(assignments).toEqual(new Set(['control', 'treatment']));
      expect(buckets).toEqual(new Set([true, false]));
    } finally {
      await provider.onClose();
    }
  });

  it.each(
    modes,
  )('%s: keeps details and cached values consistent in both read orders', async (mode) => {
    instrument();
    const decide = (key: string) => key === 'a';
    const { provider, evaluatedKeys } = bulkProvider(decide);
    const source = defineSource({ provider });
    const a = flag<boolean>({ key: 'a', source });
    const b = flag<boolean>({ key: 'b', source });
    const c = flag<boolean>({ key: 'c', source });
    await runtime.onInvoke(request(), async () => {
      const first = await a.details();
      expect(first).toMatchObject({ value: true, reason: 'STATIC' });
      expect(await read(mode, [a, b, c])).toEqual([true, false, false]);
      expect(await a.details()).toEqual(first);
      const second = await b.details();
      expect(second).toMatchObject({ value: false, reason: 'STATIC' });
      expect(await b.details()).toEqual(second);
      expect(await read(mode, [b, a, c])).toEqual([false, true, false]);
    });
    // Value-only reads do not retain metadata. Only b needs a second read.
    expect(evaluatedKeys()).toEqual(['a', 'b', 'b', 'c']);
  });
});
