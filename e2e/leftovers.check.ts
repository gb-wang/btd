import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Card 50 (GOAL-mail2 checks 2, 4 and 6): the leftovers after cards 47 and 48, at 390 and 1440.
// a) the Sending toast lasts undoSendSeconds in the reader and in the list's composer; b) More > Mail settings;
// c) the Numbered list button is an icon (axe with Aa open); d) new mail from the list uses the calm composer;
// e) removing a to do has Undo and z; f) no Unsubscribe in More (the reader's data carries no unsubscribe link).
// Synthetic owner and fake Gmail only. Run: MATCH=leftovers.check.ts bunx playwright test --config e2e/pages.config.ts
// (AXE_PATH=<axe.min.js outside the repo> adds the axe scan.)
const H = { authorization: 'Bearer sk-demo-phase2' };
const AXE_PATH = process.env.AXE_PATH;
const KNOWN = (t: string) => t.startsWith('Blocked script execution in \'about:srcdoc\'');

async function api<T = any>(request: APIRequestContext, path: string, body?: unknown, method?: string): Promise<T> {
  const m = method ?? (body === undefined ? 'GET' : 'POST');
  const res = await request.fetch(path, { method: m, headers: H, ...(body === undefined ? {} : { data: body }) });
  expect(res.ok(), `${m} ${path} ${res.status()}`).toBeTruthy();
  return res.json() as Promise<T>;
}
const outbox = async (request: APIRequestContext) => (await api<{ id: string }[]>(request, '/api/v1/mail/outbox')).length;

async function signIn(page: Page, hash = '#mail/inbox') {
  await page.goto('/' + hash);
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
}
async function openBy(page: Page, q: string) {
  const mail = page.locator('[data-page="mail"]');
  await mail.getByRole('button', { name: 'Search', exact: true }).or(mail.getByRole('searchbox', { name: 'Search mail' })).first().click();
  await mail.getByRole('searchbox', { name: 'Search mail' }).fill(q);
  await expect(mail.locator('[data-row]').first()).toBeVisible({ timeout: 20_000 });
  await mail.locator('[data-row]').first().click();
  const drawer = page.locator('[data-drawer]');
  await expect(drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ })).toBeVisible({ timeout: 15_000 });
  return drawer;
}
async function more(page: Page, reader: Locator) {
  await reader.getByRole('button', { name: 'More', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'More actions' });
  await expect(menu).toBeVisible();
  return menu;
}
async function axe(page: Page, label: string) {
  if (!AXE_PATH) return;
  const bad = await page.evaluate(async (code) => {
    // eslint-disable-next-line no-eval
    if (!(window as any).axe) (0, eval)(code);
    const r = await (window as any).axe.run(document, { resultTypes: ['violations'] });
    return r.violations.filter((v: any) => v.impact === 'serious' || v.impact === 'critical').map((v: any) => `${v.impact} ${v.id}: ${v.nodes.slice(0, 2).map((n: any) => n.target.join(' ')).join(' | ')}`);
  }, readFileSync(AXE_PATH, 'utf8'));
  expect(bad, `axe ${label}`).toEqual([]);
}
const blurThenZ = async (page: Page) => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('z'); };

