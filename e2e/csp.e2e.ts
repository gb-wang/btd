import { expect, test, type Page } from '@playwright/test';

// Card 40 (audit 11): the app shell's Content-Security-Policy breaks nothing. Every frame (the mail HTML srcdoc frame too)
// reports CSP violations into window.__csp; the console catches any the listener misses. Synthetic demo server only.
const watch = async (page: Page) => {
  const console_: string[] = [];
  page.on('console', (m) => { if (/Content.Security.Policy/i.test(m.text())) console_.push(m.text()); });
  await page.addInitScript(() => {
    (window as any).__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => (window.top as any).__csp?.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return console_;
};
const violations = (page: Page) => page.evaluate(() => (window as any).__csp as string[]);

test('/, /raw and an HTML mail run with 0 CSP violations', async ({ page }) => {
  const logged = await watch(page);
  const response = await page.goto('/');
  expect(response?.headers()['content-security-policy']).toContain("script-src 'self'");
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(1500); // the app keeps a change stream open, so never network idle
  expect(await violations(page)).toEqual([]);

  // CSP_SHELL=1: the card 36 shell's build, where the old Mail page lives under /raw.
  await page.goto(process.env.CSP_SHELL ? '/raw#mail' : '/#mail');
  await page.getByRole('option', { name: /Code WARM/ }).click();
  await expect(page.locator('iframe')).toHaveCount(1, { timeout: 20_000 });
  const frame = page.frameLocator('iframe').first();
  await expect(frame.getByText('WARM', { exact: false }).first()).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500); // proxied images load; the mail page keeps its change stream open, so never network idle
  expect(await violations(page)).toEqual([]);

  await page.goto('/raw');
  await page.waitForLoadState('load');
  await page.waitForTimeout(1500);
  expect(await violations(page)).toEqual([]);
  expect(logged).toEqual([]);
});
