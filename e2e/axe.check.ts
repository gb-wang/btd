import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// GOAL-ui check 6 (card 42): axe finds 0 serious or critical issues on every new shell page and state, at 390 and 1440.
// axe-core is not a repo dependency; point AXE_PATH at an axe.min.js outside the repo. Synthetic server, fake Gmail.
// Run: AXE_PATH=<axe.min.js> MATCH=axe.check.ts bunx playwright test --config e2e/pages.config.ts
const AXE_PATH = process.env.AXE_PATH;
const H = { authorization: 'Bearer sk-demo-phase2' };

async function seed(request: APIRequestContext) {
  await request.post('/api/v1/mail/sync', { headers: H, data: {} });
  let rows: { id: string }[] = [];
  for (let i = 0; i < 40 && !rows.length; i++) {
    const inbox = await (await request.get('/api/v1/mail/inbox', { headers: H })).json() as Record<string, { id: string }[]>;
    rows = Object.values(inbox).flat().filter((r) => r?.id);
    if (!rows.length) await new Promise((r) => setTimeout(r, 500));
  }
  for (const r of rows.slice(0, 2)) await request.put('/api/v1/importance', { headers: H, data: { kind: 'mail', id: r.id, important: true, reason: 'Synthetic axe mark' } });
}

async function serious(page: Page, src: string) {
  return page.evaluate(async (code) => {
    // eslint-disable-next-line no-eval
    if (!(window as any).axe) (0, eval)(code);
    const r = await (window as any).axe.run(document, { resultTypes: ['violations'] });
    return r.violations.filter((v: any) => v.impact === 'serious' || v.impact === 'critical')
      .map((v: any) => `${v.impact} ${v.id} x${v.nodes.length}: ${v.nodes.slice(0, 2).map((n: any) => n.target.join(' ')).join(' | ')}`);
  }, src);
}

test('axe: 0 serious or critical on the home, its lists, the reader, a reply, #mail, #tasks, #goals and #screen', async ({ page, request }) => {
  test.skip(!AXE_PATH, 'set AXE_PATH to an axe.min.js outside the repo');
  const src = readFileSync(AXE_PATH!, 'utf8');
  await seed(request);
  await page.goto('/raw#settings');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
  const reader = page.locator('section.reader[data-reader]');
  const states: [string, () => Promise<unknown>][] = [
    ['home', async () => { await page.goto('/'); await expect(page.locator('[data-count="toDo"]')).toBeVisible(); }],
    ['home toRead', () => page.locator('[data-chip="toRead"]').click()],
    ['home toDo', () => page.locator('[data-chip="toDo"]').click()],
    ['home toReview', () => page.locator('[data-chip="toReview"]').click()],
    ['home reader', async () => {
      await page.locator('[data-chip="toRead"]').click();
      await page.locator('.pv .row').first().click();
      await expect(reader.getByRole('button', { name: /^Reply to .+…$|^Reply$/ }).first()).toBeVisible({ timeout: 15_000 });
    }],
    ['home reply', async () => { await reader.getByRole('button', { name: /^Reply to .+…$|^Reply$/ }).first().click(); await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible(); }],
    ['mail', async () => { await page.goto('/#mail'); await expect(page.locator('[data-page="mail"] [data-row]').first()).toBeVisible({ timeout: 20_000 }); }],
    ['mail reader', async () => { await page.locator('[data-page="mail"] [data-row]').first().click(); await expect(page.locator('[data-drawer]')).toBeVisible(); }],
    ['tasks', async () => { await page.goto('/#tasks'); await expect(page.locator('[data-page="tasks"]')).toBeVisible(); }],
    ['goals', async () => { await page.goto('/#goals'); await expect(page.locator('[data-page="goals"], [data-slot="goals"]').first()).toBeVisible(); }],
    ['screen', async () => { await page.goto('/#screen'); await expect(page.locator('[data-page="screen"], [data-slot="screen"]').first()).toBeVisible(); }],
  ];
  const found: string[] = [];
  for (const [name, go] of states) {
    await go();
    await page.waitForTimeout(2500); // entrances finish before contrast is measured
    for (const v of await serious(page, src)) found.push(`${name}: ${v}`);
  }
  expect(found).toEqual([]);
});
