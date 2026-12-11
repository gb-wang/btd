import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// Card 52: home polish from Gabriel's screenshots of the live home. a) initials centered in the greeting's avatars,
// b) the new shell's columns share the page background, c) chip labels sit on the sentence baseline, d) Pinned goals
// and Screen time line up with the greeting (closed and with each list open), e) no dash or empty avatar in the
// sentence, f) "All mail" shows once with a list open. SHOT_DIR=<dir> also saves screenshots.
// Run: MATCH=home-polish.check.ts bunx playwright test --config e2e/pages.config.ts. Synthetic data only.
const BEARER = { authorization: 'Bearer sk-demo-phase2' };
const get = async <T>(r: APIRequestContext, path: string) => (await (await r.get(path, { headers: BEARER })).json()) as T;

async function seed(request: APIRequestContext) {
  const feed = await get<{ projects: { id: string }[]; items: { name: string }[] }>(request, '/api/v1/work-items');
  if (!feed.items.some((i) => i.name === 'Synthetic polish undated')) {
    const project_id = feed.projects[0]!.id;
    for (const [name, target_date] of [['Synthetic polish undated', null], ['Synthetic polish due', new Date().toISOString().slice(0, 10)]] as const)
      await request.post('/api/v1/work-items/create', { headers: BEARER, data: { id: crypto.randomUUID(), project_id, name, priority: 'high', ...(target_date ? { target_date } : {}) } });
  }
  await expect(await request.post('/api/v1/mail/sync', { headers: BEARER, data: {} })).toBeOK();
  // Use the same three synthetic senders even if a preceding reader opened their mail.
  const ids = ['t-m2', 't-m3', 't-a1'];
  const toRead = async () => (await get<{ toRead: { id: string }[] }>(request, '/api/v1/home')).toRead.map(row => row.id);
  for (const id of new Set([...await toRead(), ...ids])) {
    const important = ids.includes(id);
    if (important) {
      await expect(await request.post('/api/v1/mail/read', { headers: BEARER, data: { id, read: false } })).toBeOK();
    }
    await expect(await request.put('/api/v1/importance', { headers: BEARER,
      data: { kind: 'mail', id, important, reason: 'Synthetic greeting layout' } })).toBeOK();
  }
  await expect.poll(async () => (await toRead()).sort()).toEqual([...ids].sort());
}

async function open(page: Page) {
  await page.goto('/#home');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name="password"]')).toHaveCount(0);
  await seed(page.request);
  await page.reload();
  await expect(page.locator('.hello [data-chip="toRead"]')).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
}

const openList = async (page: Page, k: string) => {
  await page.locator(`.hello [data-chip="${k}"]`).click();
  await expect(page.locator('#panel .pv')).toBeVisible();
  await page.waitForTimeout(1200);
};

