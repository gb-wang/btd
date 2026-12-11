import { expect, test } from '@playwright/test';

// Synthetic credentials from docs/LOCAL-DEVELOPMENT.md; they exist only with BTD_LOCAL_DEMO=1.
test('signs in with the synthetic owner and lands on work items', async ({ page }) => {
  await page.goto('/#tasks/views/board');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Work items' })).toBeVisible();
});
