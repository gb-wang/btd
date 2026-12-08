import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Card 45 (GOAL-mail2 checks 2 and 4 for the reader): the calm reader on the home and in #mail, at 390 and 1440.
// Synthetic owner and fake Gmail only. Run: MATCH=reader.check.ts bunx playwright test --config e2e/pages.config.ts
// (AXE_PATH=<axe.min.js outside the repo> adds the axe scan, as in card 42.)
const H = { authorization: 'Bearer sk-demo-phase2' };
const AXE_PATH = process.env.AXE_PATH;
const ABOVE = ['Close', 'Archive', 'Snooze', 'More'];
const MORE = ['Reply all', 'Forward', 'Set aside', 'Remind me', 'Deadline', 'Labels', /^Mark (un)?read$/, /^(Star|Unstar)$/, 'Make a task',
  /^(Un)?[Bb]lock sender$/, 'Trash', 'Open in Gmail', /^(Original|Dark) colors$/, /^(Plain text|HTML)$/, 'Details'];

async function api<T = any>(request: APIRequestContext, path: string, body?: unknown): Promise<T> {
  const res = body === undefined ? await request.get(path, { headers: H }) : await request.post(path, { headers: H, data: body });
  expect(res.ok(), `${path} ${res.status()}`).toBeTruthy();
  return res.json() as Promise<T>;
}
type Row = { id: string; subject: string; starred?: boolean; unread?: boolean; from: { email: string } };
const inboxRows = async (request: APIRequestContext) => Object.values(await api<Record<string, Row[]>>(request, '/api/v1/mail/inbox')).flat().filter((r) => r?.id);
const rowOf = async (request: APIRequestContext, id: string) => (await inboxRows(request)).find((r) => r.id === id);

async function signIn(page: Page, hash: string) {
  await page.goto('/' + hash);
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
}

/** Visible enabled controls (button, link, combobox, textbox) in the reader that end above the first message body. */
const above = (reader: Locator) => reader.evaluate((root) => {
  // The thread starts at its first message or the folded older messages line; everything above it is the reader's chrome.
  const body = root.querySelector('.btd-mail-message, .btd-mail-older');
  if (!body) return null;
  const top = body.getBoundingClientRect().top;
  return [...root.querySelectorAll<HTMLElement>('button, a[href], select, input, textarea, [role=button], [role=combobox], [role=textbox]')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom <= top + 1 && !(e as HTMLButtonElement).disabled && getComputedStyle(e).visibility !== 'hidden'; })
    .map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim());
});

async function calm(reader: Locator) {
  await expect(reader.locator('.btd-mail-message .btd-mail-html-wrap, .btd-mail-message .btd-mail-text').first()).toBeVisible({ timeout: 15_000 });
  const names = await above(reader);
  expect(names, 'controls above the first body').not.toBeNull();
  expect(names!.length, `controls above the body: ${names!.join(', ')}`).toBeLessThanOrEqual(4);
  for (const n of names!) expect(ABOVE, `unexpected control above the body: ${n}`).toContain(n);
  for (const n of ABOVE) await expect(reader.getByRole('button', { name: n, exact: true })).toBeVisible();
  expect(await reader.evaluate((r) => r.scrollWidth <= r.clientWidth + 1 ? [] : [...r.querySelectorAll<HTMLElement>('*')].filter((e) => e.getBoundingClientRect().right > r.getBoundingClientRect().right + 1).slice(0, 4).map((e) => `${e.tagName}.${e.className} ${e.textContent} ${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)} in ${Math.round(r.getBoundingClientRect().right)} ${r.scrollWidth}/${r.clientWidth}`)), 'no sideways scroll in the reader').toEqual([]);
}

async function more(page: Page, reader: Locator) {
  await reader.getByRole('button', { name: 'More', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'More actions' });
  await expect(menu).toBeVisible();
  return menu;
}
const pick = async (page: Page, reader: Locator, name: string | RegExp) => (await more(page, reader)).getByRole('menuitem', { name, exact: typeof name === 'string' }).click();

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

