import { AsyncLocalStorage } from 'node:async_hooks';

type Phase =
  | 'identify'
  | 'initialize'
  | 'evaluate'
  | 'resolve'
  | 'reportOverride';

type Timer = { calls: number; durationMs: number };

/** Elapsed milliseconds, including waits. Concurrent intervals in a phase count once. */
export type FlagTimings = Record<Phase, Timer> & {
  durationMs: number;
  /** Time outside all measured callbacks, including SDK work and scheduling. */
  otherMs: number;
};

// A source, its flags and the caller can use different copies of the SDK.
const key = Symbol.for('flags.v5.timings');
const store = globalThis as unknown as Record<
  symbol,
  AsyncLocalStorage<Measurement> | undefined
>;
store[key] ??= new AsyncLocalStorage<Measurement>();
const measurements = store[key];

function timer() {
  return { calls: 0, durationMs: 0, active: 0, start: 0 };
}

class Measurement {
  readonly timers = {
    identify: timer(),
    initialize: timer(),
    evaluate: timer(),
    resolve: timer(),
    reportOverride: timer(),
    busy: timer(),
  };
  readonly initializations = new Set<Promise<void>>();
  readonly start = performance.now();

  begin(phase: Phase) {
    const time = performance.now();
    const current = this.timers[phase];
    current.calls++;
    const { busy } = this.timers;
    if (current.active++ === 0) {
      current.start = time;
    }
    if (busy.active++ === 0) {
      busy.start = time;
    }
    return () => {
      const end = performance.now();
      if (--current.active === 0) {
        current.durationMs += end - current.start;
      }
      if (--busy.active === 0) {
        busy.durationMs += end - busy.start;
      }
    };
  }

  finish(): FlagTimings {
    const end = performance.now();
    const durationMs = end - this.start;
    const read = (t: ReturnType<typeof timer>) => ({
      calls: t.calls,
      durationMs: t.durationMs + (t.active ? end - t.start : 0),
    });
    return {
      durationMs,
      otherMs: durationMs - read(this.timers.busy).durationMs,
      initialize: read(this.timers.initialize),
      identify: read(this.timers.identify),
      evaluate: read(this.timers.evaluate),
      resolve: read(this.timers.resolve),
      reportOverride: read(this.timers.reportOverride),
    };
  }
}

/**
 * Measure flag calls in an async scope. Await all reads inside the callback.
 * identify measures getEvaluationContext; initialize measures pending provider
 * initialization (including shared waits); evaluate measures provider calls,
 * including one call per bulk dispatch. resolve covers custom decide/resolver
 * callbacks, which can overlap provider work. Do not sum the phases.
 * Cache hits do not start new callbacks. Timings are wall time, not CPU time.
 */
export async function experimental_measureFlags<T>(run: () => Promise<T>) {
  const measurement = new Measurement();
  const result = await measurements.run(measurement, run);
  return { result, timings: measurement.finish() };
}

export function observeInitialization(pending: Promise<void>) {
  const measurement = measurements.getStore();
  if (measurement && !measurement.initializations.has(pending)) {
    measurement.initializations.add(pending);
    const end = measurement.begin('initialize');
    void pending.then(end, end);
  }
}

export function measurePhase<T>(
  phase: Exclude<Phase, 'initialize'>,
  run: () => T,
): T {
  const measurement = measurements.getStore();
  if (!measurement) {
    return run();
  }
  const end = measurement.begin(phase);
  try {
    const result = run();
    if (
      result &&
      typeof result === 'object' &&
      'then' in result &&
      typeof result.then === 'function'
    ) {
      const promise = Promise.resolve(result);
      void promise.then(end, end);
      return promise as T;
    }
    end();
    return result;
  } catch (error) {
    end();
    throw error;
  }
}
