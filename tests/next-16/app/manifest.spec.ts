import { expect, test } from '@playwright/test';
import { port } from '../port';

test('serves the manifest of the flags in development', async ({ request }) => {
  const response = await request.get(
    `http://localhost:${port}/.well-known/flags/manifest.json`,
  );

  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  const manifest = await response.json();
  // The flags of the flags module example.flags.tsx
  expect(Object.keys(manifest.definitions)).toEqual([
    'cookie',
    'example-flag',
    'host',
    'visitor',
  ]);
  // The source module flags/sources/visitor.ts
  expect(manifest.sources).toEqual({
    visitor: { module: 'flags/sources/visitor.ts' },
  });
  expect(manifest.definitions.visitor).toEqual({
    declaredInCode: true,
    source: 'visitor',
    declarations: [{ module: 'example.flags.tsx', export: 'visitorFlag' }],
  });
  expect(manifest.definitions['example-flag']).toEqual({
    type: 'boolean',
    options: [{ value: false }, { value: true }],
    defaultValue: false,
    declaredInCode: true,
    declarations: [{ module: 'example.flags.tsx', export: 'exampleFlag' }],
  });
});
