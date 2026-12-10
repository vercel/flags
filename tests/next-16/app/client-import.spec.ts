import { expect, test } from '@playwright/test';
import { port } from '../port';

test('a client component reads the data of a flag of a flags file', async ({
  page,
}) => {
  await page.goto(`http://localhost:${port}/client-import`);
  await expect(page.getByText('Key: section-visitor')).toBeVisible();
  await expect(page.getByText('Default value: unknown')).toBeVisible();
});