async function quality(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no horizontal scroll`).toBe(true);
  expect(await page.evaluate(() => document.body.innerText.match(/\p{Extended_Pictographic}/gu) ?? []), `${name}: no emoji`).toEqual([]);
  const fonts = await page.evaluate(() => [...new Set([...document.querySelectorAll('[data-reader] *')].map((e) => getComputedStyle(e).fontFamily.split(',')[0]!.replace(/"/g, '').trim()))]);
  expect(fonts.every((f) => /^Geist( Mono)?$/.test(f)), `${name}: fonts ${fonts}`).toBe(true);
}

/** Opens the Leah thread in #mail; it carries a due date and 2 steps. */
async function openLeah(page: Page) {
  const mail = page.locator('[data-page="mail"]');
  await mail.getByRole('button', { name: 'Search', exact: true }).or(mail.getByRole('searchbox', { name: 'Search mail' })).first().click(); // card 48: an icon on a phone
    await mail.getByRole('searchbox', { name: 'Search mail' }).fill('Leah');
  await expect(mail.locator('[data-row]')).toHaveCount(1, { timeout: 20_000 });
  const id = (await mail.locator('[data-row]').first().getAttribute('data-row'))!;
  await mail.locator('[data-row]').first().click();
  const drawer = page.locator('[data-drawer]');
  await expect(drawer.getByRole('button', { name: 'Reply', exact: true })).toBeVisible({ timeout: 15_000 });
  return { drawer, id };
}

test.describe('card 45: calm mail reader', () => {
  const errors: string[] = [];
  const outside: string[] = [];
  let leah = '';
  test.beforeAll(async ({ request }) => {
    await api(request, '/api/v1/mail/sync', {});
    for (let i = 0; i < 40 && !leah; i++) {
      leah = (await inboxRows(request)).find((r) => /leah/i.test(JSON.stringify(r.from)))?.id ?? '';
      if (!leah) await new Promise((r) => setTimeout(r, 500));
    }
    expect(leah, 'fake Gmail has the Leah thread').not.toBe('');
    const d = new Date(Date.now() + 3 * 86_400_000);
    await api(request, '/api/v1/mail/due', { id: leah, date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` });
    await api(request, '/api/v1/mail/steps', { id: leah, steps: [{ text: 'Synthetic step one', done: false }, { text: 'Synthetic step two', done: true }] });
    const rows = await inboxRows(request);
    for (const r of rows.slice(0, 3)) await request.put('/api/v1/importance', { headers: H, data: { kind: 'mail', id: r.id, important: true, reason: 'Synthetic reader mark' } });
  });
  test.beforeEach(({ page }) => {
    errors.length = 0; outside.length = 0;
    const known = (t: string) => t.startsWith('Blocked script execution in \'about:srcdoc\'');
    page.on('console', (m) => { if (m.type() === 'error' && !known(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => { if (!known(e.message)) errors.push(e.message); });
    page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1:3120|data:|blob:|about:)/.test(r.url())) outside.push(r.url()); });
  });
  test.afterEach(() => { expect(errors).toEqual([]); expect(outside).toEqual([]); });

  test('#mail reader: 4 controls above the body, the due line opens the panel, More lists every action', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page, '#mail');
    const { drawer } = await openLeah(page);
    await calm(drawer);
    await expect(drawer.getByRole('textbox', { name: 'Add a step' })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(1);
    const line = drawer.getByRole('button', { name: /^Due .+ · 2 steps$/ });
    await expect(line).toBeVisible();
    await line.click();
    await expect(drawer.getByRole('textbox', { name: 'Add a step' })).toBeVisible();
    await expect(drawer.getByLabel('Due date')).toBeVisible();
    const menu = await more(page, drawer);
    for (const name of MORE) await expect(menu.getByRole('menuitem', { name, exact: typeof name === 'string' }), String(name)).toHaveCount(1);
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
    await quality(page, 'mail-more');
    await axe(page, 'more menu');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(drawer).toBeVisible();
    expect(await page.evaluate(() => [...document.querySelectorAll('[data-reader] *')].every((e) => { const s = getComputedStyle(e); return parseFloat(s.transitionDuration) === 0 || s.transitionDuration === '0s'; })), 'reduced motion').toBe(true);
    await quality(page, 'mail-reader');
    await axe(page, 'mail reader');
  });

  test('#mail reader: each More item works on fake Gmail', async ({ page, request }) => {
    await signIn(page, '#mail');
    const { drawer, id } = await openLeah(page);
    const reopen = async () => { await page.locator('[data-page="mail"] [data-row]').first().click(); await expect(drawer.getByRole('button', { name: 'Reply', exact: true })).toBeVisible({ timeout: 15_000 }); };
    const inInbox = async () => !!(await rowOf(request, id));
    const z = async () => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('z'); };

    const starred = !!(await rowOf(request, id))?.starred;
    await pick(page, drawer, /^(Star|Unstar)$/);
    await expect.poll(async () => !!(await rowOf(request, id))?.starred).toBe(!starred);
    await pick(page, drawer, /^Mark (un)?read$/);
    await expect.poll(async () => !!(await rowOf(request, id))?.unread).toBe(true);
    await pick(page, drawer, 'Labels');
    await expect(page.getByRole('menu', { name: 'Labels' })).toBeVisible();
    await page.keyboard.press('Escape');
    await pick(page, drawer, 'Details');
    await expect(drawer.locator('table.btd-mail-details').first()).toBeVisible();
    const colors = (await more(page, drawer)).getByRole('menuitem', { name: /^(Original|Dark) colors$/ });
    if (await colors.isEnabled()) { await colors.click(); await expect(drawer.locator('.btd-mail-html[data-colors="original"]').first()).toBeVisible(); }
    else await page.keyboard.press('Escape');
    expect(await (await more(page, drawer)).getByRole('menuitem', { name: 'Open in Gmail' }).getAttribute('href')).toContain('mail.google.com');
    await page.keyboard.press('Escape');
    await pick(page, drawer, 'Remind me');
    const remind = page.getByRole('menu', { name: 'Remind me if no reply' });
    await expect(remind).toBeVisible();
    await remind.getByRole('menuitem').first().click();
    await expect.poll(async () => !!(await api<{ remindAt?: string | null }>(request, '/api/v1/mail/thread?id=' + encodeURIComponent(id))).remindAt).toBe(true);
    await pick(page, drawer, 'Deadline');
    await expect(drawer.getByLabel('Due date')).toBeFocused();
    await pick(page, drawer, 'Make a task');
    await drawer.getByRole('button', { name: 'Make a task', exact: true }).click();
    const subject = (await api<{ subject: string }>(request, '/api/v1/mail/thread?id=' + encodeURIComponent(id))).subject;
    await expect.poll(async () => (await api<{ items: { name: string }[] }>(request, '/api/v1/work-items')).items.some((i) => i.name === subject)).toBe(true);
    for (const verb of ['Reply all', 'Forward']) {
      await pick(page, drawer, verb);
      await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
      await page.keyboard.press('Escape');
      const keep = page.getByRole('button', { name: 'Close and keep the draft' });
      if (await keep.count()) await keep.click();
      await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0);
    }
    // Leaving actions: the reader closes, z brings the thread back.
    for (const verb of ['Set aside', 'Trash', 'Archive', 'Snooze']) {
      if (verb === 'Archive') await drawer.getByRole('button', { name: 'Archive', exact: true }).click();
      else if (verb === 'Snooze') { await drawer.getByRole('button', { name: 'Snooze', exact: true }).click(); await page.getByRole('menu', { name: 'Snooze until' }).getByRole('menuitem').first().click(); }
      else await pick(page, drawer, verb);
      await expect(drawer).toHaveCount(0);
      await expect.poll(inInbox, { message: `${verb} left` }).toBe(false);
      await z();
      await expect.poll(inInbox, { message: `z after ${verb}`, timeout: 8000 }).toBe(true);
      await reopen();
    }
    await pick(page, drawer, /^Block sender$/);
    await expect.poll(inInbox).toBe(false);
    await z();
    await expect.poll(inInbox, { message: 'z after Block', timeout: 8000 }).toBe(true);
  });

  test('#mail reader: shortcuts keep working', async ({ page, request }) => {
    await signIn(page, '#mail');
    const { drawer, id } = await openLeah(page);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const starred = !!(await rowOf(request, id))?.starred;
    await page.keyboard.press('s');
    await expect.poll(async () => !!(await rowOf(request, id))?.starred).toBe(!starred);
    await page.keyboard.press('l');
    await expect(page.getByRole('menu', { name: 'Labels' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('h');
    await expect(page.getByRole('menu', { name: 'Snooze until' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('r');
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
    await page.keyboard.press('Escape');
    const keep = page.getByRole('button', { name: 'Close and keep the draft' });
    if (await keep.count()) await keep.click();
    await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('e');
    await expect(drawer).toHaveCount(0);
    await expect.poll(async () => !!(await rowOf(request, id))).toBe(false);
    await page.keyboard.press('z');
    await expect.poll(async () => !!(await rowOf(request, id)), { timeout: 8000 }).toBe(true);
  });

  test('home reader: 4 controls above the body, More opens, Archive then z', async ({ page, request }) => {
    const home = await api<{ toRead: { id: string }[] }>(request, '/api/v1/home');
    test.skip(!home.toRead.length, 'fake Gmail gave no thread to mark important');
    const id = home.toRead[0]!.id;
    await signIn(page, '');
    await expect(page.locator('[data-count="toDo"]')).toBeVisible();
    await page.locator('[data-chip="toRead"]').click();
    await page.locator(`.pv .row[data-id="${id}"]`).click();
    const reader = page.locator('section.reader[data-reader]');
    await calm(reader);
    await expect(reader.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(1);
    const menu = await more(page, reader);
    for (const name of MORE) await expect(menu.getByRole('menuitem', { name, exact: typeof name === 'string' }), String(name)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await quality(page, 'home-reader');
    await axe(page, 'home reader');
    await reader.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(reader).toHaveCount(0);
    await expect.poll(async () => !!(await rowOf(request, id))).toBe(false);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('z');
    await expect.poll(async () => !!(await rowOf(request, id)), { timeout: 8000 }).toBe(true);
  });
});
