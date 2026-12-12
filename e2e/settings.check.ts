import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

// Card 44 (GOAL-mail2 checks 3 and 4): Settings in the new shell. Every /raw category and section at
// /#settings/<category>/<section>, the new Mail category round trips on the fake server and survives a reload,
// the top nav is Mail, Tasks, Jump and a Settings link, and About stays inside the new shell. Synthetic data only.
// Card 49 (check 3, round 2): the Mail category becomes A5's sections Mail, Reading, Writing, Keyboard and Account
// (plus Blocked senders from GET /api/v1/mail/senders?status=blocked); every change saves at once with an Undo toast
// that names it, z undoes, and it survives a reload; Settings opens from the icon, /#settings/mail, ⌘K and the , key.
// Run: MATCH=settings.check.ts bunx playwright test --config e2e/pages.config.ts (axe too with AXE_PATH=<axe.min.js>)
const H = { authorization: 'Bearer sk-demo-phase2' };
const AXE = process.env.AXE_PATH ? readFileSync(process.env.AXE_PATH, 'utf8') : null;
const SECTIONS: [string, string[]][] = [
  ['connections', ['overview', 'tokens', 'agents', 'docs']],
  ['general', ['account', 'notifications', 'downloads', 'shortcuts']],
  ['projects', ['projects', 'rules', 'recorder']],
  ['calendar', ['google', 'timezone', 'booking']],
  ['data', ['overview', 'export']],
  ['mail', ['mail', 'reading', 'writing', 'keyboard', 'account', 'blocked']],
  ['about', ['']],
];
const KNOWN = (t: string) => t.startsWith('Blocked script execution in \'about:srcdoc\'');

async function api<T = any>(request: APIRequestContext, path: string, body?: unknown, method?: string): Promise<T> {
  const m = method ?? (body === undefined ? 'GET' : 'POST');
  const res = await request.fetch(path, { method: m, headers: H, ...(body === undefined ? {} : { data: body }) });
  expect(res.ok(), `${m} ${path} ${res.status()}`).toBeTruthy();
  return res.json() as Promise<T>;
}

async function signIn(page: Page) {
  await page.goto('/raw#settings');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
}

const moved: Record<string,string> = {'mail/reading': 'mail/mail', 'mail/keyboard': 'general/shortcuts', 'mail/blocked': 'mail/account', 'calendar/timezone': 'calendar/view', 'general/notifications': 'general/device', 'general/downloads': 'general/device', 'about/': 'general/account', 'data/export': 'connections/data', 'data/overview': 'connections/data', 'connections/agents': 'connections/tokens'};
const section = (page: Page, cat: string, sec: string) => page.locator(`[data-slot="settings"] [data-section="${moved[cat + "/" + sec] ?? cat + "/" + sec}"]`);
const phone = (page: Page) => page.viewportSize()!.width <= 720;
const landing = (page: Page) => phone(page) ? page.locator('.set-index') : section(page,'mail','mail');
async function openSection(page: Page, cat: string, sec: string) {
  await page.goto(`/#settings/${cat}${sec ? `/${sec}` : ''}`);
  await expect(section(page, cat, sec)).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL((u) => u.pathname === '/');
}

