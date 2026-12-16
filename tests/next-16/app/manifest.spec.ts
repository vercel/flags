import { expect, test } from '@playwright/test';
import { port } from '../port';

test('serves the manifest of the flags in development', async ({ request }) => {
  const response = await request.get(
    `http://localhost:${port}/.well-known/flags/manifest.json`,
  );

  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  const manifest = await response.json();
  // The flags of the flags module example.flags.tsx and of the flags files
  // marketing.flags and code.flags
  expect(Object.keys(manifest.definitions)).toEqual([
    'checkout-layout',
    'cookie',
    'example-flag',
    'host',
    'section-visitor',
    'visitor',
  ]);
  expect(manifest.definitions['section-visitor']).toEqual({
    type: 'string',
    defaultValue: 'unknown',
    description: 'The visitor and the section of the page',
    declaredInCode: true,
    source: 'visitor',
    declarations: [{ module: 'marketing.flags', export: 'sectionVisitor' }],
  });
  // The source modules of flags/sources
  expect(manifest.sources).toEqual({
    code: { module: 'flags/sources/code.ts' },
    local: { module: 'flags/sources/local.ts' },
    visitor: {
      module: 'flags/sources/visitor.ts',
      origin: 'https://example.com/flags/visitor',
    },
  });
  expect(manifest.definitions.visitor).toEqual({
    type: 'string',
    declaredInCode: true,
    source: 'visitor',
    declarations: [{ module: 'example.flags.tsx', export: 'visitorFlag' }],
  });
  expect(manifest.definitions['example-flag']).toEqual({
    type: 'boolean',
    options: [{ value: false }, { value: true }],
    defaultValue: false,
    declaredInCode: true,
    source: 'local',
    declarations: [{ module: 'example.flags.tsx', export: 'exampleFlag' }],
  });
});
