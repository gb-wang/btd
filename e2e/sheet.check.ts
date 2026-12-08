import { expect, test, type Page } from '@playwright/test';

// Card 43 (GOAL-ui check 6): every button on the #mail reader's thread bar takes its own tap, in the phone's bottom
// sheet and the desktop drawer, before and after the thread scrolls; Archive then z brings the thread back.
// Synthetic server and fake Gmail. Run: MATCH=sheet.check.ts bunx playwright test --config e2e/pages.config.ts
const H = { authorization: 'Bearer sk-demo-phase2' };

/** Buttons whose center is not the button itself (or inside it), with what covers them. */
const covered = (page: Page) => page.evaluate(() => {
  const drawer = document.querySelector('[data-drawer]')!;
  const bar = drawer.querySelector('[role="toolbar"][aria-label="Thread actions"]');
  const close = [...drawer.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Close');
  const out: string[] = [];
  for (const b of [...(bar?.querySelectorAll('button') ?? []), ...(close ? [close] : [])]) {
    if (!(b as HTMLElement).offsetWidth) continue; // not shown at this width
    b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = b.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(hit === b || b.contains(hit))) out.push(`${b.textContent?.trim()} under ${hit ? `${hit.tagName.toLowerCase()}.${String((hit as HTMLElement).className).split(' ')[0]}` : 'nothing'}`);
  }
  return { out, n: bar?.querySelectorAll('button').length ?? 0 };
});

// Reduced motion drops the page's entrance transform, so the sheet then lies in the viewport, not inside the page.
for (const motion of ['no-preference', 'reduce'] as const)
test(`#mail reader (${motion} motion): every thread bar button takes its own tap before and after the thread scrolls; Archive then z`, async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: motion });
  // Card 47: After archiving defaults to the next thread; this spec checks the reader closes, so it pins "list".
  await page.addInitScript(() => localStorage.setItem('btd.prefs.v1', JSON.stringify({ afterArchive: 'list', replyDefault: 'reply', singleKeys: true })));
  await page.goto('/#mail');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const mail = page.locator('[data-page="mail"]');
  await expect(mail.locator('[data-row]').first()).toBeVisible({ timeout: 20_000 });
  const id = await mail.locator('[data-row]').first().getAttribute('data-row');
  await mail.locator('[data-row] .pr-open').first().click();
  const drawer = page.locator('[data-drawer]');
  await expect(drawer.getByRole('button', { name: /^Reply to .+…$|^Reply$/ }).first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(800); // the sheet's entrance ends

  const before = await covered(page);
  expect(before.n).toBeGreaterThanOrEqual(3); // card 45: Archive, Snooze, More
  expect(before.out, 'before scrolling').toEqual([]);

  // Scroll the thread as a person would: wheel inside it, and every scroller in the drawer to its end.
  const box = (await drawer.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.7);
  await page.mouse.wheel(0, 2000);
  await page.evaluate(() => { for (const e of [document.querySelector('[data-drawer]'), ...document.querySelectorAll('[data-drawer] *')]) { const el = e as HTMLElement; if (el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight; } });
  await page.waitForTimeout(300);
  expect((await covered(page)).out, 'after scrolling').toEqual([]);

  const inInbox = async () => Object.values(await (await request.get('/api/v1/mail/inbox', { headers: H })).json() as Record<string, { id: string }[]>).flat().some((r) => r?.id === id);
  await drawer.getByRole('toolbar', { name: 'Thread actions' }).getByRole('button', { name: 'Archive', exact: true }).click({ timeout: 5000 });
  await expect(drawer).toHaveCount(0);
  await expect.poll(inInbox).toBe(false);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('z');
  await expect.poll(inInbox, { timeout: 5000 }).toBe(true);
});
