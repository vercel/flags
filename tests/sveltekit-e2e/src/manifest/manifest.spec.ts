import { expect, test } from '@playwright/test';
import { port } from '../port';

test('serves the manifest of the flags in development', async ({ request }) => {
  const response = await request.get(
    `http://localhost:${port}/.well-known/flags/manifest.json`,
  );

  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  const manifest = await response.json();
  // The flags of the flags module src/lib/example.flags.ts and of the flags
  // file src/lib/marketing.flags
  expect(Object.keys(manifest.definitions)).toEqual([
    'cookie',
    'host',
    'precomputedFlag',
    'section-visitor',
    'showDashboard',
    'visitor',
  ]);
  // The flag of the flags file src/lib/marketing.flags
  expect(manifest.definitions['section-visitor']).toEqual({
    type: 'string',
    defaultValue: 'unknown',
    description: 'The visitor and the section of the page',
    declaredInCode: true,
    source: 'visitor',
    declarations: [
      { module: 'src/lib/marketing.flags', export: 'sectionVisitor' },
    ],
  });
  // The source modules src/flags/sources/local.ts and
  // src/flags/sources/visitor.ts
  expect(manifest.sources).toEqual({
    local: { module: 'src/flags/sources/local.ts' },
    visitor: {
      module: 'src/flags/sources/visitor.ts',
      origin: 'https://example.com/flags/visitor',
    },
  });
  expect(manifest.definitions.visitor).toEqual({
    type: 'string',
    declaredInCode: true,
    source: 'visitor',
    declarations: [
      { module: 'src/lib/example.flags.ts', export: 'visitorFlag' },
    ],
  });
  expect(manifest.definitions.showDashboard).toEqual({
    type: 'boolean',
    options: [{ value: true }, { value: false }],
    description: 'Show the dashboard',
    declaredInCode: true,
    source: 'local',
    // A flag of a source has its origin in the manifest
    origin: 'https://example.com/#showdashbord',
    declarations: [
      { module: 'src/lib/example.flags.ts', export: 'showDashboard' },
    ],
  });
});
