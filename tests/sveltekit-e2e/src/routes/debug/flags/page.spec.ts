import { expect, test } from '@playwright/test';
import { port } from '../../../port';

test('shows the manifest of getManifest in a page', async ({ page }) => {
  await page.goto(`http://localhost:${port}/debug/flags`);
  await expect(page.getByText('Flag showDashboard: boolean')).toBeVisible();
  await expect(
    page.getByText('Flag section-visitor: string from visitor'),
  ).toBeVisible();
});
