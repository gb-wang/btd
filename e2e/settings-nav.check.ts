import { expect, test, type Page } from '@playwright/test';

// Verifier, card 46 (GOAL-mail2 check 3): leaving Settings. Once the page has loaded on a Settings address (a reload, a
// bookmark, a link from outside), every way out lands on Settings > Connections instead: the top bar Mail and Tasks
// links, the btd home link, the browser's back button and a typed address. Likely cause: SettingsSlot's hashchange
// listener reads the new hash (#mail) as a Settings address with no category, settingsAddress() falls back to
// connections/overview, and its effect replaceState()s that before the shell unmounts the slot.
// Card 51 (builder-1): the verifier's repro, plus a reload on every section then leaving, and bare #settings opens Mail.
// Run: MATCH=settings-nav.check.ts bunx playwright test --config e2e/pages.config.ts
const WAYS: [string, string, (page: import('@playwright/test').Page) => Promise<unknown>][] = [
  ['top bar Mail', '#mail', (p) => p.getByRole('navigation', { name: 'Top' }).getByRole('link', { name: 'Mail', exact: true }).click()],
  ['top bar Tasks', '#tasks', (p) => p.getByRole('navigation', { name: 'Top' }).getByRole('link', { name: 'Tasks', exact: true }).click()],
  ['btd home link', '#home', (p) => p.getByRole('link', { name: 'btd home' }).click()],
  ['browser back', '#mail', (p) => p.goBack()],
  ['typed #mail', '#mail', (p) => p.evaluate(() => { location.hash = '#mail'; })],
];

test('after a reload on Settings, each way out of Settings leaves Settings', async ({ page }, info) => {
  test.setTimeout(240_000);
  await page.goto('/#mail');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
  const landed: string[] = [];
  for (const [name, want, go] of WAYS) {
    await page.goto('/#mail'); await page.waitForTimeout(600);
    await page.goto('/#settings/mail/reading'); await page.reload();
    await expect(page.locator('[data-slot="settings"] [data-section="mail/mail"]')).toBeVisible({ timeout: 15_000 });
    await go(page); await page.waitForTimeout(1500);
    const hash = new URL(page.url()).hash;
    landed.push(`${name}: ${hash}${hash.startsWith(want) ? '' : ` (wanted ${want})`}`);
  }
  console.log(`${info.project.name}\n${landed.join('\n')}`);
  expect(landed.filter((l) => l.includes('wanted'))).toEqual([]);
});

const signIn = async (page: Page) => {
  await page.goto('/#mail');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
};

test('card 51: a reload on every Settings section, then the top bar Mail, leaves Settings', async ({ page }) => {
  test.setTimeout(600_000);
  await signIn(page);
  const stuck: string[] = [];
  const hrefs = async (nav: string) => page.getByRole('navigation', { name: nav }).locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
  await page.goto('/#settings');
  const sections: string[] = [];
  for (const cat of await hrefs('Settings categories')) {
    await page.goto(`/${cat}`); await expect(page.locator(`[data-slot="settings"] [data-section^="${cat.split('/')[1]}/"]`)).toBeVisible();
    const tabs = await page.locator('.set-tabs a').evaluateAll((as) => as.map((a) => a.getAttribute('href')!));
    sections.push(...(tabs.length ? tabs : [cat]));
  }
  expect(sections.length).toBeGreaterThan(10);
  for (const href of sections) {
    const [, cat, tab = ''] = href.slice(1).split('/'); const at = `${cat}/${tab}`;
    await page.goto(`/${href}`); await page.reload();
    await expect(page.locator(`[data-slot="settings"] [data-section="${at}"]`)).toBeVisible({ timeout: 15_000 });
    await page.getByRole('navigation', { name: 'Top' }).getByRole('link', { name: 'Mail', exact: true }).click();
    await expect(page.locator('[data-slot="settings"]')).toHaveCount(0);
    const hash = new URL(page.url()).hash;
    if (hash !== '#mail') stuck.push(`${at}: ${hash}`);
  }
  expect(stuck).toEqual([]);
});

test('card 51: a bare #settings opens Mail, after a load and from the shell', async ({ page }) => {
  await signIn(page);
  const phone=page.viewportSize()!.width<=720;
  await page.goto('/#settings'); await page.reload();
  await expect(page.locator(phone ? '.set-index' : '[data-section="mail/mail"]')).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL((u) => u.hash === (phone ? '#settings' : '#settings/mail/mail'));
  await page.goto('/#mail'); await page.evaluate(() => { location.hash = '#settings'; });
  await expect(page.locator(phone ? '.set-index' : '[data-section="mail/mail"]')).toBeVisible({ timeout: 15_000 });
});
