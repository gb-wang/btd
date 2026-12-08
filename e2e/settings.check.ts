import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Card 44 (GOAL-mail2 checks 3 and 4): Settings in the new shell. Every /raw category and section at
// /#settings/<category>/<section>, the new Mail category round trips on the fake server and survives a reload,
// the top nav is Mail, Tasks, Jump and a Settings icon, /raw moved into Settings > About. Synthetic data only.
// Run: MATCH=settings.check.ts bunx playwright test --config e2e/pages.config.ts (axe too with AXE_PATH=<axe.min.js>)
const H = { authorization: 'Bearer sk-demo-phase2' };
const AXE = process.env.AXE_PATH ? readFileSync(process.env.AXE_PATH, 'utf8') : null;
const SECTIONS: [string, string[]][] = [
  ['connections', ['overview', 'tokens', 'agents', 'docs']],
  ['general', ['account', 'notifications', 'downloads', 'shortcuts']],
  ['projects', ['projects', 'rules', 'recorder']],
  ['calendar', ['google', 'timezone', 'booking']],
  ['data', ['overview', 'export']],
  ['mail', ['gmail', 'signature', 'inbox', 'blocked']],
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

const section = (page: Page, cat: string, sec: string) => page.locator(`[data-slot="settings"] [data-section="${cat}/${sec}"]`);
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
  test.beforeEach(({ page }) => {
    errors.length = 0; outside.length = 0;
    page.on('console', (m) => { if (m.type() === 'error' && !KNOWN(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1:3120|data:|blob:)/.test(r.url())) outside.push(r.url()); });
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
      .toEqual(['Mail', 'Tasks', 'Jump', 'Settings']);
    await expect(nav.getByRole('link', { name: 'Settings' }).locator('svg')).toHaveCount(1);
    const found: string[] = [];
    for (const [cat, secs] of SECTIONS) for (const sec of secs) {
      await openSection(page, cat, sec);
      await page.waitForTimeout(600);
      expect((await section(page, cat, sec).innerText()).trim().length, `${cat}/${sec} has content`).toBeGreaterThan(10);
      for (const v of await quality(page, `${cat}/${sec}`)) found.push(`${cat}/${sec}: ${v}`);
    }
    expect(found).toEqual([]);
    // Old ?settings= links land on the same section in the new shell.
    await page.goto('/?settings=calendar&section=booking#settings');
    await expect(section(page, 'calendar', 'booking')).toBeVisible();
    await page.goto('/?settings=access&section=tokens#settings');
    await expect(section(page, 'connections', 'tokens')).toBeVisible();
    // /raw moved into Settings > About.
    await openSection(page, 'about', '');
    await page.getByRole('link', { name: 'Open the classic btd (/raw)' }).click();
    await expect(page).toHaveURL((u) => u.pathname === '/raw');
    await page.goto('/raw#settings');
    await expect(page.locator('.btd-settings-page')).toBeVisible();
    await expect(page).toHaveURL((u) => u.pathname === '/raw' && u.hash === '#settings');
  });

  test('the token form shows the goals, notes and importance scopes', async ({ page }) => {
    await signIn(page);
    await openSection(page, 'connections', 'tokens');
    await page.getByRole('button', { name: 'Create token' }).first().click();
    for (const s of ['Goals', 'Notes', 'Importance marks']) await expect(section(page, 'connections', 'tokens').getByText(s, { exact: true }).first()).toBeVisible();
  });

  test('Mail settings round trip on the fake server and survive a reload', async ({ page, request }) => {
    const before = await api<{ gatekeeper: boolean; waitingDays: number }>(request, '/api/v1/mail/settings');
    const sig = await api<{ html: string }>(request, '/api/v1/mail/signature');
    await signIn(page);

    await openSection(page, 'mail', 'gmail');
    const status = await api<{ email: string }>(request, '/api/v1/mail/status');
    await expect(section(page, 'mail', 'gmail')).toContainText(status.email);

    await openSection(page, 'mail', 'inbox');
    const gate = page.getByRole('switch', { name: 'Gatekeeper' });
    await expect(gate).toHaveAttribute('aria-checked', String(before.gatekeeper));
    await gate.click();
    await page.getByRole('combobox', { name: 'Waiting on reply after' }).selectOption('5');
    await expect.poll(async () => (await api(request, '/api/v1/mail/settings')).waitingDays).toBe(5);
    expect((await api(request, '/api/v1/mail/settings')).gatekeeper).toBe(!before.gatekeeper);
    await page.reload();
    await expect(page.getByRole('switch', { name: 'Gatekeeper' })).toHaveAttribute('aria-checked', String(!before.gatekeeper));
    await expect(page.getByRole('combobox', { name: 'Waiting on reply after' })).toHaveValue('5');

    await openSection(page, 'mail', 'signature');
    const marker = `Synthetic settings signature ${Date.now()}`;
    const editor = page.getByRole('textbox', { name: 'Signature text' });
    await editor.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(marker);
    await page.getByRole('button', { name: 'Save signature' }).click();
    await expect.poll(async () => (await api<{ html: string }>(request, '/api/v1/mail/signature')).html).toContain(marker);
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Signature text' })).toContainText(marker);

    const inbox = await api<Record<string, { id: string; from: { email: string } }[]>>(request, '/api/v1/mail/inbox');
    const sender = Object.values(inbox).flat().find((r) => r?.from?.email)!.from.email;
    await api(request, '/api/v1/mail/senders', { email: sender, status: 'blocked' });
    await openSection(page, 'mail', 'blocked');
    const blocked = section(page, 'mail', 'blocked');
    await expect(blocked).toContainText(sender);
    await blocked.getByRole('button', { name: `Unblock ${sender}` }).click();
    await expect(blocked.getByRole('button', { name: `Unblock ${sender}` })).toHaveCount(0);
    await page.reload();
    await expect(section(page, 'mail', 'blocked')).toBeVisible();
    await expect(section(page, 'mail', 'blocked')).not.toContainText(sender);
    const rows = await api<{ rows: { from: { email: string } }[] }>(request, '/api/v1/mail/folder?name=blocked');
    expect((rows.rows ?? rows as any).some((r: any) => r.from.email === sender)).toBe(false);

    await api(request, '/api/v1/mail/settings', before, 'PUT');
    await api(request, '/api/v1/mail/signature', { html: sig.html }, 'PUT');
  });

  test('reduced motion: no running transition or animation on a Settings section', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page);
    await openSection(page, 'mail', 'inbox');
    await page.locator('[data-slot="settings"] nav a').nth(1).click();
    await page.waitForTimeout(50);
    expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && ((a.effect as KeyframeEffect)?.getComputedTiming().duration as number) > 1).length)).toBe(0);
  });
});
