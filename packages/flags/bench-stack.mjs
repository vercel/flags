// Build flags and @vercel/flags-core first. Pass a sibling of dist to compare builds.
import assert from 'node:assert/strict';
import { AsyncLocalStorage, createHook } from 'node:async_hooks';
import { createRequire } from 'node:module';

const dir = process.argv[2] ?? 'dist';
const { flag, evaluate, setTracerProvider } = await import(`./${dir}/index.js`);
const core = `../vercel-flags-core/${dir}`;
// next-js.cjs exercises untransformed wrappers only, not an RSC render.
const entry = process.argv[3] ?? 'default.js';
const { createClient } = await import(`${core}/index.${entry}`);
const { VercelProvider } = await import(`${core}/openfeature.${entry}`);
const keys = Array.from({ length: 160 }, (_, i) => `key${i}`);
const client = createClient('vf_server_benchmark', {
  experimental_reportExposures() {},
  stream: false,
  polling: false,
  fetch: async (url) => {
    assert.ok(url.endsWith('/ingest'));
    return new Response(null, { status: 204 });
  },
  datafile: {
    definitions: Object.fromEntries(
      keys.map((key) => [
        key,
        { environments: { production: 1 }, variants: [false, true] },
      ]),
    ),
    environment: 'production',
    segments: {},
    revision: 1,
    configUpdatedAt: 1,
    digest: 'bench',
    projectId: 'prj_bench',
  },
});
const provider = new VercelProvider(client);
await provider.initialize();
const context = { targetingKey: 'warm' };
const source = { provider, getEvaluationContext: async () => context };
const flags = keys.map((key) => flag({ key, defaultValue: false, source }));
let promises = 0;
let timers = 0;
const hook = createHook({
  init(_, type) {
    if (type === 'Timeout') {
      timers++;
    }
    if (type === 'PROMISE') {
      promises++;
    }
  },
});
console.log('case promises timers p50-us p95-us');
async function bench(name, run, prepare = () => {}) {
  const samples = [];
  for (let i = -100; i <= 400; i++) {
    const req = new Request('https://example.com');
    await prepare(req);
    if (i === 400) {
      promises = 0;
      timers = 0;
      hook.enable();
    }
    const start = performance.now();
    const values = await run(req);
    const elapsed = 1000 * (performance.now() - start);
    if (i === 400) {
      hook.disable();
    }
    assert.equal(values.length, name.includes('160') ? 160 : 1);
    assert.ok(values.every((v) => v === true || v.value === true));
    if (i >= 0 && i < 400) {
      samples.push(elapsed);
    }
  }
  samples.sort((a, b) => a - b);
  console.log(
    name,
    promises,
    timers,
    samples[200].toFixed(2),
    samples[380].toFixed(2),
  );
}
for (const n of [1, 160]) {
  const subset = keys.slice(0, n);
  const items = subset.map((key) => ({
    key,
    type: 'boolean',
    defaultValue: false,
  }));
  await bench(`core-${n}`, () =>
    Promise.all(subset.map((k) => client.evaluate(k, false, context))),
  );
  await bench(`provider-${n}`, () =>
    Promise.all(
      subset.map((k) => provider.resolveBooleanEvaluation(k, false, context)),
    ),
  );
  await bench(`provider-bulk-${n}`, () =>
    provider.experimental_resolveBulkEvaluation(items, context),
  );
}
async function sdk(prefix) {
  await bench(`${prefix}single`, (req) => Promise.all([flags[0](req)]));
  await bench(
    `${prefix}warm`,
    (req) => Promise.all([flags[0](req)]),
    (req) => flags[1](req),
  );
  await bench(
    `${prefix}hit`,
    (req) => Promise.all([flags[0](req)]),
    (req) => flags[0](req),
  );
  await bench(`${prefix}all-160`, (req) =>
    Promise.all(flags.map((f) => f(req))),
  );
  await bench(`${prefix}batch-160`, (req) => evaluate(flags, req));
}
await sdk('');
// Use the workspace example's real tracer, without an exporter.
const require = createRequire(
  new URL('../../examples/sveltekit-example/package.json', import.meta.url),
);
const { BasicTracerProvider } = require('@opentelemetry/sdk-trace-base');
const {
  context: otelContext,
  ROOT_CONTEXT,
  trace,
} = require('@opentelemetry/api');
const storage = new AsyncLocalStorage();
otelContext.setGlobalContextManager({
  active: () => storage.getStore() ?? ROOT_CONTEXT,
  with(ctx, fn, self, ...args) {
    return storage.run(ctx, () => fn.apply(self, args));
  },
});
let spans = 0;
const otel = new BasicTracerProvider({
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
trace.setGlobalTracerProvider(otel);
setTracerProvider(trace);
await sdk('trace-');
const req = new Request('https://example.com');
let calls = 0;
for (const method of [
  'resolveBooleanEvaluation',
  'experimental_resolveBulkEvaluation',
]) {
  const original = provider[method].bind(provider);
  provider[method] = (...args) => {
    calls++;
    return original(...args);
  };
}
spans = 0;
await Promise.all(flags.map((f) => f(req)));
assert.equal(spans, 160);
console.log('traced concurrent calls:', calls, 'spans:', spans);
await otel.shutdown();
await provider.onClose();
