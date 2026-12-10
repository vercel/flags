import { expect, test } from '@playwright/test';
import { port } from '../port';

test('displays the flag value', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(
    page.getByText('Example App Router Flag Value: true'),
  ).toBeVisible();
});

test('can read request headers', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByText(`Host: localhost:${port}`)).toBeVisible();
});

test('can read cookies', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByText(`Cookie: example-cookie-value`)).toBeVisible();
});

test('evaluates a flag of a source module with an input', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(
    page.getByText('Visitor: example-cookie-value in home'),
  ).toBeVisible();
});

test('evaluates a flag of a flags file', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(
    page.getByText('Section: example-cookie-value in marketing'),
  ).toBeVisible();
});

test('evaluates a flag of a TypedInMemoryProvider', async ({ page }) => {
  await page.goto(`http://localhost:${port}/`);
  await expect(page.getByText('Checkout layout: express')).toBeVisible();
});
