import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { context, ROOT_CONTEXT } from '@opentelemetry/api';
import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base';

export const flagCount = 100;
const keys = Array.from({ length: flagCount }, (_, i) => `flag-${i}`);
const items = keys.map((key) => ({
  key,
  type: 'boolean',
  defaultValue: false,
}));
const entities = { targetingKey: 'warm' };

// The same in-memory datafile and workload run against both builds.
// No network, polling, span exporter, or production credentials.
export function workload(
  { flag, evaluate, setTracerProvider, createVercelAdapter },
  createClient,
  VercelProvider,
) {
  const client = createClient('vf_server_benchmark', {
    stream: false,
    polling: false,
    fetch: async (url) => {
      assert.ok(url.endsWith('/ingest'));
      return new Response(null, { status: 204 });
    },
    datafile: {
      environment: 'production',
      projectId: 'prj_benchmark',
      revision: 1,
      definitions: Object.fromEntries(
        keys.map((key, i) => [
          key,
          {
            variants: [false, true],
            environments: { production: i % 2 },
          },
        ]),
      ),
    },
  });
  const provider = new VercelProvider(client);
  let calls = 0;
  let spans = 0;
  const storage = new AsyncLocalStorage();
  context.setGlobalContextManager({
    active: () => storage.getStore() ?? ROOT_CONTEXT,
    with(ctx, fn, self, ...args) {
      return storage.run(ctx, () => fn.apply(self, args));
    },
  });
  const tracer = new BasicTracerProvider({
    spanProcessors: [
      {
        onStart() {},
        onEnd() {
          spans++;
        },
        async forceFlush() {},
        async shutdown() {},
      },
    ],
  });
  const identify = async () => entities;
  const adapter = createVercelAdapter?.(client)();
  const options = adapter
    ? { adapter, identify }
    : { source: { provider, getEvaluationContext: identify } };
  const flags = keys.map((key) =>
    flag({ key, ...options, defaultValue: false }),
  );
  const operations = {
    single: (req) => flags[1](req),
    concurrent: (req) => Promise.all(flags.map((f) => f(req))),
    batch: (req) => evaluate(flags, req),
    coreSingle: () => client.evaluate(keys[1], false, entities),
    coreBatch: () => client.bulkEvaluate(items, entities),
    core: () =>
      Promise.all(keys.map((key) => client.evaluate(key, false, entities))),
    providerSingle: () =>
      provider.resolveBooleanEvaluation(keys[1], false, entities),
    openfeature: () =>
      Promise.all(
        keys.map((key) =>
          provider.resolveBooleanEvaluation(key, false, entities),
        ),
      ),
    providerBatch: () =>
      provider.experimental_resolveBulkEvaluation(items, entities),
  };
  return {
    operations,
    verifyTrace(enabled) {
      assert.equal(spans > 0, Boolean(enabled), 'Unexpected tracing state');
    },
    trace(enabled) {
      spans = 0;
      setTracerProvider(enabled ? tracer : undefined);
    },
    // Install probes only after timing to avoid wrapping provider calls in the hot loop.
    probe() {
      for (const name of ['evaluate', 'bulkEvaluate']) {
        const original = client[name].bind(client);
        client[name] = (...args) => {
          calls++;
          return original(...args);
        };
      }
      return () => {
        const counts = { calls, spans };
        calls = 0;
        spans = 0;
        return counts;
      };
    },
    prime: (req) => flags[0](req),
    async close() {
      await provider.onClose();
      await tracer.shutdown();
    },
  };
}

export function verify(result, single = false) {
  if (single) {
    assert.equal(typeof result === 'boolean' ? result : result.value, true);
    return;
  }
  if (!Array.isArray(result)) {
    result = keys.map((key) => result[key]);
  }
  assert.equal(result.length, keys.length);
  for (const [i, entry] of result.entries()) {
    assert.equal(
      typeof entry === 'boolean' ? entry : entry.value,
      Boolean(i % 2),
    );
  }
}
