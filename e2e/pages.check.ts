import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// Card 37 (GOAL-ui checks 3 mail in place, 6). Synthetic owner, fake Gmail fixtures and a synthetic screen day only.
const H = { authorization: 'Bearer sk-demo-phase2' };
const SHOTS = process.env.SHOTS;

async function api<T = any>(request: APIRequestContext, path: string, body?: unknown): Promise<T> {
  const res = body === undefined ? await request.get(path, { headers: H }) : await request.post(path, { headers: H, data: body });
  expect(res.ok(), `${path} ${res.status()}`).toBeTruthy();
  return res.json() as Promise<T>;
}

async function signIn(page: Page, hash: string) {
  await page.goto('/' + hash);
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
}

/** How many sent messages carry marker, after the outbox ran (demo clock) and a sync. */
async function sentWith(request: APIRequestContext, marker: string) {
  await api(request, '/api/v1/mail/demo/advance', { minutes: 1 });
  let n = 0;
  for (let i = 0; i < 6; i++) {
    await api(request, '/api/v1/mail/sync', {}).catch(() => {});
    await new Promise((r) => setTimeout(r, 600));
    const rows = await api<{ rows: { id: string }[] }>(request, '/api/v1/mail/folder?name=sent');
    n = 0;
    for (const r of rows.rows ?? rows as any) {
      const t = await api<{ messages: { bodyText: string; labelIds: string[]; attachments?: { name: string }[] }[] }>(request, '/api/v1/mail/thread?id=' + encodeURIComponent(r.id));
      n += t.messages.filter((m) => m.labelIds.includes('SENT') && m.bodyText.includes(marker) && (m.attachments ?? []).some((a) => a.name === 'synthetic-notes.txt')).length;
    }
    if (n) break;
  }
  return n;
}

async function quality(page: Page, name: string, info: { project: { name: string } }) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no horizontal scroll`).toBe(true);
  const fonts = await page.evaluate(() => [...new Set([...document.querySelectorAll('[data-page] *')].map((e) => getComputedStyle(e).fontFamily.split(',')[0]!.replace(/"/g, '').trim()))]);
  expect(fonts.every((f) => /^Geist( Mono)?$/.test(f)), `${name}: fonts ${fonts}`).toBe(true);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` });
}

