// Run after building: node bench-evaluate.mjs ./dist/index.js (or .cjs)

import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import { resolve } from 'node:path';

const { flag, evaluate } = await import(resolve(process.argv[2]));
const source = {
  getEvaluationContext: async () => ({ targetingKey: 'warm' }),
  provider: {
    metadata: { name: 'in-memory' },
    async resolveBooleanEvaluation() {
      return { value: true };
    },
    async experimental_resolveBulkEvaluation(items) {
      return items.map(() => ({ value: true }));
    },
  },
};
let promises = 0;
const hook = createHook({
  init(_, type) {
    if (type === 'PROMISE') {
      promises++;
    }
  },
});
console.log('flags mode promises wall-p50-ms wall-p95-ms cpu-mean-ms');
for (const count of [1, 50, 160, 500]) {
  const flags = Array.from({ length: count }, (_, i) =>
    flag({ key: `key${i}`, defaultValue: false, source }),
  );
  for (const mode of count === 1
    ? ['individual', 'warm-context', 'cache-hit', 'bulk']
    : ['individual', 'bulk']) {
    const prime = flag({ key: 'prime', defaultValue: false, source });
    async function prepare(req) {
      if (mode === 'warm-context') {
        await prime(req);
      }
      if (mode === 'cache-hit') {
        await flags[0](req);
      }
    }
    const run = (req) =>
      mode === 'bulk'
        ? evaluate(flags, req)
        : Promise.all(flags.map((f) => f(req)));
    const request = () => new Request('https://example.com');
    const samples = [];
    let cpu = 0;
    for (let i = -100; i < 400; i++) {
      const req = request();
      await prepare(req);
      const start = process.cpuUsage();
      const t = performance.now();
      const results = await run(req);
      const elapsed = performance.now() - t;
      const used = process.cpuUsage(start);
      assert.equal(results.length, count);
      assert.ok(results.every((value) => value === true));
      if (i >= 0) {
        samples.push(elapsed);
        cpu += used.user + used.system;
      }
    }
    const req = request();
    await prepare(req);
    promises = 0;
    hook.enable();
    await run(req);
    hook.disable();
    samples.sort((a, b) => a - b);
    console.log(
      count,
      mode,
      promises,
      samples[200].toFixed(4),
      samples[380].toFixed(4),
      (cpu / 400000).toFixed(4),
    );
  }
}
