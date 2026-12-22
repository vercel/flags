import assert from 'node:assert/strict';

function percentile(values, q) {
  assert(
    values.length > 0 && values.every((v) => Number.isFinite(v) && v >= 0),
    'Invalid samples',
  );
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * q) - 1];
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function summarize(rounds, resources) {
  return rounds[0].map(({ name }, i) => {
    const rows = rounds.map((round) => round[i]);
    assert(
      rows.every((row) => row.name === name),
      'Scenario mismatch',
    );
    const timing = (q) => median(rows.map((row) => percentile(row.times, q)));
    const counts = resources
      ? ['promises', 'calls', 'timers', 'spans'].map((key) =>
          median(rows.map((row) => row[key])),
        )
      : [];
    return { name, p50: timing(0.5), p75: timing(0.75), counts };
  });
}

function signed(value) {
  return value > 0 ? `+${value}` : String(value);
}

function percentage(a, b) {
  const change = (100 * (b - a)) / a;
  return `${change > 0 ? '+' : ''}${change.toFixed(1)}%`;
}

function duration(a, b, scale) {
  const delta = a === 0 ? 'n/a' : percentage(a, b);
  return `${(a * scale).toFixed(2)} → ${(b * scale).toFixed(2)} (${delta})`;
}

function countChange(a, b) {
  if (a === b) {
    return String(a);
  }
  const percent = a === 0 ? '' : `, ${percentage(a, b)}`;
  return `${a} → ${b} (${signed(b - a)}${percent})`;
}

const descriptions = {
  single: 'Evaluate one SDK flag on a fresh request.',
  'warm context':
    'Evaluate a different flag after one flag has resolved the request context.',
  'cache hit': 'Read the same SDK flag a second time on the same request.',
  concurrent:
    'Start all SDK flag calls together and await them with Promise.all().',
  batch: 'Pass all flags to the SDK in one evaluate() call.',
  'core single': 'Call the Vercel Flags core client directly for one flag.',
  core: 'Call the core client once per flag and await all calls together.',
  'core batch': 'Call the core client once with bulkEvaluate() for all flags.',
  'openfeature single':
    'Resolve one boolean directly through the OpenFeature provider.',
  openfeature:
    'Resolve all booleans concurrently through individual OpenFeature provider calls.',
  'openfeature batch':
    'Resolve all booleans with one OpenFeature bulk provider call.',
};

function scenario(name, sha) {
  const key = name
    .replace(' + OTel', '')
    .replace(/ ×\d+$/, '')
    .toLowerCase();
  const description = descriptions[key === 'evaluate' ? 'batch' : key];
  assert(description, `Missing description for ${name}`);
  const tracing = name.endsWith(' + OTel')
    ? ' OpenTelemetry records spans without exporting them.'
    : '';
  return `[${name}](https://github.com/vercel/flags/blob/${sha}/tests/evaluation-performance/README.md#what-the-numbers-include "${description}${tracing}")`;
}

export function report({ base, head, node, next, baselineRun }) {
  const lines = [
    '## Flag evaluation performance',
    '',
    `Target ${base.sha.slice(0, 8)} (flags ${base.version}) → PR ${head.sha.slice(0, 8)} (flags ${head.version}). Negative duration changes are faster. Each percentile is the median across runs. Timing varies on shared runners.`,
  ];
  if (baselineRun) {
    lines.push(
      '',
      `**Cross-run comparison:** [Target measurements](https://github.com/vercel/flags/actions/runs/${baselineRun}) came from a different run. Runner differences can cause large timing changes even for identical code. Re-run all jobs to measure both revisions together.`,
    );
  }
  if ([base, head].some((build) => build.version.startsWith('4.'))) {
    lines.push(
      '',
      'Flags v4 uses the Vercel adapter. The OpenFeature batch extension requires v5 on both sides.',
    );
  }
  function table(title, key, scale) {
    const resources = key === 'node';
    const a = summarize(base[key], resources);
    const b = summarize(head[key], resources);
    assert.deepEqual(
      a.map((r) => r.name),
      b.map((r) => r.name),
    );
    lines.push(
      '',
      `### ${title}`,
      '',
      '| Scenario | p50 | p75 |',
      '|---|---:|---:|',
    );
    for (const [i, row] of a.entries()) {
      const other = b[i];
      lines.push(
        `| ${scenario(row.name, head.sha)} | ${duration(row.p50, other.p50, scale)} | ${duration(row.p75, other.p75, scale)} |`,
      );
    }
    if (resources) {
      lines.push(
        '',
        '### Node.js resource counts per operation',
        '',
        '| Scenario | Promises | Core calls | Timers | Spans |',
        '|---|---:|---:|---:|---:|',
      );
      for (const [i, row] of a.entries()) {
        const counts = row.counts.map((value, j) =>
          countChange(value, b[i].counts[j]),
        );
        lines.push(
          `| ${scenario(row.name, head.sha)} | ${counts.join(' | ')} |`,
        );
      }
    }
  }
  lines.push(
    '',
    'Hover over a scenario for its description or follow the link for the benchmark method.',
  );
  table(`Next.js ${next} production (Turbopack) · ms`, 'next', 1);
  table(`Node.js ${node} · µs`, 'node', 1000);
  lines.push(
    '',
    'Concurrent and batch cases use 100 flags and a local datafile. OTel uses a tracer without an exporter.',
    '',
    'Next.js measures evaluation inside a Server Component with Cache Components enabled. Five fresh servers per build, 200 measured requests per server and scenario. No HTTP or page rendering time.',
    '',
    'Node.js shows the median of four runs of 2,500 samples. Counts come from separate probes. Changed counts show the absolute difference and the percentage when the target count is nonzero. A single count means both builds matched.',
    '',
  );
  return lines.join('\n');
}
