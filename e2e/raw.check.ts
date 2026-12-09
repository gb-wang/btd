import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { BASE, baseDist } from './raw.setup';

// GOAL-ui check 2 (card 32). Both sides run against the same synthetic server and the same fixed clock; the
// base side gets its page and files from the base build (raw.setup.ts) through request routing.
const BEARER = { authorization: 'Bearer sk-demo-phase2' };
const CLOCK = new Date('2026-12-08T10:00:00');

async function signIn(page: Page) {
  await page.clock.setFixedTime(CLOCK);
  await page.goto('/raw#settings');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
}

/** The page's visible text once it stops changing. */
async function settled(page: Page) {
  let last = '';
  let same = 0;
  for (let i = 0; i < 40 && same < 3; i++) {
    await page.waitForTimeout(250);
    const text = await page.locator('body').innerText();
    same = text === last && !text.includes('Loading your workspace') ? same + 1 : 0;
    last = text;
  }
  return last.replace(/[ \t]+/g, ' ').trim();
}

async function useBase(page: Page, on: boolean) {
  await page.unrouteAll({ behavior: 'wait' });
  if (!on) return;
  const dist = baseDist();
  const info = readFileSync(join(dist, 'build-info.json'), 'utf8');
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/version') return route.fulfill({ contentType: 'application/json', body: info });
    if (url.pathname.startsWith('/api/')) return route.continue();
    const file = url.pathname.includes('.') ? join(dist, url.pathname) : join(dist, 'index.html');
    if (!existsSync(file)) return route.continue();
    return route.fulfill({ path: file });
  });
}

test.describe(`card 32 against base ${BASE}`, () => {
  const errors: string[] = [];
  test.beforeEach(({ page }) => {
    errors.length = 0;
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test('every old page at /raw#<page> shows the same text as /#<page> at the base', async ({ page, request }) => {
    test.setTimeout(240_000); // card 44: 12 pages, each twice; about 96 s on a loaded 2 core machine, over the 90 s default
    const feed = await (await request.get('/api/v1/work-items', { headers: BEARER })).json() as { projects: { id: string }[]; items: { id: string }[] };
    const project = feed.projects[0]!.id;
    const item = feed.items[0]!.id;
    await signIn(page);
    const pages = ['#dashboard', '#calendar', '#items', `#project/${project}`, `#items/${item}`, `#calendar/${item}`, '#tasks',
      '#mail', '#screentime', '#agents', '#settings', '#menubar'];
    for (const hash of pages) {
      await useBase(page, true);
      await page.goto(`/${hash}`);
      await page.reload();
      const base = await settled(page);
      await expect(page.locator('input[name="password"]')).toHaveCount(0);
      expect(base.length, hash).toBeGreaterThan(20);
      await useBase(page, false);
      await page.goto(`/raw${hash}`);
      await page.reload();
      expect(new URL(page.url()).pathname).toBe('/raw');
      expect(await settled(page), hash).toBe(base);
    }
    // /raw/ (with the slash) loads the old App too.
    await page.goto('/raw/#items');
    await expect(page.getByRole('heading', { name: 'Work items' })).toBeVisible();
  });

  test('old hashes at / land on /raw#<same>; /#menubar stays and opens the panel', async ({ page, request }) => {
    const feed = await (await request.get('/api/v1/work-items', { headers: BEARER })).json() as { projects: { id: string }[]; items: { id: string }[] };
    await signIn(page);
    for (const hash of ['#dashboard', '#items', `#calendar/${feed.items[0]!.id}`, `#items/${feed.items[0]!.id}`, `#project/${feed.projects[0]!.id}`,
      '#mail/thread-1', `#tasks/${feed.items[0]!.id}`, '#screentime']) {
      await page.goto(`/${hash}`);
      await expect(page).toHaveURL((u) => u.pathname === '/raw' && u.hash === hash);
    }
    // The synthetic thread does not exist, so the old App's thread request answers 404, as it does at the base.
    const missing = errors.filter((e) => e.includes('#mail/thread-1') && e.includes('404'));
    expect(missing.length).toBeLessThanOrEqual(1);
    errors.splice(0, errors.length, ...errors.filter((e) => !missing.includes(e)));
    // A hash set later at / (the Mac shell does this for notifications) moves to /raw as well.
    await page.goto('/#home');
    await page.evaluate(() => { location.hash = '#dashboard'; });
    await expect(page).toHaveURL((u) => u.pathname === '/raw' && u.hash === '#dashboard');
    await page.goto('/#menubar');
    await expect(page.locator('[data-slot]')).toHaveCount(0);
    await expect(page).toHaveURL((u) => u.pathname === '/' && u.hash === '#menubar');
    await expect(page.locator('.btd-shell')).toHaveCount(0);
    expect((await settled(page)).length).toBeGreaterThan(0);
  });

  test('the new shell renders each slot, with a quiet link to /raw', async ({ page }) => {
    await signIn(page);
    // #settings and #calendar are slots now (no redirect); /raw#settings and /raw#calendar keep the old pages.
    for (const slot of ['home', 'mail', 'calendar', 'tasks', 'goals', 'screen', 'settings']) {
      await page.goto(`/#${slot}`);
      await expect(page.locator(`[data-slot="${slot}"]`)).toBeVisible();
      await expect(page).toHaveURL((u) => u.pathname === '/');
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    }
    await page.goto('/');
    await expect(page.locator('[data-slot="home"]')).toBeVisible();
    // The shell's tokens stay inside it: the old App's body keeps its look.
    expect(await page.locator('.btd-home').evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Geist');
    // Card 44: the link to /raw moved from the top bar into Settings > About.
    await expect(page.getByRole('navigation', { name: 'Top' }).getByRole('link', { name: 'raw' })).toHaveCount(0);
    await page.goto('/#settings/about');
    await page.getByRole('link', { name: 'Open the classic btd (/raw)' }).click();
    await expect(page).toHaveURL((u) => u.pathname === '/raw');
    await expect(page.locator('.btd-shell')).toBeVisible();
  });

  test('the new shell asks to sign in when signed out', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('input[name="username"]')).toBeVisible();
  });
});
