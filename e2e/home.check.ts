import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { resolveDate } from '../web/src/ui/items/capture';

// GOAL-ui checks 3 and 4 (card 36): the one screen home and the thoughts bar, on the synthetic server and fake
// Gmail, with the browser clock fixed. Run: bunx playwright test --config e2e/pages.config.ts home.check.ts
const BEARER = { authorization: 'Bearer sk-demo-phase2' };
const NOW = new Date();
// Card 52 l: "today" is the app's day, in the owner's time zone (the synthetic server's default), not the test
// process's UTC day; 19:00 to 24:00 Eastern those differ. The browser runs in the same zone, so the bar agrees too.
const APP_ZONE = 'America/New_York';
const dayIn = (at: Date, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
const TODAY = dayIn(NOW, APP_ZONE);
test.use({ timezoneId: APP_ZONE });
const plus = (n: number) => { const d = new Date(TODAY + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
type Feed = { projects: { id: string; identifier: string }[]; items: { id: string; name: string; priority: string; target_date: string | null; project_id: string; state_id: string }[] };
type HomeCounts = { counts: { toRead: number; toDo: number; toReview: number }; toRead: { id: string }[]; tonightNotes: number };

const get = async <T>(request: APIRequestContext, path: string) => (await (await request.get(path, { headers: BEARER })).json()) as T;
const post = (request: APIRequestContext, path: string, data: unknown) => request.post(path, { headers: BEARER, data });

/** Synthetic rows: more important dated tasks than fit, one undated urgent task, one thread marked important. */
async function seed(request: APIRequestContext) {
  const feed = await get<Feed>(request, '/api/v1/work-items');
  const project_id = feed.projects[0]!.id;
  const app = await get<{ date: string; timeZone: string }>(request, '/api/v1/home');
  expect([app.timeZone, app.date]).toEqual([APP_ZONE, TODAY]);
  if (!feed.items.some((i) => i.name.startsWith('Synthetic home'))) {
    const make = (name: string, priority: string, target_date: string | null) => post(request, '/api/v1/work-items/create', { id: crypto.randomUUID(), project_id, name, priority, ...(target_date ? { target_date } : {}) });
    await make('Synthetic home late', 'high', plus(-1));
    await make('Synthetic home today', 'urgent', TODAY);
    await make('Synthetic home soon', 'medium', plus(2));
    for (let i = 4; i < 16; i++) await make(`Synthetic home later ${i}`, 'high', plus(i));
    await make('Synthetic home undated', 'urgent', null);
  }
  await post(request, '/api/v1/mail/sync', {});
  const inbox = await get<{ people: { id: string }[]; notifications: { id: string }[] }>(request, '/api/v1/mail/inbox');
  const thread = inbox.people[0] ?? inbox.notifications[0];
  if (thread) await request.put('/api/v1/importance', { headers: BEARER, data: { kind: 'mail', id: thread.id, important: true, reason: 'Synthetic: asks for a reply' } });
}

async function open(page: Page) {
  await page.clock.setFixedTime(NOW);
  await page.goto('/raw#settings');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
  await page.goto('/');
  await expect(page.locator('[data-count="toDo"]')).toBeVisible();
}
const noScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.body.scrollHeight <= innerHeight)).toBe(true);

test.describe('card 36: one screen home and the thoughts bar', () => {
  const errors: string[] = [];
  const sends: string[] = [];
  test.beforeAll(async ({ request }) => seed(request));
  test.beforeEach(({ page }) => {
    errors.length = 0; sends.length = 0;
    // Card 41: the real MailReader shows HTML mail in a sandboxed frame (card 25); Chrome logs each script it refuses
    // there. Card 37's spec treats the same message as known.
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Blocked script execution in \'about:srcdoc\'')) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/v1\/mail\/(send|outbox)/.test(r.url())) sends.push(r.url()); });
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test('check 3: counts equal GET /api/v1/home, one list at a time, never a scroll', async ({ page, request }) => {
    await open(page);
    const home = await get<HomeCounts>(request, '/api/v1/home');
    for (const k of ['toRead', 'toDo', 'toReview'] as const) await expect(page.locator(`[data-count="${k}"]`)).toHaveText(String(home.counts[k]));
    expect(home.counts.toDo).toBeGreaterThan(8);
    await noScroll(page);
    const chip = (k: string) => page.locator(`[data-chip="${k}"]`);
    await chip('toDo').click();
    await expect(page.locator('.pv[data-panel="toDo"]')).toBeVisible();
    await expect(page.locator('.pv')).toHaveCount(1);
    await expect(page.locator('.pmore')).toContainText(/\d+ more here · See everything/);
    await noScroll(page);
    await chip('toReview').click();
    await expect(page.locator('.pv[data-panel="toReview"]')).toBeVisible();
    await expect(page.locator('.pv')).toHaveCount(1);
    await expect(page.locator('.pv .grp').first()).toContainText('No due date');
    await noScroll(page);
    await chip('toReview').click();
    await expect(page.locator('.pv')).toHaveCount(0);
    await chip('toRead').click();
    await expect(page.locator('.pv[data-panel="toRead"]')).toBeVisible();
    await noScroll(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('.pv')).toHaveCount(0);
    // Keys 1 to 3 open the lists too.
    await page.keyboard.press('2');
    await expect(page.locator('.pv[data-panel="toDo"]')).toBeVisible();
  });

  test('check 3: urgency is color only, importance is 1 to 3 bars, no font size change, no emoji', async ({ page }) => {
    await open(page);
    await page.locator('[data-chip="toDo"]').click();
    const rows = page.locator('.pv .row:not([hidden])');
    await expect(rows.first()).toBeVisible();
    const seen = await rows.evaluateAll((els) => els.map((el) => {
      const bars = [...el.querySelectorAll('.imp i')].map((i) => getComputedStyle(i).backgroundColor);
      return { u: el.getAttribute('data-u'), i: el.querySelector('.imp')?.getAttribute('data-i'), lit: bars.filter((b) => b !== 'rgb(46, 46, 46)'), font: getComputedStyle(el.querySelector('.t1, .nm')!).fontSize };
    }));
    const color = { now: 'rgb(255, 97, 102)', soon: 'rgb(255, 178, 36)', later: 'rgb(161, 161, 161)' } as Record<string, string>;
    for (const r of seen) {
      expect(['1', '2', '3']).toContain(r.i);
      expect(r.lit.length).toBe(Number(r.i));
      for (const c of r.lit) expect(c).toBe(color[r.u!]);
    }
    expect(new Set(seen.map((r) => r.u))).toEqual(new Set(['now', 'soon', 'later']));
    expect(new Set(seen.map((r) => r.i)).size).toBeGreaterThan(1);
    expect(new Set(seen.map((r) => r.font)).size).toBe(1);
    expect(await page.evaluate(() => /\p{Extended_Pictographic}/u.test(document.body.innerText))).toBe(false);
  });

  test('check 3: a mail row opens the thread in place; Esc returns', async ({ page, request }) => {
    const home = await get<HomeCounts>(request, '/api/v1/home');
    test.skip(!home.toRead.length, 'fake Gmail gave no thread to mark important');
    await open(page);
    await page.locator('[data-chip="toRead"]').click();
    await page.locator('.pv .row').first().click();
    await expect(page.locator('section.reader[data-reader]')).toBeVisible();
    await expect(page).toHaveURL((u) => u.pathname === '/');
    await noScroll(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('section.reader[data-reader]')).toHaveCount(0);
    await expect(page.locator('.pv[data-panel="toRead"]')).toBeVisible();
  });

  test('card 42: Archive in the reader shows Undo and z brings the thread back; a reply on the home has no emoji', async ({ page, request }) => {
    const home = await get<HomeCounts>(request, '/api/v1/home');
    test.skip(!home.toRead.length, 'fake Gmail gave no thread to mark important');
    const id = home.toRead[0]!.id;
    // Card 47: After archiving defaults to the next thread; this test checks the reader closes, so it pins "list".
    await page.addInitScript(() => localStorage.setItem('btd.prefs.v1', JSON.stringify({ afterArchive: 'list', replyDefault: 'reply', singleKeys: true })));
    type Inbox = Record<string, { id: string }[]>;
    const inInbox = async () => Object.values(await get<Inbox>(request, '/api/v1/mail/inbox')).flat().some((r) => r?.id === id);
    await open(page);
    await page.locator('[data-chip="toRead"]').click();
    await page.locator(`.pv .row[data-id="${id}"]`).click();
    const reader = page.locator('section.reader[data-reader]');
    await expect(reader).toBeVisible();
    await reader.getByRole('button', { name: /^Reply to .+…$|^Reply$/ }).first().click();
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
    expect(await page.evaluate(() => document.body.innerText.match(/\p{Extended_Pictographic}/gu) ?? [])).toEqual([]);
    const keep = page.getByRole('button', { name: 'Close and keep the draft' });
    if (await keep.count()) await keep.click();
    await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0);
    await reader.getByRole('toolbar', { name: 'Thread actions' }).getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(reader).toHaveCount(0);
    await expect.poll(inInbox).toBe(false);
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('z');
    await expect.poll(inInbox, { timeout: 5000 }).toBe(true);
  });

  test('check 4: the bar guesses inline, reads btd grammar, and adds the to do', async ({ page, request }) => {
    await open(page);
    const url = page.url();
    const bar = page.locator('#bt');
    await bar.click();
    await bar.pressSequentially('call the synthetic bank');
    await expect(page.locator('.kind[aria-pressed="true"]')).toHaveText('To do');
    await expect(page.locator('.kind')).toHaveCount(3);
    await bar.fill('');
    await bar.pressSequentially('Synthetic bar task due: ne');
    await page.keyboard.press('Tab');
    await expect(bar).toHaveValue('Synthetic bar task due: next wednesday ');
    await bar.pressSequentially('!!! #syn');
    await page.keyboard.press('Space');
    const due = resolveDate('next wednesday', TODAY)!;
    await expect(page.locator('.tok')).toHaveCount(3);
    await expect(page.locator('.tok[data-k="priority"]')).toContainText('Urgent');
    await expect(page.locator('.marks mark')).toHaveCount(3);
    await expect(page.locator('.pvw .nm')).toHaveText('Synthetic bar task');
    await page.keyboard.press('Enter');
    await expect(page.locator('.utoast.on')).toContainText('Added to To do');
    const made = (await get<Feed>(request, '/api/v1/work-items')).items.find((i) => i.name === 'Synthetic bar task');
    expect(made).toMatchObject({ priority: 'urgent', target_date: due });
    expect(page.url()).toBe(url);
    // No date: it waits in To review.
    await bar.pressSequentially('Synthetic undated from the bar !!');
    await page.keyboard.press('Enter');
    await expect(page.locator('.utoast.on')).toContainText('To review');
    await bar.blur();
    await page.keyboard.press('Escape');
    await page.locator('[data-chip="toReview"]').click();
    await expect(page.locator('.pv')).toContainText('Synthetic undated from the bar');
  });

  test('check 4: Email saves a Gmail draft and sends nothing; Note counts tonight', async ({ page, request }) => {
    await open(page);
    const bar = page.locator('#bt');
    await bar.click();
    await bar.pressSequentially('email ana@example.com about the synthetic plan');
    await expect(page.locator('.kind[aria-pressed="true"]')).toHaveText('Email');
    await expect(page.locator('#fTo')).toHaveValue('ana@example.com');
    await expect(page.locator('#fS')).toHaveValue('About the synthetic plan');
    await page.keyboard.press('Enter');
    await expect(page.locator('.utoast.on')).toContainText('Nothing was sent');
    const drafts = await get<{ subject: string }[]>(request, '/api/v1/mail/drafts');
    expect(drafts.some((d) => d.subject === 'About the synthetic plan')).toBe(true);
    expect(sends).toEqual([]);
    const before = (await get<HomeCounts>(request, '/api/v1/home')).tonightNotes;
    await expect(page.locator('.bar [data-notes-n]')).toHaveText(String(before));
    await bar.pressSequentially('a synthetic thought about https://example.com/ui');
    await expect(page.locator('.kind[aria-pressed="true"]')).toHaveText('Note');
    await page.keyboard.press('Enter');
    await expect(page.locator('.bar [data-notes-n]')).toHaveText(String(before + 1));
    expect((await get<HomeCounts>(request, '/api/v1/home')).tonightNotes).toBe(before + 1);
    // The empty bar lists tonight's notes, each with Turn into.
    await expect(page.locator('.tonight .nr').first()).toContainText('a synthetic thought');
    await expect(page.locator('.tonight [data-a="note-use"]').first()).toBeVisible();
  });

  test('undo with z, ⌘K saves a note, reduced motion turns motion off', async ({ page, request }) => {
    await open(page);
    await page.locator('[data-chip="toDo"]').click();
    const first = page.locator('.pv .row').first();
    const name = (await first.locator('.nm').textContent())!.trim();
    await first.locator('[data-a="complete"]').click();
    await expect(page.locator('.utoast.on')).toContainText('Done');
    await expect(page.locator('.pv .row .nm', { hasText: name })).toHaveCount(0);
    await page.keyboard.press('z');
    await expect(page.locator('.utoast.on')).toContainText('Undone');
    await expect(page.locator('.pv .row .nm', { hasText: name }).first()).toBeVisible();
    const before = (await get<HomeCounts>(request, '/api/v1/home')).tonightNotes;
    await page.keyboard.press('ControlOrMeta+k');
    await page.locator('#palIn').fill('synthetic palette note');
    await expect(page.locator('#palList li').first()).toContainText('Save as a note');
    await page.keyboard.press('Enter');
    await expect(page.locator('.bar [data-notes-n]')).toHaveText(String(before + 1));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await expect(page.locator('[data-count="toDo"]')).toBeVisible();
    const slow = await page.evaluate(() => [...document.querySelectorAll('.btd-home *')].filter((el) => {
      const s = getComputedStyle(el), ms = (v: string) => Math.max(...v.split(',').map((x) => parseFloat(x) * (x.trim().endsWith('ms') ? 1 : 1000)));
      return ms(s.transitionDuration) > 0.1 || ms(s.animationDuration) > 0.1;
    }).length);
    expect(slow).toBe(0);
  });
});

test("card 52 l: the spec's today is the app's day at 23:30 and 12:00 Eastern", () => {
  expect(dayIn(new Date('2026-12-09T04:30:00Z'), APP_ZONE)).toBe('2026-12-08'); // 23:30 EST, already Dec 9 in UTC
  expect(dayIn(new Date('2026-12-08T17:00:00Z'), APP_ZONE)).toBe('2026-12-08'); // 12:00 EST
  expect(dayIn(new Date('2026-07-01T03:30:00Z'), APP_ZONE)).toBe('2026-06-30'); // 23:30 EDT
});