const shot = async (page: Page, name: string, project: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${project}-${name}.png` });
};

test('card 52: home polish a to f', async ({ page }, info) => {
  test.setTimeout(180_000);
  const desktop = info.project.name.includes('1440');
  await open(page);
  await shot(page, 'home', info.project.name);
  const bad: string[] = [];

  // a) initials centered in every avatar of the sentence, inside the circle.
  bad.push(...await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.hello .av')].flatMap((av) => {
    const t = [...av.childNodes].find((n) => n.nodeType === 3 && n.textContent!.trim());
    if (!t || parseFloat(getComputedStyle(av).fontSize) === 0) return [];
    const r = document.createRange(); r.selectNodeContents(t);
    const tb = r.getBoundingClientRect(), cb = av.getBoundingClientRect();
    const dy = (tb.top + tb.bottom) / 2 - (cb.top + cb.bottom) / 2, dx = (tb.left + tb.right) / 2 - (cb.left + cb.right) / 2;
    const fits = tb.top >= cb.top - 0.5 && tb.bottom <= cb.bottom + 0.5 && tb.left >= cb.left - 0.5 && tb.right <= cb.right + 0.5;
    return Math.abs(dy) > 1 || Math.abs(dx) > 1 || !fits ? [`a: "${t.textContent}" off center by ${dx.toFixed(1)},${dy.toFixed(1)}px${fits ? '' : ', clipped'}`] : [];
  })));

  // b) every element in the new shell's columns paints nothing or the page's own background.
  bad.push(...await page.evaluate(() => {
    const page = getComputedStyle(document.querySelector('.btd-home')!).backgroundColor;
    const els = [...document.querySelectorAll<HTMLElement>('.home-stage, .home-stage > *, .home-col > *, .home-col .anchor')];
    return els.flatMap((el) => { const bg = getComputedStyle(el).backgroundColor; return bg === 'rgba(0, 0, 0, 0)' || bg === page ? [] : [`b: ${el.tagName.toLowerCase()}.${el.className} is ${bg}, page is ${page}`]; });
  }));

  // c) each chip's label shares the baseline of the sentence's words on its line.
  bad.push(...await page.evaluate(() => {
    const box = (n: Node) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); };
    const words = [...document.querySelectorAll<HTMLElement>('.hello > .w:not(.chip)')].filter((w) => w.textContent!.trim()).map((w) => ({ w: w.textContent!.trim(), b: box(w.firstChild!) }));
    return [...document.querySelectorAll<HTMLElement>('.hello .chip u')].flatMap((u) => {
      const label = [...u.childNodes].find((n) => n.nodeType === 3 && /[a-z]/i.test(n.textContent!))!, lb = box(label);
      const near = words.map((x) => ({ ...x, o: Math.min(lb.bottom, x.b.bottom) - Math.max(lb.top, x.b.top) })).sort((p, q) => q.o - p.o)[0]!;
      const d = lb.bottom - near.b.bottom;
      return Math.abs(d) > 1 ? [`c: "${label.textContent!.trim()}" baseline ${d.toFixed(1)}px off "${near.w}"`] : [];
    });
  }));

  // e) no dash, hyphen or empty avatar in the sentence: initials or a named glyph only.
  bad.push(...await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.hello .av')].flatMap((av) => {
    const text = av.textContent!.trim(), path = av.querySelector('path')?.getAttribute('d') ?? '';
    if (/^[–-]$/.test(text) || /^M[\d.]+ [\d.]+h[\d.]+$/.test(path)) return [`e: dash avatar`];
    return text || av.dataset.glyph ? [] : [`e: empty avatar`];
  })));

  // g) round 2: a chip that starts a wrapped line starts at the greeting's left edge (A3's margin 0 -6px).
  bad.push(...await page.evaluate(() => {
    const left = document.querySelector('.hello')!.getBoundingClientRect().left;
    const items = [...document.querySelectorAll<HTMLElement>('.hello > .w')].map((w) => ({ w, r: w.getBoundingClientRect() }));
    const starts = items.filter(({ w, r }) => w.classList.contains('chip') && !items.some((o) => o.w !== w && Math.abs(o.r.top - r.top) < 8 && o.r.left < r.left));
    const out = starts.flatMap(({ w }) => { const d = w.querySelector('.stack')!.getBoundingClientRect().left - left; return Math.abs(d) > 1 ? [`g: "${w.textContent!.trim()}" starts its line ${d.toFixed(1)}px in`] : []; });
    return starts.length ? out : ['g: no chip starts a wrapped line'];
  }));

  // h) round 2: numbers in the margins are Geist with even digits, not Geist Mono.
  bad.push(...await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.side .mono, .side .st-total, .m-strip .mono')].filter((el) => el.getClientRects().length).flatMap((el) => {
    const cs = getComputedStyle(el);
    return /mono/i.test(cs.fontFamily) || !cs.fontVariantNumeric.includes('tabular-nums') ? [`h: "${el.textContent}" is ${cs.fontFamily.split(',')[0]} ${cs.fontVariantNumeric}`] : [];
  })));
  if (desktop) expect(await page.locator('.side .st-total').count()).toBe(1);

  // i) round 2: in each avatar stack the first circle is on top, so the next one never covers it.
  bad.push(...await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.hello .stack')].flatMap((s) => {
    const [first, second] = [...s.querySelectorAll<HTMLElement>('.av')]; if (!first || !second) return [];
    const a = first.getBoundingClientRect(), b = second.getBoundingClientRect(); if (b.left >= a.right) return [];
    const hit = document.elementFromPoint((b.left + a.right) / 2, (a.top + a.bottom) / 2);
    return first.contains(hit) ? [] : [`i: "${first.textContent || first.dataset.glyph || 'avatar'}" is covered by the next circle`];
  })));

  // j) round 3: a glyph circle (task ring, draft pencil) is whole: no other circle covers any edge of its glyph.
  bad.push(...await page.evaluate(() => {
    const glyphs = [...document.querySelectorAll<HTMLElement>('.hello .stack .av[data-glyph="task"], .hello .stack .av[data-glyph="draft"]')];
    const out = glyphs.flatMap((av) => {
      const r = av.querySelector('svg')!.getBoundingClientRect(), mx = (r.left + r.right) / 2, my = (r.top + r.bottom) / 2;
      const pts: [string, number, number][] = [['left', r.left + 0.5, my], ['right', r.right - 0.5, my], ['top', mx, r.top + 0.5], ['bottom', mx, r.bottom - 0.5]];
      const hidden = pts.filter(([, x, y]) => !av.contains(document.elementFromPoint(x, y))).map(([n]) => n);
      return hidden.length ? [`j: ${av.dataset.glyph} glyph covered at ${hidden.join(', ')}`] : [];
    });
    return glyphs.length ? out : ['j: no task or draft glyph in the sentence'];
  }));

  // k) round 3: the chip counts are Geist with even digits, not Geist Mono (no slashed zero).
  bad.push(...await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.hello .chip .cnum')].flatMap((el) => {
    const cs = getComputedStyle(el);
    return /mono/i.test(cs.fontFamily) || !cs.fontVariantNumeric.includes('tabular-nums') ? [`k: count "${el.textContent}" is ${cs.fontFamily.split(',')[0]} ${cs.fontVariantNumeric}`] : [];
  })));

  // d) desktop: the side labels' tops line up with the greeting's top, closed and with each list open. f) one All mail.
  const sides = async (state: string) => {
    if (!desktop) return;
    const d = await page.evaluate(() => {
      const hello = document.querySelector('.hello')!.getBoundingClientRect().top;
      return [...document.querySelectorAll('.side .lab')].map((l) => l.getBoundingClientRect().top - hello);
    });
    if (d.length !== 2 || d.some((x) => Math.abs(x) > 2)) bad.push(`d (${state}): side tops off the greeting by ${d.map((x) => x.toFixed(0)).join(', ')}px`);
  };
  await sides('closed');
  for (const k of ['toRead', 'toDo', 'toReview']) {
    await openList(page, k);
    await sides(`${k} open`);
    const allMail = await page.locator('[data-slot="home"]').getByText('All mail', { exact: true }).evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent && e.getClientRects().length).length);
    if (k === 'toRead' && allMail !== 1) bad.push(`f: "All mail" visible ${allMail} times with the list open`);
    if (k === 'toRead') await shot(page, 'to-read-open', info.project.name);
  }
  console.log(`${info.project.name}: ${bad.length ? '\n' + bad.join('\n') : 'all pass'}`);
  expect(bad).toEqual([]);
});

test('an old Calendar bookmark has the same background as Calendar', async ({ page }) => {
  await open(page);
  const background = () => page.locator('.btd-home').evaluate(el => getComputedStyle(el).backgroundColor);
  await page.goto('/#calendar');
  const expected = await background();
  await page.goto('/raw#calendar');
  await expect(page).toHaveURL(/\/#calendar$/);
  expect(await background()).toBe(expected);
});
