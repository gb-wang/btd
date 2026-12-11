import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Card 45 (GOAL-mail2 checks 2 and 4 for the reader), card 47 (check 2 round 2, A5: To do on the bar, state pills, reply bar, Aa and Cc Bcc).: the calm reader on the home and in #mail, at 390 and 1440.
// Synthetic owner and fake Gmail only. Run: MATCH=reader.check.ts bunx playwright test --config e2e/pages.config.ts
// (AXE_PATH=<axe.min.js outside the repo> adds the axe scan, as in card 42.)
const H = { authorization: 'Bearer sk-demo-phase2' };
const AXE_PATH = process.env.AXE_PATH;
const ABOVE = ['Close', 'Back to Mail', 'Archive', 'Snooze', 'To do', 'More'];
// A5's More, in order; Reply all only on threads with several people, colors only on designed (HTML) mail.
const MORE = ['Forward', /^(Star|Unstar)$/, /^Mark (un)?read$/, 'Labels…', /^Mark (not )?important$/, 'Set aside', 'Remind me if no reply…', 'Deadline…',
  'Details', 'Open in Gmail', 'Mail settings', /^(Un)?[Bb]lock sender$/, 'Move to Trash'];
const LIST_AFTER_ARCHIVE = () => localStorage.setItem('btd.prefs.v1', JSON.stringify({ afterArchive: 'list', replyDefault: 'reply', singleKeys: true }));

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

/** Visible enabled controls (button, link, combobox, textbox) in the reader that end above the first message body; the state
 *  pills under the subject ([data-pills]) show only when the thread has state and are counted apart. */
const above = (reader: Locator) => reader.evaluate((root) => {
  // The thread starts at its first message or the folded older messages line; everything above it is the reader's chrome.
  const body = root.querySelector('.btd-mail-message, .btd-mail-older');
  if (!body) return null;
  const top = body.getBoundingClientRect().top;
  return [...root.querySelectorAll<HTMLElement>('button, a[href], select, input, textarea, [role=button], [role=combobox], [role=textbox]')]
    .filter((e) => !e.closest('[data-pills]')).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom <= top + 1 && !(e as HTMLButtonElement).disabled && getComputedStyle(e).visibility !== 'hidden'; })
    .map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim());
});

async function calm(reader: Locator) {
  await expect(reader.locator('.btd-mail-message .btd-mail-html-wrap, .btd-mail-message .btd-mail-text').first()).toBeVisible({ timeout: 15_000 });
  const names = await above(reader);
  expect(names, 'controls above the first body').not.toBeNull();
  expect(names!.length, `controls above the body: ${names!.join(', ')}`).toBeLessThanOrEqual(5);
  for (const n of names!) expect(ABOVE, `unexpected control above the body: ${n}`).toContain(n);
  for (const n of ABOVE.slice(2)) await expect(reader.getByRole('button', { name: n, exact: true })).toBeVisible();
  await expect(reader.getByRole('button', { name: /^(Close|Back to Mail)$/ })).toBeVisible();
  expect(await reader.evaluate((r) => r.scrollWidth <= r.clientWidth + 1 ? [] : [...r.querySelectorAll<HTMLElement>('*')].filter((e) => e.getBoundingClientRect().right > r.getBoundingClientRect().right + 1).slice(0, 4).map((e) => `${e.tagName}.${e.className} ${e.textContent} ${Math.round(e.getBoundingClientRect().left)}-${Math.round(e.getBoundingClientRect().right)} in ${Math.round(r.getBoundingClientRect().right)} ${r.scrollWidth}/${r.clientWidth}`)), 'no sideways scroll in the reader').toEqual([]);
}

