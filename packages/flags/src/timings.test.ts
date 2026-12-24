import { afterEach, expect, it, vi } from 'vitest';
import { providerOf } from './__fixtures__/provider';
import {
  defineSource,
  evaluate,
  flag,
  experimental_measureFlags as measure,
} from './index';
import { runtime } from './runtime';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function request() {
  return new Request('https://shop.example/');
}

it('measures real callbacks, not flag count or cache hits', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const provider = providerOf(
    {},
    {
      initialize() {
        now += 7;
      },
      experimental_resolveBulkEvaluation(items) {
        now += 11;
        return items.map(() => ({ value: true }));
      },
    },
  );
  const source = defineSource({
    provider,
    getEvaluationContext() {
      now += 3;
      return {};
    },
  });
  const flags = [flag({ source, key: 'a' }), flag({ source, key: 'b' })];
  await runtime.onInvoke(request(), async () => {
    const { result, timings } = await measure(async () => {
      now += 2;
      return evaluate(flags);
    });
    expect(result).toEqual([true, true]);
    expect(timings.identify).toEqual({ calls: 1, durationMs: 3 });
    expect(timings.initialize).toEqual({ calls: 1, durationMs: 7 });
    expect(timings.evaluate).toEqual({ calls: 1, durationMs: 11 });
    expect(timings.otherMs).toBe(2);
    expect(timings.durationMs).toBe(23);
    const cached = await measure(() => evaluate(flags));
    expect(cached.timings.identify.calls).toBe(0);
    expect(cached.timings.initialize.calls).toBe(0);
    expect(cached.timings.evaluate.calls).toBe(0);
  });
});

it('counts overlapping provider calls once and isolates concurrent measurements', async () => {
  vi.useFakeTimers();
  const wait = (ms: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));
  const initialize = vi.fn(() => wait(5));
  const source = defineSource({
    provider: providerOf(
      {},
      {
        initialize,
        async resolveBooleanEvaluation(key) {
          await wait(key === 'a' ? 10 : 30);
          return { value: true };
        },
      },
    ),
  });
  const a = flag({ source, key: 'a' });
  const b = flag({ source, key: 'b' });
  const one = measure(() => a.details(request()));
  const two = measure(() => evaluate([a, b], request()));
  await vi.advanceTimersByTimeAsync(40);
  expect(initialize).toHaveBeenCalledTimes(1);
  for (const { timings } of await Promise.all([one, two])) {
    expect(timings.initialize).toEqual({ calls: 1, durationMs: 5 });
    expect(timings.otherMs).toBe(0);
  }
  expect((await one).timings.evaluate).toEqual({ calls: 1, durationMs: 10 });
  expect((await two).timings.evaluate).toEqual({ calls: 2, durationMs: 30 });
  const warm = measure(() => a(request()));
  await vi.advanceTimersByTimeAsync(10);
  expect((await warm).timings.initialize.calls).toBe(0);
});

it('excludes nested work only once and stops the timer on failure', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const source = defineSource({
    provider: providerOf(
      {},
      {
        resolveBooleanEvaluation() {
          now += 5;
          throw new Error('unavailable');
        },
      },
    ),
  });
  const inner = flag({ key: 'inner', source, defaultValue: false });
  const outer = flag({
    key: 'outer',
    source,
    async decide() {
      now += 3;
      return inner();
    },
  });
  const { result, timings } = await runtime.onInvoke(request(), () =>
    measure(async () => {
      const value = await outer();
      now += 4;
      return value;
    }),
  );
  expect(result).toBe(false);
  expect(timings.resolve.durationMs).toBe(8);
  expect(timings.evaluate.durationMs).toBe(5);
  expect(timings.otherMs).toBe(4);
  expect(timings.durationMs).toBe(12);
});
