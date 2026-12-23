import { bench } from 'vitest';
import { computeSnapshotTag, verifySnapshotCandidate } from './snapshot-tag';

function synth(targetBytes: number) {
  const definitions: Record<string, unknown> = {};
  let i = 0;
  let size = 0;
  while (size < targetBytes) {
    const def = {
      environments: {
        production: {
          fallthrough: { variantId: 'v1' },
          rules: [
            {
              conditions: [[['user', 'email'], 'endsWith', `@example${i}.com`]],
              outcome: { type: 'variant', variantId: 'v2' },
            },
          ],
        },
      },
      variants: [
        { id: 'v1', value: false },
        { id: 'v2', value: true },
      ],
      description: `flag number ${i} \u00e9\u2028`,
    };
    definitions[`flag-${i}`] = def;
    size += JSON.stringify(def).length + 12;
    i++;
  }
  return {
    projectId: 'prj_bench',
    environment: 'production',
    configUpdatedAt: 1,
    revision: 5,
    digest: 'd',
    definitions,
    segments: {},
  };
}
for (const mib of [0.5, 1.8]) {
  const data = synth(mib * 1024 * 1024);
  const expected = computeSnapshotTag(data);
  bench(`verify snapshot (${mib} MiB)`, async () => {
    const tag = await expected;
    if (!(await verifySnapshotCandidate(data, tag))) {
      throw new Error('Unexpected snapshot mismatch');
    }
  });
}
