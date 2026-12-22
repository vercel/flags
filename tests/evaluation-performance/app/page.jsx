import { createClient } from 'bench-core';
import { VercelProvider } from 'bench-provider';
import * as sdk from 'bench-sdk';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { verify, workload } from '../workload.mjs';

const bench = workload(sdk, createClient, VercelProvider);

async function Sample({ searchParams }) {
  await connection();
  const { mode, trace } = await searchParams;
  // The driver sends one request at a time. Do not include HTTP or rendering.
  bench.trace(trace === 'on');
  const run = bench.operations[mode];
  const start = performance.now();
  const result = await run();
  const elapsed = performance.now() - start;
  verify(result, mode === 'single');
  bench.verifyTrace(trace === 'on');
  return <output data-ms={elapsed.toFixed(6)} />;
}

export default function Page(props) {
  return (
    <Suspense fallback={null}>
      <Sample {...props} />
    </Suspense>
  );
}