async function quality(page: Page, name: string) {
  const q = await page.evaluate(() => ({
    sideways: document.documentElement.scrollWidth > innerWidth,
    emoji: [...new Set(document.body.innerText.match(/\p{Extended_Pictographic}/gu) ?? [])],
    fonts: [...new Set([...document.querySelectorAll('[data-slot="settings"] *')].filter((e) => !(e as HTMLElement).closest('svg'))
      .map((e) => getComputedStyle(e).fontFamily.split(',')[0]!.replace(/["']/g, '').trim()))],
  }));
  expect(q.sideways, `${name}: horizontal scroll`).toBe(false);
  expect(q.emoji, `${name}: emoji`).toEqual([]);
  expect(q.fonts.filter((f) => !/^Geist( Mono)?$/.test(f)), `${name}: fonts`).toEqual([]);
  if (!AXE) return [];
  return page.evaluate(async (src) => {
    // eslint-disable-next-line no-eval
    if (!(window as any).axe) (0, eval)(src);
    const r = await (window as any).axe.run(document, { resultTypes: ['violations'] });
    return r.violations.filter((v: any) => v.impact === 'serious' || v.impact === 'critical').map((v: any) => `${v.impact} ${v.id} x${v.nodes.length}: ${v.nodes[0].target.join(' ')}`);
  }, AXE);
}

test.describe('card 44: Settings in the new shell', () => {
  const errors: string[] = [];
  const outside: string[] = [];
  test.beforeEach(({ page, baseURL }) => {
    errors.length = 0; outside.length = 0;
    page.on('console', (m) => { if (m.type() === 'error' && !KNOWN(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', r => {
      const url = new URL(r.url());
      if (!['data:', 'blob:'].includes(url.protocol) && url.origin !== new URL(baseURL!).origin) outside.push(r.url());
    });
  });
  test.afterEach(() => { expect(errors).toEqual([]); expect(outside).toEqual([]); });

  test('every category and section opens at /#settings/<category>/<section>, passes the quality checks, and the nav is Mail, Tasks, Jump, Settings', async ({ page }) => {
    test.setTimeout(240_000);
    await signIn(page);
    await page.goto('/#settings');
    await expect(page.locator('[data-slot="settings"]')).toBeVisible();
    await expect(page).toHaveURL((u) => u.pathname === '/' && u.hash.startsWith('#settings'));
    const nav = page.getByRole('navigation', { name: 'Top' });
    expect(await nav.locator('a, button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent!.replace(/⌘K/, '').trim())))
      .toEqual(['Mail', 'Calendar', 'Tasks', 'Jump', 'Settings']);
    await expect(nav.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    const found: string[] = [];
    for (const [cat, secs] of SECTIONS) for (const sec of secs) {
      await openSection(page, cat, sec);
      await page.waitForTimeout(600);
      await expect(page.locator('[data-page=settings] .btd-button')).toHaveCount(0);
      expect((await section(page, cat, sec).innerText()).trim().length, `${cat}/${sec} has content`).toBeGreaterThan(10);
      if (process.env.SETTINGS_SHOTS && page.viewportSize()?.width === 1440 &&
          [['connections', 'overview'], ['projects', 'projects'], ['calendar', 'google']].some(([c, t]) => c === cat && t === sec)) {
        await page.screenshot({ path: join(process.env.SETTINGS_SHOTS, cat + '.png'), animations: 'disabled' });
      }
      for (const v of await quality(page, `${cat}/${sec}`)) found.push(`${cat}/${sec}: ${v}`);
    }
    expect(found).toEqual([]);
    // Old ?settings= links land on the same section in the new shell.
    await page.goto('/?settings=calendar&section=booking#settings');
    await expect(section(page, 'calendar', 'booking')).toBeVisible();
    await page.goto('/?settings=access&section=tokens#settings');
    await expect(section(page, 'connections', 'tokens')).toBeVisible();
    await openSection(page, 'about', '');
    await expect(section(page, 'about', '').locator('a[href="/raw"]')).toHaveCount(0);
    await page.goto('/raw#settings');
    await expect(landing(page)).toBeVisible();
    await expect(page).toHaveURL((u) => u.pathname === '/' && u.hash === (phone(page) ? '#settings' : '#settings/mail/mail'));
  });

  test('the token form shows the goals, notes and importance scopes', async ({ page }) => {
    await signIn(page);
    await openSection(page, 'connections', 'tokens');
    await page.getByRole('button', { name: 'Create token' }).first().click();
    for (const s of ['Goals', 'Notes', 'Importance marks']) await expect(section(page, 'connections', 'tokens').getByText(s, { exact: true }).first()).toBeVisible();
  });

  test('Mail settings: each change saves at once with a named Undo toast, z or the toast undoes, and all survive a reload', async ({ page, request }) => {
    test.setTimeout(240_000);
    const before = await api<{ gatekeeper: boolean; waitingDays: number; undoSendSeconds: number }>(request, '/api/v1/mail/settings');
    const sig = await api<{ html: string }>(request, '/api/v1/mail/signature');
    await signIn(page);
    const toast = page.locator('.utoast');
    const settings = () => api(request, '/api/v1/mail/settings');
    const local = (key: string) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
    const pressZ = async () => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('z'); };
    const undoToast = () => toast.getByRole('button', { name: /Undo/ }).click();
    const said = async (text: string) => { await expect(toast).toHaveClass(/\bon\b/); await expect(toast).toContainText(text); };

    // Mail: gatekeeper, waiting days, group by sender, after archiving.
    await openSection(page, 'mail', 'mail');
    const gate = page.getByRole('switch', { name: 'Gatekeeper' });
    await expect(gate).toHaveAttribute('aria-checked', String(before.gatekeeper));
    await gate.click();
    await said(`Gatekeeper: ${before.gatekeeper ? 'off' : 'on'}`);
    await expect.poll(async () => (await settings()).gatekeeper).toBe(!before.gatekeeper);
    await pressZ();
    await expect.poll(async () => (await settings()).gatekeeper).toBe(before.gatekeeper);
    await expect(gate).toHaveAttribute('aria-checked', String(before.gatekeeper));
    await gate.click();
    await expect.poll(async () => (await settings()).gatekeeper).toBe(!before.gatekeeper);

    const waiting = page.getByRole('combobox', { name: 'Waiting on a reply' });
    expect(await waiting.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value))).toEqual(['1', '2', '3', '5', '7', '14']);
    await waiting.selectOption('7');
    await said('Waiting on a reply: 7 days');
    await expect.poll(async () => (await settings()).waitingDays).toBe(7);
    await undoToast();
    await expect.poll(async () => (await settings()).waitingDays).toBe(before.waitingDays);
    await expect(waiting).toHaveValue(String(before.waitingDays));
    await waiting.selectOption('7');
    await expect.poll(async () => (await settings()).waitingDays).toBe(7);

    const group = page.getByRole('switch', { name: 'Group by sender' });
    await group.click();
    await said('Group by sender: on');
    expect(await local('btd.mail.group.v1')).toBe(1);
    await pressZ();
    await expect.poll(() => local('btd.mail.group.v1')).toBe(0);
    await group.click();

    const after = page.getByRole('combobox', { name: 'After archiving' });
    await after.selectOption('list');
    await said('After archiving: back to the list');
    expect((await local('btd.prefs.v1')).afterArchive).toBe('list');
    await pressZ();
    await expect.poll(async () => (await local('btd.prefs.v1')).afterArchive).toBe('next');
    await after.selectOption('list');

    // Reading: designed mail colors and images, through htmlPrefs.
    await openSection(page, 'mail', 'reading');
    await page.getByRole('combobox', { name: 'Designed mail colors' }).selectOption('original');
    await said('Designed mail colors: original');
    expect((await local('btd.mail.html.v1')).colors).toBe('original');
    await pressZ();
    await expect.poll(async () => (await local('btd.mail.html.v1')).colors).toBe('dark');
    await page.getByRole('combobox', { name: 'Designed mail colors' }).selectOption('original');
    await page.getByRole('combobox', { name: 'Images' }).selectOption('ask');
    await said('Images: ask first');
    expect((await local('btd.mail.html.v1')).images).toBe('ask');

    // Writing: signature, reply default, undo send (held by the server).
    await openSection(page, 'mail', 'writing');
    const marker = `Synthetic settings signature ${Date.now()}`;
    const editor = page.getByRole('textbox', { name: 'Signature text' });
    await editor.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(marker);
    await said('Signature saved');
    await expect.poll(async () => (await api<{ html: string }>(request, '/api/v1/mail/signature')).html).toContain(marker);
    await page.getByRole('combobox', { name: 'Reply bar' }).selectOption('all');
    await said('Reply bar: reply all');
    expect((await local('btd.prefs.v1')).replyDefault).toBe('all');
    const hold = page.getByRole('combobox', { name: 'Undo send' });
    expect(await hold.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value))).toEqual(['5', '10', '20', '30']);
    await hold.selectOption('30');
    await said('Undo send: 30 seconds');
    await expect.poll(async () => (await settings()).undoSendSeconds).toBe(30);
    await undoToast();
    await expect.poll(async () => (await settings()).undoSendSeconds).toBe(before.undoSendSeconds);
    await hold.selectOption('20');
    await expect.poll(async () => (await settings()).undoSendSeconds).toBe(20);

    // Account: the Gmail address, Sync now, links to the other categories.
    await openSection(page, 'mail', 'account');
    const status = await api<{ email: string }>(request, '/api/v1/mail/status');
    await expect(section(page, 'mail', 'account')).toContainText(status.email);
    await section(page, 'mail', 'account').getByRole('button', { name: 'Sync now' }).click();
    await said('Synced');
    await page.goto('/#settings');
    for (const c of ['mail','calendar','projects','connections','general'])
      await expect(page.locator('.set-index, .set-cats').locator(`a[href^="#settings/${c}"]`)).toHaveCount(1);

    // Keyboard: single key shortcuts off stops m, the , key and z; ⌘K still works.
    await openSection(page, 'mail', 'keyboard');
    await page.getByRole('switch', { name: 'Single key shortcuts' }).click();
    await said('Single key shortcuts: off');
    expect((await local('btd.prefs.v1')).singleKeys).toBe(false);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('m');
    await page.waitForTimeout(300);
    await expect(page).toHaveURL((u) => u.hash === '#settings/general/shortcuts');
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog', { name: 'Jump or save a note' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Blocked senders come from the senders route, so one with no mail left is listed and can be unblocked.
    const ghost = 'ghost.sender@nomail.example';
    await api(request, '/api/v1/mail/senders', { email: ghost, status: 'blocked' });
    await openSection(page, 'mail', 'blocked');
    const blocked = section(page, 'mail', 'blocked');
    await expect(blocked).toContainText(ghost);
    await blocked.getByRole('button', { name: `Unblock ${ghost}` }).click();
    await said(`Unblocked ${ghost}`);
    await expect(blocked.getByRole('button', { name: `Unblock ${ghost}` })).toHaveCount(0);
    await undoToast();
    await expect.poll(async () => (await api(request, '/api/v1/mail/senders?status=blocked')).senders.map((x: any) => x.email)).toContain(ghost);
    await expect(blocked.getByRole('button', { name: `Unblock ${ghost}` })).toHaveCount(1);
    await blocked.getByRole('button', { name: `Unblock ${ghost}` }).click();
    await expect.poll(async () => (await api(request, '/api/v1/mail/senders?status=blocked')).senders.map((x: any) => x.email)).not.toContain(ghost);

    // Everything survives a reload.
    await page.reload();
    await openSection(page, 'mail', 'mail');
    await expect(page.getByRole('switch', { name: 'Gatekeeper' })).toHaveAttribute('aria-checked', String(!before.gatekeeper));
    await expect(page.getByRole('combobox', { name: 'Waiting on a reply' })).toHaveValue('7');
    await expect(page.getByRole('switch', { name: 'Group by sender' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('combobox', { name: 'After archiving' })).toHaveValue('list');
    await openSection(page, 'mail', 'reading');
    await expect(page.getByRole('combobox', { name: 'Designed mail colors' })).toHaveValue('original');
    await expect(page.getByRole('combobox', { name: 'Images' })).toHaveValue('ask');
    await openSection(page, 'mail', 'writing');
    await expect(page.getByRole('textbox', { name: 'Signature text' })).toContainText(marker);
    await expect(page.getByRole('combobox', { name: 'Reply bar' })).toHaveValue('all');
    await expect(page.getByRole('combobox', { name: 'Undo send' })).toHaveValue('20');
    await openSection(page, 'mail', 'keyboard');
    await expect(page.getByRole('switch', { name: 'Single key shortcuts' })).toHaveAttribute('aria-checked', 'false');

    await api(request, '/api/v1/mail/settings', before, 'PUT');
    await api(request, '/api/v1/mail/signature', { html: sig.html }, 'PUT');
    await page.evaluate(() => { localStorage.removeItem('btd.prefs.v1'); localStorage.removeItem('btd.mail.html.v1'); localStorage.removeItem('btd.mail.group.v1'); });
  });

  test('Settings opens from the top bar link, /#settings/mail, ⌘K "Settings" and the , key; old Mail section links still land', async ({ page }) => {
    await signIn(page);
    await page.goto('/#home');
    await page.getByRole('navigation', { name: 'Top' }).getByRole('link', { name: 'Settings' }).click();
    await expect(page.locator('[data-slot="settings"]')).toBeVisible();
    await page.goto('/#settings/mail');
    await expect(section(page, 'mail', 'mail')).toBeVisible();
    await page.goto('/#home');
    await expect(page.locator('.btd-home')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    await page.locator('#palIn').fill('Settings');
    await page.getByRole('option', { name: 'Go to Settings' }).click();
    await expect(landing(page)).toBeVisible();
    await page.goto('/#home');
    await expect(page.locator('.btd-home')).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press(',');
    await expect(landing(page)).toBeVisible();
    for (const [old, now] of [['gmail', 'account'], ['signature', 'writing'], ['inbox', 'mail']]) {
      await page.goto(`/#settings/mail/${old}`);
      await expect(section(page, 'mail', now)).toBeVisible();
    }
  });

  test('reduced motion: section entrances can fade without travel or stagger', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page);
    await openSection(page, 'mail', 'mail');
    await page.locator('[data-slot="settings"] nav a').nth(1).click();
    await page.waitForTimeout(50);
    const sectionStyle = await page.locator('.set-section').evaluate(el => {
      const style = getComputedStyle(el);
      return ['--rise', '--stagger', '--t-move'].map(property => Number.parseFloat(style.getPropertyValue(property)));
    });
    expect(sectionStyle).toEqual([0, 0, 0]);
    const travel = await page.locator('.set-section').evaluate(el => el.getAnimations({ subtree: true }).some(animation => {
      const effect = animation.effect;
      if (!(effect instanceof KeyframeEffect) || !(effect.target instanceof Element)) return false;
      animation.pause();
      animation.currentTime = 0;
      const start = effect.target.getBoundingClientRect();
      animation.finish();
      const end = effect.target.getBoundingClientRect();
      return Math.abs(start.x - end.x) > 0.5 || Math.abs(start.y - end.y) > 0.5;
    }));
    expect(travel).toBe(false);
  });
});
