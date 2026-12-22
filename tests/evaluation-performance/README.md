# Flag evaluation benchmark

On each pull request, the [workflow](../../.github/workflows/evaluation-performance.yml)
checks out the target and head SHAs from the event. It runs this fixture from
the head checkout against both builds on one runner. Retargeting the PR starts
a new comparison. The job summary and artifact are available for forks too.
For branches in this repository, the workflow updates a single PR comment.

The report is advisory. Verify a timing change on multiple runs, especially
for p75. Compare core calls and span counts before attributing a difference
to faster evaluation. A lower count can also mean missing work.

## Reproduce locally

Use Node.js 22.19 or later and two clean checkouts. Run these commands in
**each** checkout. For Flags v4, replace `@flags-sdk/next` with
`@flags-sdk/vercel`. The target need not contain this fixture.

```sh
pnpm --filter flags --filter @vercel/flags-core --filter @flags-sdk/next --filter evaluation-performance install --frozen-lockfile
pnpm --filter flags --filter @vercel/flags-core --filter @flags-sdk/next run build
```

From the PR checkout:

```sh
node tests/evaluation-performance/run.mjs /path/to/target . /tmp/flag-results
```

The driver starts two production Next.js servers on localhost ports 31801
and 31802. It writes the summary to `report.md` and the samples to
`results.json`. Raw durations are in milliseconds.

## What the numbers include

- Each request uses the same local datafile and one evaluation context.
  The 100 boolean flags alternate between false and true. The benchmark
  checks the results and whether the tracer completed spans as expected.
  No configuration fetch, remote ingest or span export is required.
- Single uses a fresh request. Warm context reads another flag first.
  Cache hit reads the same flag first. Concurrent starts 100 calls at once.
  Batch uses `evaluate()`. The v4 SDK uses its Vercel adapter; v5 uses
  the Vercel OpenFeature provider. Direct OpenFeature batch measurements
  require the bulk extension on both builds.
- Node.js alternates the build order over four rounds in fresh processes.
  For each scenario, discard 100 warmups and measure 2,500 calls. Report the
  median of the four p50s and the median of the four p75s. Separate probes
  count async_hooks PROMISE and Timeout resources, calls to the core
  client's evaluate and bulkEvaluate methods, and completed spans.
- Next.js uses Turbopack for both production App Router builds with Cache
  Components enabled. Each Server Component times the evaluation after
  connection(). The driver starts five fresh server pairs and alternates
  request order. Each server discards 100 warmups and measures 200 requests
  per scenario. Report the median of the five p50s and the median of the
  five p75s. This excludes HTTP, rendering and response streaming.
  It does not measure time to first byte.
