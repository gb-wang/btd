import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// btd-export card 14: Settings, General, Export data downloads the whole account as one zip.
test('export everything downloads a zip with a manifest', async ({ page }) => {
  await page.goto('/#tasks/views/board');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Work items' })).toBeVisible();
  await page.goto('/?settings=general&section=export#settings');
  await expect(page).toHaveURL(/#settings\/connections\/data$/);
  const button = page.getByRole('button', { name: 'Export everything' });
  const box = await button.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(page.viewportSize()!.width < 768 ? 44 : 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect(download.suggestedFilename()).toMatch(/^btd-export-\d{4}-\d{2}-\d{2}\.zip$/);
  const zip = await readFile((await download.path())!);
  // A stored zip: the first entry's local header is followed by manifest.json's bytes as is.
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  const nameLength = zip.readUInt16LE(26), size = zip.readUInt32LE(18);
  expect(zip.subarray(30, 30 + nameLength).toString()).toBe('manifest.json');
  const manifest = JSON.parse(zip.subarray(30 + nameLength, 30 + nameLength + size).toString());
  expect(manifest.format).toBe(1);
  expect(manifest.files.filter((f: { name: string }) => f.name.startsWith('tables/')).length).toBeGreaterThan(0);
  await expect(button).toBeEnabled();
});