test.describe('card 50: leftovers', () => {
  const errors: string[] = [];
  const outside: string[] = [];
  test.beforeAll(async ({ request }) => { await api(request, '/api/v1/mail/sync', {}); });
  test.beforeEach(({ page }) => {
    errors.length = 0; outside.length = 0;
    page.on('console', (m) => { if (m.type() === 'error' && !KNOWN(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => { if (!KNOWN(e.message)) errors.push(e.message); });
    page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1:3120|data:|blob:|about:)/.test(r.url())) outside.push(r.url()); });
  });
  test.afterEach(() => { expect(errors).toEqual([]); expect(outside).toEqual([]); });

  test('a) the Sending toast lasts undoSendSeconds (20 s) in the reader and in the list composer, and Undo still cancels', async ({ page, request }) => {
    test.setTimeout(150_000);
    const before = await api(request, '/api/v1/mail/settings');
    await api(request, '/api/v1/mail/settings', { ...before, undoSendSeconds: 20 }, 'PUT');
    try {
      await signIn(page);
      // Reader: reply on the Leah thread.
      const drawer = await openBy(page, 'Leah');
      await drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ }).click();
      await page.getByRole('textbox', { name: 'Message' }).click();
      await page.keyboard.type('Synthetic reply for the undo send hold');
      await page.locator('.btd-mail-compose').getByRole('button', { name: 'Send', exact: true }).click();
      const sending = drawer.locator('.btd-mail-toast').filter({ hasText: 'Sending in' });
      await expect(sending).toBeVisible();
      await expect.poll(() => outbox(request)).toBe(1);
      await page.waitForTimeout(12_000);
      await expect(sending, 'still sending after 12 s of a 20 s hold').toBeVisible();
      await expect(drawer.locator('.btd-mail-toast').filter({ hasText: /^Sent$/ })).toHaveCount(0);
      await sending.getByRole('button', { name: 'Undo' }).click();
      await expect.poll(() => outbox(request)).toBe(0);
      await page.getByRole('button', { name: 'Close and keep the draft' }).click();
      await drawer.getByRole('button', { name: /^(Close|Back to Mail)$/ }).click();
      await expect(page.locator('[data-drawer]')).toHaveCount(0);

      // List: new mail from Compose.
      await page.getByRole('button', { name: 'Compose', exact: true }).click();
      const box = page.locator('.btd-mail-compose');
      await box.getByRole('combobox', { name: 'To' }).fill('hold.check@synthetic.example,');
      await box.getByRole('textbox', { name: 'Subject' }).fill('Synthetic hold check');
      await box.getByRole('textbox', { name: 'Message' }).click();
      await page.keyboard.type('Synthetic body');
      await box.getByRole('button', { name: 'Send', exact: true }).click();
      const toast = page.locator('.pg-toasts');
      await expect(toast).toContainText('Sending');
      await expect.poll(() => outbox(request)).toBe(1);
      await page.waitForTimeout(12_000);
      await expect(toast, 'the list toast stays while the server still holds the mail').toContainText('Sending');
      await toast.getByRole('button', { name: /Undo/ }).click();
      await expect.poll(() => outbox(request)).toBe(0);
      await page.getByRole('button', { name: 'Close and keep the draft' }).click();
    } finally {
      await api(request, '/api/v1/mail/settings', before, 'PUT');
    }
  });

  test('b) More > Mail settings opens /#settings/mail', async ({ page }) => {
    await signIn(page);
    const drawer = await openBy(page, 'Leah');
    await (await more(page, drawer)).getByRole('menuitem', { name: 'Mail settings' }).click();
    await expect(page).toHaveURL((u) => u.hash.startsWith('#settings/mail'));
    await expect(page.locator('[data-slot="settings"] [data-section="mail/mail"]')).toBeVisible();
  });

  test('c) the Numbered list button is an icon with its name, so axe passes with Aa open', async ({ page }) => {
    await signIn(page);
    const drawer = await openBy(page, 'Leah');
    await drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ }).click();
    await page.getByRole('button', { name: 'Formatting' }).click();
    const bar = page.getByRole('toolbar', { name: 'Formatting' });
    await expect(bar).toBeVisible();
    const numbered = bar.getByRole('button', { name: 'Numbered list', exact: true });
    await expect(numbered.locator('svg')).toHaveCount(1);
    expect((await numbered.textContent())?.trim()).toBe('');
    await axe(page, 'composer with Aa open');
    await page.getByRole('button', { name: 'Close and keep the draft' }).click();
  });

  test('d) new mail from the list uses the calm composer: Aa and one Cc Bcc toggle', async ({ page }) => {
    await signIn(page);
    await page.getByRole('button', { name: 'Compose', exact: true }).click();
    const box = page.locator('.btd-mail-compose');
    await expect(box.getByRole('combobox', { name: 'To' })).toBeVisible();
    await expect(box.getByRole('button', { name: 'Formatting' })).toBeVisible();
    await expect(box.getByRole('toolbar', { name: 'Formatting' })).toHaveCount(0);
    await expect(box.getByRole('button', { name: 'Cc and Bcc' })).toHaveCount(0);
    const toggle = box.getByRole('button', { name: 'Cc Bcc', exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(box.getByRole('combobox', { name: 'Cc', exact: true })).toBeVisible();
    await toggle.click();
    await expect(box.getByRole('combobox', { name: 'Cc', exact: true })).toHaveCount(0);
    await expect(box.getByRole('textbox', { name: 'Subject' }), 'new mail keeps its subject field').toBeVisible();
    await axe(page, 'list composer');
    await box.getByRole('button', { name: 'Close and keep the draft' }).click();
  });

  test('e) removing a to do from the pill shows Undo, and z brings it back', async ({ page, request }) => {
    await signIn(page);
    type R = { id: string; subject: string; from: { email: string }; due?: unknown; steps?: unknown; newSender?: boolean; remindAt?: unknown };
    const plain = (await api<Record<string, R[]>>(request, '/api/v1/mail/inbox')).people
      .filter((r) => !r.due && !r.steps && !r.newSender && !r.remindAt && !/leah|nora/i.test(JSON.stringify(r.from))).at(-1)!;
    const subject = plain.subject;
    type Feed = { items: { id: string; name: string; archived_at?: string | null; completed_at?: string | null }[] };
    const item = async () => (await api<Feed>(request, '/api/v1/work-items')).items.find((i) => i.name === subject && !i.archived_at && !i.completed_at);
    for (let it = await item(); it; it = await item()) await api(request, '/api/v1/work-items/delete', { id: it.id });
    const drawer = await openBy(page, subject);
    await drawer.getByRole('button', { name: 'To do', exact: true }).click();
    await expect.poll(async () => !!(await item())).toBe(true);
    const pill = drawer.locator('[data-pills]').getByRole('button', { name: /^To do: / });
    await pill.click();
    await page.getByRole('menu', { name: 'To do' }).getByRole('menuitem', { name: 'Remove' }).click();
    await expect.poll(async () => !!(await item())).toBe(false);
    const toast = drawer.locator('.btd-mail-toast').filter({ hasText: 'Removed the to do' });
    await expect(toast).toBeVisible();
    await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible();
    await blurThenZ(page);
    await expect.poll(async () => !!(await item())).toBe(true);
    await expect(drawer.locator('[data-pills]').getByRole('button', { name: /^To do: / })).toBeVisible();
    // Toast Undo works too.
    await drawer.locator('[data-pills]').getByRole('button', { name: /^To do: / }).click();
    await page.getByRole('menu', { name: 'To do' }).getByRole('menuitem', { name: 'Remove' }).click();
    await expect.poll(async () => !!(await item())).toBe(false);
    await drawer.locator('.btd-mail-toast').filter({ hasText: 'Removed the to do' }).getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => !!(await item())).toBe(true);
    const left = await item(); if (left) await api(request, '/api/v1/work-items/delete', { id: left.id });
  });

  test('f) More has no Unsubscribe: the thread data carries no unsubscribe link', async ({ page, request }) => {
    await signIn(page);
    const drawer = await openBy(page, 'Quiet interfaces');
    const thread = JSON.stringify(await api(request, `/api/v1/mail/thread?id=${encodeURIComponent((await page.locator('[data-drawer] section.reader[data-reader]').getAttribute('data-reader'))!)}`));
    expect(/unsubscribe/i.test(thread), 'the reader data has no unsubscribe link').toBe(false);
    const menu = await more(page, drawer);
    await expect(menu.getByRole('menuitem', { name: /unsubscribe/i })).toHaveCount(0);
  });
});
