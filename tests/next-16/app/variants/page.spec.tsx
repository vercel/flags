import { expect, test } from '@playwright/test';
import { port } from '../../port';

const origin = `http://localhost:${process.env.VARIANTS_TEST_PORT ?? port}`;

test('rewrites both segments and keeps a separate value for each context', async ({
  page,
  request,
}) => {
  await page.setExtraHTTPHeaders({ 'x-demo-banner': 'on' });
  await page.goto(`${origin}/variants`);
  await expect(page.getByText('Banner on')).toBeVisible();
  await page.getByRole('link', { name: 'Pricing' }).click();
  await expect(page).toHaveURL(`${origin}/variants/pricing`);
  await expect(page.getByText('true,false,true')).toBeVisible();
  const other = await request.get(`${origin}/variants/pricing`);
  expect(await other.text()).toContain('false,false,true');
});

test('rejects direct requests to generated variants', async ({ request }) => {
  const parent = `${origin}/variants/flg~1~1-0`;
  expect((await request.get(parent)).status()).toBe(404);
  const child = `${parent}/pricing/flg~1~0-1`;
  expect((await request.get(child)).status()).toBe(404);
  expect((await request.get(child, { headers: { rsc: '1' } })).status()).toBe(
    404,
  );
});

test('selects only compatible discounts for dark pages', async ({
  request,
}) => {
  for (const [cycle, expected] of [
    ['month', 'true,true,false'],
    ['year', 'true,false,false'],
  ] as const) {
    const response = await request.get(`${origin}/variants/pricing`, {
      headers: {
        'x-demo-banner': 'on',
        'x-demo-theme': 'dark',
        'x-demo-cycle': cycle,
      },
    });
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain(expected);
  }
});
