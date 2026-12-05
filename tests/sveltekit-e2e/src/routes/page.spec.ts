import { expect, test } from '@playwright/test';
import { port } from '../port';

test('displays the flag value', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByText('Dashboard Flag Value: true')).toBeVisible();
});

test('can read request headers', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByText(`Host: localhost:${port}`)).toBeVisible();
});

test('can read cookies', async ({ page }) => {
  await page.context().addCookies([
    {
      name: 'example-cookie',
      value: 'example-cookie-value',
      url: `http://localhost:${port}/`,
    },
  ]);
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByText(`Cookie: example-cookie-value`)).toBeVisible();
});

test('evaluates a flag of a source module with an input', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByText('Visitor: anonymous in home')).toBeVisible();
});

test('evaluates a flag of a flags file', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByText('Section: anonymous in marketing')).toBeVisible();
});
