# Flag evaluation benchmark

The [workflow](../../.github/workflows/evaluation-performance.yml) measures
each push to `main` or `standard` once. It saves the raw target measurements
in the GitHub Actions cache. A PR with a matching baseline only builds and
measures its head. The report links to the baseline run and warns about
timing differences between runners. Select **Re-run all jobs** to bypass
the cache and compare both builds on one runner.

The cache key includes the exact target SHA, OS, architecture, Node.js
version, lockfile, SDK package manifest and benchmark files. Report and
README edits do not invalidate the measurements. If the target has no
matching cache, the workflow measures both revisions on the same runner
with the PR fixture. GitHub scopes this fallback cache to the PR merge
ref, so later commits on the same PR can reuse it. Retargeting a PR
starts a comparison against the new target.

The job summary and raw results are available for forks too. For branches
in this repository, the workflow updates a single PR comment. Hover over
a scenario for its description. Changed counts include signed differences
and percentages, except that a zero baseline has no percentage.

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

This command always measures both builds on the same machine.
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
  connection(). The driver starts five fresh servers per build. When it
  measures both builds, it alternates request order. Each server discards 100
  warmups and measures 200 requests per scenario. Report the median of
  the five p50s and the median of the five p75s.
  This excludes HTTP, rendering and response streaming.
  It does not measure time to first byte.
