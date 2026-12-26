import { expect, test } from '@playwright/test';
import { port } from '../../port';

const base = `http://localhost:${port}/variants`;

test('selects a layout and a page without changing the URL', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-theme': 'dark', 'x-offer': 'on' });
  const response = await page.goto(`${base}/pricing`);
  expect(response?.headers()['x-app-proxy']).toBe('yes');
  await expect(page).toHaveURL(`${base}/pricing`);
  await expect(page.locator('section[data-theme="dark"] h1')).toHaveText(
    'dark US sale',
  );
});

test('renders a declared variant excluded by the build filter', async ({
  request,
}) => {
  const response = await request.get(`${base}/pricing`, {
    headers: { 'x-market': 'DE', 'x-offer': 'on' },
  });
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('<h1>light DE standard</h1>');
});

test('blocks internal paths before the app proxy runs', async ({ request }) => {
  for (const path of [
    '/flg~1~0/pricing/flg~1~2',
    '/flg%7E1~0/pricing/flg%7E1~2',
  ]) {
    const response = await request.get(base + path);
    expect(response.status()).toBe(404);
    expect(response.headers()['x-app-proxy']).toBeUndefined();
  }
});
