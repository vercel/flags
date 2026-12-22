import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { report } from './report.mjs';

const require = createRequire(import.meta.url);
const next = require.resolve('next/dist/bin/next');
const [target, head, output] = process.argv.slice(2);
const baselineOnly = target === '--baseline';
const cached = target === '--cached';
assert(
  target && head && output,
  'Usage: node run.mjs <base checkout|--baseline|--cached> <head checkout> <output directory>',
);
mkdirSync(output, { recursive: true });
const baselineFile = join(output, 'baseline.json');
const builds = [{ side: 'head', root: resolve(head), port: 31802 }];
if (!baselineOnly && !cached) {
  builds.unshift({ side: 'base', root: resolve(target), port: 31801 });
}
const order = (i) => (i % 2 ? [...builds].reverse() : builds);
const results = {
  node: process.version,
  next: require('next/package.json').version,
};
for (const { side, root } of builds) {
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const version = JSON.parse(
    readFileSync(join(root, 'packages/flags/package.json'), 'utf8'),
  ).version;
  results[side] = { sha, version, node: [], next: [] };
}

if (cached) {
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
  assert.equal(baseline.base.sha, process.env.TARGET_SHA);
  assert.equal(baseline.node, results.node);
  assert.equal(baseline.next, results.next);
  results.base = baseline.base;
  results.baselineRun = baseline.run;
}
const bothV5 =
  !results.head.version.startsWith('4.') &&
  !results.base?.version.startsWith('4.');
// Use fresh V8 processes. Alternate order to reduce bias from runner drift.
for (let i = 0; i < 4; i++) {
  for (const { side, root } of order(i)) {
    console.log(`Node: ${side}, round ${i + 1}/4`);
    const file = join(output, `${side}-${i}.json`);
    execFileSync(
      process.execPath,
      ['node.mjs', root, file, bothV5 ? 'v5' : 'v4'],
      { cwd: import.meta.dirname, stdio: 'inherit' },
    );
    results[side].node.push(JSON.parse(readFileSync(file, 'utf8')));
  }
}

function options({ side, root }) {
  return {
    cwd: import.meta.dirname,
    stdio: 'inherit',
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: '1',
      BENCH_ROOT: root,
      BENCH_SIDE: side,
      BENCH_V4: String(results[side].version.startsWith('4.')),
    },
  };
}
for (const build of builds) {
  console.log(`Next.js: building ${build.side}`);
  execFileSync(
    process.execPath,
    [next, 'build', '--turbopack'],
    options(build),
  );
}

async function sample(port, mode, trace) {
  const url = `http://127.0.0.1:${port}/?mode=${mode}&trace=${trace ? 'on' : 'off'}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const html = await response.text();
  const match = html.match(/data-ms="([0-9.]+)"/);
  assert(
    response.ok && match,
    `No evaluation result for ${url} (HTTP ${response.status})`,
  );
  return Number(match[1]);
}

for (let round = 0; round < 5; round++) {
  console.log(`Next.js: round ${round + 1}/5`);
  const servers = [];
  try {
    for (const build of order(round)) {
      const server = spawn(
        process.execPath,
        [
          next,
          'start',
          '--hostname',
          '127.0.0.1',
          '--port',
          String(build.port),
        ],
        options(build),
      );
      servers.push(server);
      results[build.side].next.push([]);
      for (let attempt = 0; ; attempt++) {
        try {
          await sample(build.port, 'single', false);
          break;
        } catch (error) {
          if (
            error.cause?.code !== 'ECONNREFUSED' ||
            server.exitCode !== null ||
            attempt >= 100
          ) {
            throw error;
          }
          await delay(100);
        }
      }
    }
    for (const trace of [false, true]) {
      for (const mode of ['single', 'concurrent', 'batch']) {
        const name = `${mode}${trace ? ' + OTel' : ''}`;
        console.log('Next.js:', name);
        const times = { base: [], head: [] };
        for (let i = -100; i < 200; i++) {
          for (const { side, port } of order(i + round)) {
            const elapsed = await sample(port, mode, trace);
            if (i >= 0) {
              times[side].push(elapsed);
            }
          }
        }
        for (const { side } of builds) {
          results[side].next[round].push({ name, times: times[side] });
        }
      }
    }
  } finally {
    // Release both ports before the next pair starts.
    await Promise.all(
      servers.map(async (server) => {
        if (server.exitCode === null && server.signalCode === null) {
          const closed = once(server, 'close');
          server.kill();
          await closed;
        }
      }),
    );
  }
}
if (!cached) {
  writeFileSync(
    baselineFile,
    JSON.stringify({
      base: baselineOnly ? results.head : results.base,
      node: results.node,
      next: results.next,
      run: process.env.GITHUB_RUN_ID ?? 'local',
    }),
  );
}
if (baselineOnly) {
  console.log('Recorded baseline for', results.head.sha);
} else {
  writeFileSync(join(output, 'results.json'), JSON.stringify(results));
  const markdown = report(results);
  writeFileSync(join(output, 'report.md'), markdown);
  console.log(markdown);
}
