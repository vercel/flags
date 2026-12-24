import { createHook } from 'node:async_hooks';
import { existsSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { flagCount, verify, workload } from './workload.mjs';

const [, , root, output] = process.argv;
const load = (path) => import(pathToFileURL(`${root}/packages/${path}`));
const sdk = { ...(await load('flags/dist/index.js')) };
if (sdk.version.startsWith('4.')) {
  Object.assign(
    sdk,
    await load('flags/dist/next.js'),
    await load('adapter-vercel/dist/index.js'),
  );
}
const coreDir = 'vercel-flags-core/dist';
const entry = existsSync(`${root}/packages/${coreDir}/index.js`)
  ? 'js'
  : 'default.js';
const { createClient } = await load(`${coreDir}/index.${entry}`);
const { VercelProvider } = await load(`${coreDir}/openfeature.${entry}`);
const bench = workload(sdk, createClient, VercelProvider);
const { single, concurrent, batch, core, openfeature, providerBatch } =
  bench.operations;
const scenarios = [
  { name: 'Core single', run: bench.operations.coreSingle },
  { name: `Core ×${flagCount}`, run: core },
  { name: `Core batch ×${flagCount}`, run: bench.operations.coreBatch },
  { name: 'OpenFeature single', run: bench.operations.providerSingle },
  { name: `OpenFeature ×${flagCount}`, run: openfeature },
  ...(process.argv[4] === 'v5'
    ? [{ name: `OpenFeature batch ×${flagCount}`, run: providerBatch }]
    : []),
  ...[false, true].flatMap((trace) => [
    { name: 'Single', run: single, trace },
    { name: 'Warm context', run: single, prime: bench.prime, trace },
    { name: 'Cache hit', run: single, prime: single, trace },
    { name: `Concurrent ×${flagCount}`, run: concurrent, trace },
    { name: `evaluate ×${flagCount}`, run: batch, trace },
  ]),
];
function isSingle(run) {
  return (
    run === single ||
    run === bench.operations.coreSingle ||
    run === bench.operations.providerSingle
  );
}
const results = [];
const request = () => new Request('https://example.test');
for (const { name, run, prime, trace } of scenarios) {
  bench.trace(trace);
  const times = [];
  for (let i = -100; i < 2_500; i++) {
    const req = request();
    if (prime) {
      await prime(req);
    }
    const start = performance.now();
    const result = await run(req);
    const elapsed = performance.now() - start;
    verify(result, isSingle(run));
    if (i >= 0) {
      times.push(elapsed);
    }
  }
  results.push({ name: trace ? `${name} + OTel` : name, times });
}

// Counting promises is expensive. Measure resources on separate requests.
const counts = bench.probe();
for (const [i, { run, prime, trace }] of scenarios.entries()) {
  bench.trace(trace);
  const req = request();
  if (prime) {
    await prime(req);
  }
  counts();
  let promises = 0;
  let timers = 0;
  const hook = createHook({
    init(_, type) {
      if (type === 'PROMISE') {
        promises++;
      }
      if (type === 'Timeout') {
        timers++;
      }
    },
  });
  hook.enable();
  try {
    verify(await run(req), isSingle(run));
  } finally {
    hook.disable();
  }
  bench.verifyTrace(trace);
  Object.assign(results[i], counts(), { promises, timers });
}
await bench.close();
writeFileSync(output, JSON.stringify(results));
