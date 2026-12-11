import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Card 48 (GOAL-mail2 check 6, list part): the #mail list as Studio's A5, at 390 and 1440. Synthetic owner and fake
// Gmail only. Run: AXE_PATH=<axe.min.js outside the repo> MATCH=list.check.ts bunx playwright test --config e2e/pages.config.ts
const H = { authorization: 'Bearer sk-demo-phase2' };
const AXE_PATH = process.env.AXE_PATH;
type Row = { id: string; subject: string; from: { email: string }; snoozedUntil?: string | null };

async function api<T = any>(request: APIRequestContext, path: string, body?: unknown): Promise<T> {
  const res = body === undefined ? await request.get(path, { headers: H }) : await request.post(path, { headers: H, data: body });
  expect(res.ok(), `${path} ${res.status()}`).toBeTruthy();
  return res.json() as Promise<T>;
}
const inbox = async (request: APIRequestContext) => Object.values(await api<Record<string, Row[]>>(request, '/api/v1/mail/inbox')).flat().filter((r) => r?.id);
const inInbox = (request: APIRequestContext, id: string) => async () => (await inbox(request)).some((r) => r.id === id);

async function signIn(page: Page) {
  await page.goto('/#mail/inbox');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const mail = page.locator('[data-page="mail"]');
  await expect(mail.locator('[data-row]').first()).toBeVisible({ timeout: 20_000 });
  return mail;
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

/** A finger drag across the row by a share of its width (negative: to the left), through Chrome's touch input. */
async function swipe(page: Page, row: Locator, share: number) {
  const b = (await row.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const y = b.y + b.height / 2, x0 = b.x + b.width / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (b.width * share * i) / 8, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test.describe('card 48: the A5 mail list', () => {
  let errors: string[] = [];
  let outside: string[] = [];
  test.beforeEach(async ({ page }) => {
    errors = []; outside = [];
    page.on('console', (m) => { if (m.type() === 'error' && !/Blocked script execution in 'about:srcdoc'/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1:3120|data:|blob:)/.test(r.url())) outside.push(r.url()); });
  });
  test.afterEach(() => { expect(errors).toEqual([]); expect(outside).toEqual([]); });

  test('header: folder title with its menu, count, search, settings, Compose; tabs only in Inbox; no type tags', async ({ page }, info) => {
    const phone = info.project.name.startsWith('phone');
    const mail = await signIn(page);
    const head = mail.locator('.pg-head');
    await expect(head.getByRole('heading', { level: 1 })).toHaveText(/^Inbox/);
    await expect(head.locator('.pg-count')).toHaveText(/^\d+$/);
    await expect(head.getByRole('link', { name: 'Mail settings' })).toHaveAttribute('href', '#settings/mail');
    // The long placeholder is gone; the search operators sit in the field's tooltip.
    if (phone) {
      await expect(mail.getByRole('searchbox', { name: 'Search mail' })).toHaveCount(0);
      await head.getByRole('button', { name: 'Search', exact: true }).click();
      await expect(mail.getByRole('searchbox', { name: 'Search mail' })).toBeFocused();
    }
    const search = mail.getByRole('searchbox', { name: 'Search mail' });
    await expect(search).toBeVisible();
    expect((await search.getAttribute('placeholder')) ?? '').toMatch(/^Search$/);
    expect(await search.getAttribute('title')).toMatch(/from:/);
    // Compose: in the header on a wide screen, a round floating button on a phone.
    const compose = page.getByRole('button', { name: 'Compose', exact: true });
    await expect(compose).toBeVisible();
    if (phone) expect(await compose.evaluate((e) => getComputedStyle(e).position)).toBe('fixed');
    // Plain tabs: no pill border, no counts; the pressed one carries the underline.
    const tabs = mail.getByRole('navigation', { name: 'Mail filters' });
    await expect(tabs.getByRole('button')).toHaveCount(5);
    for (const b of await tabs.getByRole('button').all()) {
      expect(await b.evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe('0px');
      await expect(b).toHaveText(/^[A-Za-z]+$/);
    }
    // No notification or newsletter tags on the rows.
    expect(await mail.locator('[data-row]').evaluateAll((rows) => rows.filter((r) => /\b(notification|newsletter)s?\b/i.test(r.querySelector('.pr-main')?.textContent?.replace(r.querySelector('.pr-sub')?.textContent ?? '', '').replace(r.querySelector('.pr-snip')?.textContent ?? '', '') ?? '')).length)).toBe(0);
    await axe(page, 'list');
    // The folder menu: Archive has no tabs; back to Inbox brings them back.
    await head.getByRole('button', { name: /^Folder: Inbox/ }).click();
    const menu = page.getByRole('menu', { name: 'Folders' });
    await expect(menu.getByRole('menuitem', { name: 'New senders' })).toBeVisible();
    await axe(page, 'folder menu');
    await menu.getByRole('menuitem', { name: 'Archive', exact: true }).click();
    await expect(head.getByRole('heading', { level: 1 })).toHaveText(/^Archive/);
    await expect(tabs).toHaveCount(0);
    await head.getByRole('button', { name: /^Folder: Archive/ }).click();
    await page.getByRole('menu', { name: 'Folders' }).getByRole('menuitem', { name: 'Inbox', exact: true }).click();
    await expect(head.getByRole('heading', { level: 1 })).toHaveText(/^Inbox/);
    await expect(mail.getByRole('navigation', { name: 'Mail filters' })).toHaveCount(1);
    // Compose opens the editor.
    await page.getByRole('button', { name: 'Compose', exact: true }).click();
    const editor = page.getByRole('dialog', { name: 'New message' });
    await expect(editor).toBeVisible();
    if (phone) await expect(page.locator('.pg-fab')).toBeHidden();
    await axe(page, 'composer');
    await editor.getByRole('button', { name: /^(Close|Discard)/ }).first().click();
    await expect(editor).toHaveCount(0);
  });

  test('rows: hover shows Archive and Snooze only; Archive then z restores', async ({ page, request }, info) => {
    test.skip(info.project.name.startsWith('phone'), 'a phone has no hover; swipes cover it');
    const mail = await signIn(page);
    const id = (await inbox(request)).find((r) => !/Leah/.test(r.subject))!.id;
    const row = mail.locator(`[data-row="${id}"]`);
    await row.hover();
    const acts = row.locator('.pr-acts button');
    await expect(acts).toHaveCount(2);
    expect(await acts.evaluateAll((b) => b.map((e) => e.getAttribute('aria-label')!.split(':')[0]))).toEqual(['Archive', 'Snooze']);
    await acts.first().click();
    await expect(row).toHaveCount(0);
    await expect.poll(inInbox(request, id)).toBe(false);
    await page.keyboard.press('z');
    await expect.poll(inInbox(request, id), { timeout: 5000 }).toBe(true);
    await expect(row).toHaveCount(1);
  });

  test('bulk bar: icons Archive, Snooze, Read, Trash, More, then Select all and Clear; bulk Archive then z', async ({ page, request }, info) => {
    const phone = info.project.name.startsWith('phone');
    const mail = await signIn(page);
    const ids = (await inbox(request)).filter((r) => !/Leah/.test(r.subject)).slice(0, 2).map((r) => r.id);
    for (const id of ids) await mail.locator(`[data-row="${id}"] .pr-pick`).click();
    const bar = mail.getByRole('toolbar', { name: 'Selected mail' });
    await expect(bar).toBeVisible();
    await expect(bar).toContainText('2 selected');
    const icons = bar.locator('button.pg-icon');
    expect(await icons.evaluateAll((b) => b.map((e) => e.getAttribute('aria-label')))).toEqual(['Archive', 'Snooze', expect.stringMatching(/^Mark (read|unread)$/), 'Trash', 'More'] as never);
    for (const b of await icons.all()) {
      expect(await b.locator('svg').count()).toBe(1);
      expect((await b.innerText()).trim()).toBe('');
    }
    await expect(bar.getByRole('button', { name: 'Select all', exact: true })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Clear', exact: true })).toBeVisible();
    if (phone) await expect(page.locator('.pg-fab')).toBeHidden();
    await axe(page, 'bulk bar');
    await bar.getByRole('button', { name: 'Archive', exact: true }).click();
    for (const id of ids) await expect.poll(inInbox(request, id)).toBe(false);
    await expect(bar).toHaveCount(0);
    if (phone) await expect(page.locator('.pg-fab')).toBeVisible();
    await page.keyboard.press('z');
    for (const id of ids) await expect.poll(inInbox(request, id), { timeout: 5000 }).toBe(true);
    // Select all and Clear.
    await mail.locator('[data-row] .pr-pick').first().click();
    await bar.getByRole('button', { name: 'Select all', exact: true }).click();
    await expect(bar).toContainText(`${await mail.locator('[data-row]').count()} selected`);
    await bar.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(bar).toHaveCount(0);
  });

  test('gatekeeper: one quiet line opens the New senders folder', async ({ page, request }) => {
    const row = (await inbox(request)).find((r) => !/Leah/.test(r.subject))!;
    await api(request, '/api/v1/mail/senders', { email: row.from.email, status: 'new' });
    try {
      const mail = await signIn(page);
      const line = mail.locator('.pg-gate');
      await expect(line).toHaveCount(1);
      await expect(line).toHaveText(/^\d+ new senders? waiting · Review$/);
      await line.getByRole('button', { name: 'Review' }).click();
      await expect(mail.locator('.pg-head').getByRole('heading', { level: 1 })).toHaveText(/^New senders/);
      await expect(mail.locator(`[data-row="${row.id}"]`)).toBeVisible();
      await expect(line).toHaveCount(0);
    } finally { await api(request, '/api/v1/mail/senders', { email: row.from.email, status: 'allowed' }); }
  });

  test('phone: swipe left archives and z restores; swipe right snoozes; a short drag springs back', async ({ page, request }, info) => {
    test.skip(!info.project.name.startsWith('phone'), 'touch swipes are the phone path');
    const mail = await signIn(page);
    const [a, b] = (await inbox(request)).filter((r) => !/Leah/.test(r.subject));
    const rowA = mail.locator(`[data-row="${a!.id}"]`);
    await swipe(page, rowA, -0.15);
    await page.waitForTimeout(400);
    await expect(rowA).toHaveCount(1);
    expect(await inInbox(request, a!.id)()).toBe(true);
    await swipe(page, rowA, -0.6);
    await expect.poll(inInbox(request, a!.id)).toBe(false);
    await expect(page.locator('.ptoast')).toContainText('Archived');
    await page.keyboard.press('z');
    await expect.poll(inInbox(request, a!.id), { timeout: 5000 }).toBe(true);
    const rowB = mail.locator(`[data-row="${b!.id}"]`);
    await swipe(page, rowB, 0.6);
    await expect.poll(inInbox(request, b!.id)).toBe(false);
    await expect(page.locator('.ptoast')).toContainText('Snoozed');
    await page.keyboard.press('z');
    await expect.poll(inInbox(request, b!.id), { timeout: 5000 }).toBe(true);
  });

  test('toasts sit at the top while a thread is open; the floating Compose hides with it', async ({ page, request }, info) => {
    const phone = info.project.name.startsWith('phone');
    const mail = await signIn(page);
    const rows = (await inbox(request)).filter((r) => !/Leah/.test(r.subject));
    const id = rows[0]!.id;
    // Leave a list toast, then open a thread while it shows.
    await mail.locator(`[data-row="${id}"] .pr-pick`).click();
    await mail.getByRole('toolbar', { name: 'Selected mail' }).getByRole('button', { name: /^Mark (un)?read$/ }).click();
    await expect(page.locator('.ptoast')).toBeVisible();
    await mail.locator(`[data-row="${rows[1]!.id}"] .pr-open`).click();
    const drawer = page.locator('[data-drawer]');
    await expect(drawer.getByRole('button', { name: 'Archive', exact: true }).first()).toBeVisible({ timeout: 15_000 });
    if (phone) await expect(page.locator('.pg-fab')).toBeHidden();
    const vh = page.viewportSize()!.height;
    const toast = page.locator('.ptoast');
    await expect(toast).toBeVisible();
    expect((await toast.boundingBox())!.y, 'list toast while reading').toBeLessThan(vh / 3);
    // The reader's own toast (Star from More, then z: "Undone: …") sits at the top of the drawer too.
    await drawer.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: /^(Star|Unstar)$/ }).click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('z');
    const own = drawer.locator('.btd-mail-toast').first();
    await expect(own).toContainText('Undone');
    expect((await own.boundingBox())!.y, 'reader toast').toBeLessThan(vh / 3);
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    if (phone) await expect(page.locator('.pg-fab')).toBeVisible();
  });
});
