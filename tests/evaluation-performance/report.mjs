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

function duration(a, b, scale) {
  const change = (100 * (b - a)) / a;
  const delta =
    a === 0 ? 'n/a' : `${change > 0 ? '+' : ''}${change.toFixed(1)}%`;
  return `${(a * scale).toFixed(2)} → ${(b * scale).toFixed(2)} (${delta})`;
}

export function report({ base, head, node, next }) {
  const lines = [
    '## Flag evaluation performance',
    '',
    `Target ${base.sha.slice(0, 8)} (flags ${base.version}) → PR ${head.sha.slice(0, 8)} (flags ${head.version}). Negative duration changes are faster. Each percentile is the median across runs. Timing varies on shared runners.`,
  ];
  if ([base, head].some((build) => build.version.startsWith('4.'))) {
    lines.push(
      '',
      'Flags v4 uses the Vercel adapter. The OpenFeature batch extension requires v5 on both sides.',
    );
  }
  function table(title, left, right, scale, resources) {
    const a = summarize(left, resources);
    const b = summarize(right, resources);
    assert.deepEqual(
      a.map((r) => r.name),
      b.map((r) => r.name),
    );
    lines.push(
      '',
      `### ${title}`,
      '',
      '| Scenario | p50 | p75 |' +
        (resources ? ' Promises | Core calls | Timers | Spans |' : ''),
      `|---|---:|---:|${resources ? '---:|---:|---:|---:|' : ''}`,
    );
    for (const [i, row] of a.entries()) {
      const other = b[i];
      const columns = [
        row.name,
        duration(row.p50, other.p50, scale),
        duration(row.p75, other.p75, scale),
      ];
      if (resources) {
        for (const [j, count] of row.counts.entries()) {
          const updated = other.counts[j];
          columns.push(
            count === updated ? String(count) : `${count} → ${updated}`,
          );
        }
      }
      lines.push(`| ${columns.join(' | ')} |`);
    }
  }
  table(
    `Next.js ${next} production (Turbopack) · ms`,
    base.next,
    head.next,
    1,
    false,
  );
  lines.push(
    '',
    '<details><summary>Node.js durations and resource counts</summary>',
  );
  table(`Node.js ${node} · µs`, base.node, head.node, 1000, true);
  lines.push(
    '',
    '</details>',
    '',
    'Concurrent and batch cases use 100 flags and a local datafile. OTel uses a tracer without an exporter.',
    '',
    'Next.js measures evaluation inside a Server Component with Cache Components enabled. Five fresh server pairs, 200 measured requests each per build and scenario. No HTTP or page rendering time.',
    '',
    'Node.js shows the median of four runs of 2,500 samples. Counts come from separate probes. A single count means both builds matched.',
    '',
  );
  return lines.join('\n');
}