test.describe('card 37 pages', () => {
  const errors: string[] = [];
  const outside: string[] = [];
  test.beforeEach(({ page }) => {
    errors.length = 0; outside.length = 0;
    // The HTML mail frame (MailHtml, card 25) is sandboxed on purpose; Chrome logs each script it refuses. /raw logs the same.
    const known = (t: string) => t.startsWith('Blocked script execution in \'about:srcdoc\'');
    page.on('console', (m) => { if (m.type() === 'error' && !known(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => { if (!known(e.message)) errors.push(e.message); });
    page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1:3120|data:|blob:)/.test(r.url())) outside.push(r.url()); });
  });
  test.afterEach(() => { expect(errors).toEqual([]); expect(outside).toEqual([]); });

  test('#mail: rows by day, filters, search, reader drawer or sheet', async ({ page }, info) => {
    await signIn(page, '#mail/inbox');
    const mail = page.locator('[data-page="mail"]');
    await expect(mail.getByRole('heading', { level: 2 }).first()).toHaveText(/^(Today|Yesterday|This week|Earlier)$/, { timeout: 20_000 });
    await expect(mail.locator('[data-row]').first()).toBeVisible();
    for (const [f, kind] of [['Newsletters', 'newsletters'], ['Notifications', 'notifications'], ['Receipts', 'receipts']] as const) {
      await mail.getByRole('button', { name: f, exact: true }).click();
      await expect.poll(async () => {
        const kinds = await mail.locator('[data-row]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-kind')));
        return kinds.length > 0 && kinds.every((k) => k === kind);
      }, { message: f }).toBe(true);
    }
    await mail.getByRole('button', { name: 'Important', exact: true }).click();
    await mail.getByRole('button', { name: 'All', exact: true }).click();
    await mail.getByRole('button', { name: 'Search', exact: true }).or(mail.getByRole('searchbox', { name: 'Search mail' })).first().click(); // card 48: an icon on a phone
    await mail.getByRole('searchbox', { name: 'Search mail' }).fill('Leah');
    await expect(mail.locator('[data-row]')).toHaveCount(1);
    await quality(page, 'mail-list', info);
    await mail.locator('[data-row]').first().click();
    const drawer = page.locator('[data-drawer]');
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute('data-drawer', info.project.name.startsWith('phone') ? 'sheet' : 'side');
    await expect(drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ })).toBeVisible({ timeout: 15_000 });
    // Card 45 and 47: Archive, Snooze and To do stay on the bar; the rest moved into More (Reply all only with several people).
    for (const action of ['Archive', 'Snooze', 'To do', 'More']) await expect(drawer.getByRole('button', { name: action, exact: true }).first()).toBeVisible();
    await drawer.getByRole('button', { name: 'More', exact: true }).click();
    for (const action of ['Set aside', 'Remind me if no reply…', 'Block sender', 'Labels…', 'Move to Trash', 'Forward']) await expect(page.getByRole('menuitem', { name: action, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await quality(page, 'mail-reader', info);
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
  });

  test('MailReader: reply with a file reaches fake Gmail once; undo send makes zero', async ({ page, request }, info) => {
    await signIn(page, '#mail/inbox');
    const mail = page.locator('[data-page="mail"]');
    await mail.getByRole('button', { name: 'Search', exact: true }).or(mail.getByRole('searchbox', { name: 'Search mail' })).first().click(); // card 48: an icon on a phone
    await mail.getByRole('searchbox', { name: 'Search mail' }).fill('Leah');
    await mail.locator('[data-row]').first().click();
    const drawer = page.locator('[data-drawer]');
    const reply = async (marker: string) => {
      await drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ }).click();
      const editor = page.getByRole('textbox', { name: 'Message' });
      await expect(editor).toBeFocused(); // card 41: the reply still focuses itself without tiptap's autofocus
      await editor.click(); await page.keyboard.type(marker);
      await page.locator('input[type=file]').last().setInputFiles({ name: 'synthetic-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic notes\n') });
      await expect(page.getByText('synthetic-notes.txt').first()).toBeVisible();
      const posted = page.waitForResponse((r) => r.url().endsWith('/api/v1/mail/send') && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      expect((await posted).ok()).toBe(true);
      await expect(page.getByText(/Sending in \d+ s/)).toBeVisible();
    };
    const sent = `Synthetic reply ${info.project.name} ${Date.now()}`;
    await reply(sent);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/reader-sending-${info.project.name}.png` });
    expect(await sentWith(request, sent)).toBe(1);
    // The first send's countdown runs on the browser clock; wait for it to end so Undo below is the second send's.
    await expect(page.getByText(/Sending in \d+ s/)).toHaveCount(0, { timeout: 15_000 });
    const undone = `Synthetic undone ${info.project.name} ${Date.now()}`;
    await reply(undone);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    expect(await sentWith(request, undone)).toBe(0);
  });

  test('#tasks: grouped by project, filters, add with btd grammar', async ({ page, request }, info) => {
    await signIn(page, '#tasks');
    const tasks = page.locator('[data-page="tasks"]');
    await expect(tasks.locator('[data-project="SYN"]')).toBeVisible({ timeout: 15_000 });
    const name = `Synthetic grammar task ${info.project.name}`;
    await tasks.getByRole('textbox', { name: 'Add a task' }).fill(`${name} due: tomorrow !!! #syn`);
    await tasks.getByRole('textbox', { name: 'Add a task' }).press('Enter');
    await expect(tasks.getByText(name, { exact: true })).toBeVisible();
    const feed = await api<{ items: { name: string; priority: string; target_date: string | null }[] }>(request, '/api/v1/work-items');
    const made = feed.items.find((i) => i.name === name)!;
    const tomorrow = new Date(Date.now() + 86_400_000);
    expect(made).toMatchObject({ priority: 'urgent', target_date: `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}` });
    await tasks.getByRole('button', { name: /^Important(?:\s*\d+)?$/ }).click();
    await expect(tasks.getByText(name, { exact: true })).toBeVisible();
    await tasks.getByRole('button', { name: /^No date(?:\s*\d+)?$/ }).click();
    await expect(tasks.getByText(name, { exact: true })).toHaveCount(0);
    await tasks.getByRole('button', { name: /^All(?:\s*\d+)?$/ }).click();
    await quality(page, 'tasks', info);
  });

  test('#goals: create, pin and reorder', async ({ page, request }, info) => {
    const tag = info.project.name;
    await signIn(page, '#goals');
    const goals = page.locator('[data-page="goals"]');
    for (const t of [`Synthetic goal A ${tag}`, `Synthetic goal B ${tag}`]) {
      await goals.getByRole('textbox', { name: 'New goal' }).fill(t);
      await goals.getByRole('textbox', { name: 'New goal' }).press('Enter');
      await expect(goals.getByText(t)).toBeVisible();
      await goals.getByRole('button', { name: `Pin: ${t}` }).click();
      await expect(goals.getByRole('button', { name: `Unpin: ${t}` })).toBeVisible();
    }
    await goals.getByRole('button', { name: `Move up: Synthetic goal B ${tag}` }).click();
    await expect.poll(async () => {
      const g = await api<{ goals: { title: string; pinned: boolean }[] }>(request, '/api/v1/goals');
      const mine = g.goals.filter((x) => x.pinned && x.title.endsWith(tag)).map((x) => x.title.split(' ')[2]);
      return mine.join('');
    }).toBe('BA');
    await quality(page, 'goals', info);
  });

  test('#screen: numbers equal the API', async ({ page, request }, info) => {
    const day = new Date().toISOString().slice(0, 10);
    const start = Date.parse(day + 'T00:00:00Z') / 1000;
    const res = await request.post('/api/v1/screen-time/days', { headers: H, data: { deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: day, timeZone: 'UTC',
      dayStart: start, dayEnd: start + 86400, spans: [
        { start: start + 9 * 3600, end: start + 9 * 3600 + 2400, bundleId: 'synthetic.editor', appName: 'Synthetic Editor', title: 'x' },
        { start: start + 10 * 3600, end: start + 10 * 3600 + 900, bundleId: 'synthetic.browser', appName: 'Synthetic Browser', title: 'y' }] } });
    expect(res.ok()).toBeTruthy();
    const api_ = await api<{ summary: { total: number; apps: { label: string; seconds: number }[] } }>(request, `/api/v1/screen-time/day?date=${day}`);
    await signIn(page, '#screen');
    const screen = page.locator('[data-page="screen"]');
    const total = api_.summary.total, h = Math.floor(Math.round(total / 60) / 60), m = Math.round(total / 60) % 60;
    await expect(screen.locator('[data-total]')).toHaveText(h ? `${h}h ${m}m` : `${m}m`, { timeout: 15_000 });
    await expect(screen.locator('[data-app]')).toHaveCount(api_.summary.apps.length);
    await expect(screen.locator('[data-hour]')).toHaveCount(24);
    await quality(page, 'screen', info);
  });

  test('reduced motion turns every page transition off', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page, '#mail/inbox');
    await expect(page.locator('[data-row]').first()).toBeVisible({ timeout: 20_000 });
    const moving = await page.evaluate(() => [...document.querySelectorAll('[data-page] *')].filter((e) => {
      const s = getComputedStyle(e);
      return s.transitionDuration.split(',').some((d) => parseFloat(d) > 0.011) || s.animationDuration.split(',').some((d) => parseFloat(d) > 0.011);
    }).length);
    expect(moving).toBe(0);
  });
});