async function more(page: Page, reader: Locator) {
  await reader.getByRole('button', { name: 'More', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'More actions' });
  await expect(menu).toBeVisible();
  return menu;
}
const pick = async (page: Page, reader: Locator, name: string | RegExp) => (await more(page, reader)).getByRole('menuitem', { name, exact: typeof name === 'string' }).click();
const closeEditor = async (page: Page) => {
  await page.keyboard.press('Escape');
  const keep = page.getByRole('button', { name: 'Close and keep the draft' });
  await page.waitForTimeout(300);
  if (await keep.count()) await keep.click({ timeout: 3000 }).catch(() => {});
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0);
};
/** Opens the first #mail row matching q. */
async function openBy(page: Page, q: string) {
  const mail = page.locator('[data-page="mail"]');
  // Card 50 (merge of 47 and 48): on a phone search is an icon first.
  await mail.getByRole('button', { name: 'Search', exact: true }).or(mail.getByRole('searchbox', { name: 'Search mail' })).first().click();
  await mail.getByRole('searchbox', { name: 'Search mail' }).fill(q);
  await expect(mail.locator('[data-row]').first()).toBeVisible({ timeout: 20_000 });
  await mail.locator('[data-row]').first().click();
  const drawer = page.locator('[data-drawer]');
  await expect(drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ })).toBeVisible({ timeout: 15_000 });
  return drawer;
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
  await expect(drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ })).toBeVisible({ timeout: 15_000 });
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

  test('#mail reader: 5 controls above the body, the due pill opens the panel, More lists every action in A5 order', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page, '#mail/inbox');
    const { drawer } = await openLeah(page);
    await calm(drawer);
    await expect(drawer.getByRole('textbox', { name: 'Add a step' })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ })).toHaveCount(1);
    await expect(drawer.locator('[data-pills]')).toBeVisible();
    const line = drawer.locator('[data-pills]').getByRole('button', { name: /^Due .+ · 2 steps$/ });
    await expect(line).toBeVisible();
    await line.click();
    await expect(drawer.getByRole('textbox', { name: 'Add a step' })).toBeVisible();
    await expect(drawer.getByLabel('Due date')).toBeVisible();
    const menu = await more(page, drawer);
    for (const name of MORE) await expect(menu.getByRole('menuitem', { name, exact: typeof name === 'string' }), String(name)).toHaveCount(1);
    await expect(menu.getByRole('menuitem', { name: 'Reply all' }), 'one other person: no Reply all').toHaveCount(0);
    const order = await menu.getByRole('menuitem').evaluateAll((l) => l.map((e) => e.textContent!.trim()));
    expect(order.indexOf('Forward')).toBeLessThan(order.indexOf('Labels…'));
    expect(order.indexOf('Mail settings')).toBeLessThan(order.indexOf('Move to Trash'));
    expect(order.at(-1)).toBe('Move to Trash');
    expect(await menu.getByRole('separator').count()).toBeGreaterThanOrEqual(2);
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
    await signIn(page, '#mail/inbox');
    const { drawer, id } = await openLeah(page);
    await page.addInitScript(LIST_AFTER_ARCHIVE); await page.evaluate(LIST_AFTER_ARCHIVE);
    const reopen = async () => { await page.locator('[data-page="mail"] [data-row]').first().click(); await expect(drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ })).toBeVisible({ timeout: 15_000 }); };
    const inInbox = async () => !!(await rowOf(request, id));
    const z = async () => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('z'); };

    const starred = !!(await rowOf(request, id))?.starred;
    await pick(page, drawer, /^(Star|Unstar)$/);
    await expect.poll(async () => !!(await rowOf(request, id))?.starred).toBe(!starred);
    await pick(page, drawer, /^Mark (un)?read$/);
    await expect.poll(async () => !!(await rowOf(request, id))?.unread).toBe(true);
    await pick(page, drawer, 'Labels…');
    await expect(page.getByRole('menu', { name: 'Labels' })).toBeVisible();
    await page.keyboard.press('Escape');
    await pick(page, drawer, 'Details');
    await expect(drawer.locator('table.btd-mail-details').first()).toBeVisible();
    const important = await (await more(page, drawer)).getByRole('menuitem', { name: /^Mark (not )?important$/ }).textContent();
    await page.getByRole('menuitem', { name: /^Mark (not )?important$/ }).click();
    await expect.poll(async () => (await api<{ toRead: { id: string }[] }>(request, '/api/v1/home')).toRead.some((r) => r.id === id)).toBe(important === 'Mark important');
    expect(await (await more(page, drawer)).getByRole('menuitem', { name: 'Mail settings' }).getAttribute('href')).toContain('#settings');
    await page.keyboard.press('Escape');
    expect(await (await more(page, drawer)).getByRole('menuitem', { name: 'Open in Gmail' }).getAttribute('href')).toContain('mail.google.com');
    await page.keyboard.press('Escape');
    await pick(page, drawer, 'Remind me if no reply…');
    const remind = page.getByRole('menu', { name: 'Remind me if no reply' });
    await expect(remind).toBeVisible();
    await remind.getByRole('menuitem').first().click();
    await expect.poll(async () => !!(await api<{ remindAt?: string | null }>(request, '/api/v1/mail/thread?id=' + encodeURIComponent(id))).remindAt).toBe(true);
    await pick(page, drawer, 'Deadline…');
    await expect(drawer.getByLabel('Due date')).toBeFocused();
    for (const verb of ['Forward']) {
      await pick(page, drawer, verb);
      await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
      await page.keyboard.press('Escape');
      const keep = page.getByRole('button', { name: 'Close and keep the draft' });
      if (await keep.count()) await keep.click();
      await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0);
    }
    // Leaving actions: the reader closes, z brings the thread back.
    for (const verb of ['Set aside', 'Move to Trash', 'Archive', 'Snooze']) {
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
    await page.addInitScript(LIST_AFTER_ARCHIVE);
    await signIn(page, '#mail/inbox');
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

  test('home reader: 5 controls above the body, More opens, Archive then z', async ({ page, request }) => {
    await page.addInitScript(LIST_AFTER_ARCHIVE);
    const home = await api<{ toRead: { id: string }[] }>(request, '/api/v1/home');
    test.skip(!home.toRead.length, 'fake Gmail gave no thread to mark important');
    const id = home.toRead[0]!.id;
    await signIn(page, '');
    await expect(page.locator('[data-count="toDo"]')).toBeVisible();
    await page.locator('[data-chip="toRead"]').click();
    await page.locator(`.pv .row[data-id="${id}"]`).click();
    const reader = page.locator('section.reader[data-reader]');
    await calm(reader);
    await expect(reader.getByRole('button', { name: /^Reply to .+…$|^Reply$/ })).toHaveCount(1);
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

  test('card 47: To do on the bar makes the to do; its pill sets a due date and removes it', async ({ page, request }) => {
    await signIn(page, '#mail/inbox');
    // A thread with no state: no due date, steps, reminder or first time sender.
    const plain = (await api<Record<string, (Row & { due?: unknown; steps?: unknown; newSender?: boolean; remindAt?: unknown })[]>>(request, '/api/v1/mail/inbox')).people
      .find((r) => !r.due && !r.steps && !r.newSender && !r.remindAt && !/leah|nora/i.test(JSON.stringify(r.from)))!;
    const subject = plain.subject;
    const drawer = await openBy(page, subject);
    expect(await drawer.locator('[data-pills]').allTextContents(), 'no state, no pills').toEqual([]);
    await drawer.getByRole('button', { name: 'To do', exact: true }).click();
    type Feed = { items: { id: string; name: string; target_date: string | null; archived_at?: string | null; description?: string }[] };
    const item = async () => (await api<Feed>(request, '/api/v1/work-items')).items.find((i) => i.name === subject && !i.archived_at);
    await expect.poll(async () => !!(await item())).toBe(true);
    const pill = drawer.locator('[data-pills]').getByRole('button', { name: new RegExp(`^To do: ${subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
    await expect(pill).toBeVisible();
    await pill.click();
    const menu = page.getByRole('menu', { name: 'To do' });
    for (const n of ['Done', 'Due tomorrow', 'Due next week', 'Open in All tasks', 'Remove']) await expect(menu.getByRole('menuitem', { name: n })).toHaveCount(1);
    await menu.getByRole('menuitem', { name: 'Due tomorrow' }).click();
    const t = new Date(Date.now() + 86_400_000), tomorrow = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    await expect.poll(async () => (await item())?.target_date).toBe(tomorrow);
    await pill.click();
    await page.getByRole('menu', { name: 'To do' }).getByRole('menuitem', { name: 'Remove' }).click();
    await expect.poll(async () => !!(await item())).toBe(false);
    await expect(drawer.locator('[data-pills]')).toHaveCount(0);
  });

  test('card 47: reminder pill with remove; first time sender pill with Allow and Block', async ({ page, request }) => {
    await signIn(page, '#mail/inbox');
    // The first time sender's thread leaves the inbox list once read (the other size's run opened it); mark it unread again.
    if (!(await inboxRows(request)).some((r) => /nora/i.test(JSON.stringify(r.from)))) {
      const all = Object.values(await api<Record<string, Row[]>>(request, '/api/v1/mail/folder?name=new_senders')).flat().filter((r) => r?.id);
      for (const r of all.filter((x) => /nora/i.test(JSON.stringify(x.from)))) await api(request, '/api/v1/mail/read', { id: r.id, read: false });
    }
    let drawer = await openBy(page, 'Nora');
    const pills = drawer.locator('[data-pills]');
    await expect(pills.getByText('First time sender')).toBeVisible();
    await expect(pills.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
    await expect(pills.getByRole('button', { name: 'Block', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    drawer = await openBy(page, 'Photos from the weekend');
    await pick(page, drawer, 'Remind me if no reply…');
    await page.getByRole('menu', { name: 'Remind me if no reply' }).getByRole('menuitem').first().click();
    const remove = drawer.locator('[data-pills]').getByRole('button', { name: 'Remove the reminder' });
    await expect(remove).toBeVisible();
    await expect(drawer.locator('[data-pills]')).toContainText(/Reminder .+ if no reply/);
    await remove.click();
    await expect(remove).toHaveCount(0);
  });

  test('card 47: reply bar, Aa, one Cc Bcc toggle, subject in the mode menu; axe with the composer open', async ({ page }) => {
    await signIn(page, '#mail/inbox');
    const { drawer } = await openLeah(page);
    const field = drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ });
    await expect(field).toHaveText(/^Reply to .+…$/);
    await expect(drawer.getByRole('button', { name: 'Forward', exact: true })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Reply all', exact: true }), 'one other person: no Reply all').toHaveCount(0);
    await field.click();
    const editor = page.getByRole('textbox', { name: 'Message' });
    await expect(editor).toBeFocused();
    await expect(page.getByRole('toolbar', { name: 'Formatting' })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Cc' })).toHaveCount(0);
    await page.keyboard.type('Synthetic bold');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+b');
    await expect(editor.locator('strong')).toHaveText('Synthetic bold');
    await page.getByRole('button', { name: 'Cc Bcc', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Cc Bcc', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('Cc', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Bcc', { exact: true })).toBeVisible();
    await quality(page, 'composer');
    await axe(page, 'composer open');
    await page.getByRole('button', { name: 'Formatting' }).click();
    await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible();
    await page.getByRole('button', { name: 'Mode: Reply' }).click();
    await page.getByRole('menuitem', { name: 'Edit subject' }).click();
    await expect(page.getByRole('textbox', { name: 'Subject' })).toBeVisible();
    await closeEditor(page);
  });

  test('card 47: designed mail is dark with one Images hidden line; More shows original colors for the thread', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('btd.mail.html.v1', JSON.stringify({ images: 'ask', colors: 'dark' })));
    await signIn(page, '#mail/inbox');
    const drawer = await openBy(page, 'Code WARM');
    await expect(drawer.locator('.btd-mail-html[data-colors="dark"]').first()).toBeVisible({ timeout: 15_000 });
    for (const n of ['Original colors', 'Plain text', 'Open in Gmail']) await expect(drawer.locator('.btd-mail-message').getByRole('button', { name: n })).toHaveCount(0);
    const line = drawer.locator('.btd-mail-images');
    await expect(line).toHaveText(/^Images hidden\s*·\s*Show$/);
    await expect(line.getByRole('button')).toHaveCount(1);
    await pick(page, drawer, 'Show original colors');
    await expect(drawer.locator('.btd-mail-html[data-colors="original"]').first()).toBeVisible();
    await expect((await more(page, drawer)).getByRole('menuitem', { name: 'Show dark colors' })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await line.getByRole('button', { name: 'Show' }).click();
    await expect(line).toHaveCount(0);
  });

  test('card 47: prefs: single key shortcuts off, and after archiving opens the next thread', async ({ page, request }) => {
    await page.addInitScript(() => localStorage.setItem('btd.prefs.v1', JSON.stringify({ afterArchive: 'next', replyDefault: 'reply', singleKeys: false })));
    await signIn(page, '#mail/inbox');
    const { drawer, id } = await openLeah(page);
    const starred = !!(await rowOf(request, id))?.starred;
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('s');
    await page.waitForTimeout(800);
    expect(!!(await rowOf(request, id))?.starred, 'single keys off: s does nothing').toBe(starred);
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    // Four synthetic "Busy thread" mails from one sender, so the next thread is known and no other test's thread moves.
    await page.locator('[data-page="mail"]').getByRole('searchbox', { name: 'Search mail' }).fill('Busy thread');
    await page.locator('[data-page="mail"] [data-row]').first().click();
    await expect(drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ })).toBeVisible({ timeout: 15_000 });
    const firstRows = (await inboxRows(request)).map((r) => r.id);
    const before = await drawer.locator('h2').first().textContent();
    await drawer.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(drawer, 'after archiving: next thread').toBeVisible();
    await expect(drawer.locator('h2').first()).not.toHaveText(before!);
    // Put the archived thread back so later tests find the same inbox.
    const gone = (await inboxRows(request)).map((r) => r.id);
    for (const r of firstRows) if (!gone.includes(r)) await api(request, '/api/v1/mail/unarchive', { id: r });
  });
});
