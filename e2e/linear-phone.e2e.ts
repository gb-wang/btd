import { expect, test, type Page } from '@playwright/test';

// Linear style phone polish (GOAL.md, run linear-phone). Shared and append only across cards 10 to 12.
async function signIn(page: Page) {
  await page.goto('/#items');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Work items' })).toBeVisible();
  await expect(page.locator('.btd-item-list-row').first()).toBeVisible();
}

const phone = (name: string) => name.startsWith('mobile-');

// Card 10: checks 1, 2 and 4.
test('phone list: no empty groups, no idle add rows, no unset props, titles wrap to 2 lines @linear', async ({ page }, info) => {
  test.skip(!phone(info.project.name), 'phone widths only');
  await signIn(page);
  const sections = page.locator('.btd-item-list > section');
  const visible = (await sections.evaluateAll((els) => els.map((s) => ({ label: s.getAttribute('aria-label'), rows: s.querySelectorAll('.btd-item-list-row').length, shown: getComputedStyle(s).display !== 'none' }))))
    .filter((s) => s.shown);
  expect(visible.length).toBeGreaterThan(0);
  for (const s of visible) expect(s.rows, `group ${s.label}`).toBeGreaterThan(0);
  await expect(page.locator('.btd-item-list').getByRole('button', { name: 'New work item' }).filter({ visible: true })).toHaveCount(0);
  await expect(page.locator('.btd-item-list .btd-prop[data-empty]').filter({ visible: true })).toHaveCount(0);
  const title = page.locator('.btd-item-list-row').filter({ hasText: 'longer name to check wrapping' }).locator('> div:first-child > span:last-child');
  const m = await title.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { lines: Math.round(el.getBoundingClientRect().height / parseFloat(cs.lineHeight)), overflow: el.scrollWidth - el.clientWidth };
  });
  expect(m.lines).toBeLessThanOrEqual(2);
  expect(m.overflow).toBeLessThanOrEqual(1);
});

test('phone list: the group header + still opens the inline input @linear', async ({ page }, info) => {
  test.skip(!phone(info.project.name), 'phone widths only');
  await signIn(page);
  await page.getByRole('button', { name: 'Add to Backlog' }).click();
  await expect(page.getByRole('textbox', { name: 'New work item in Backlog' })).toBeVisible();
});

test('desktop list: empty groups and New work item rows still show @linear', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-1280', 'desktop only');
  await signIn(page);
  const empty = page.locator('.btd-item-list > section').filter({ hasNot: page.locator('.btd-item-list-row') });
  expect(await empty.count()).toBeGreaterThan(0);
  await expect(empty.first()).toBeVisible();
  await expect(page.locator('.btd-item-list').getByRole('button', { name: 'New work item' }).first()).toBeVisible();
});

// Card 11: check 3, one row header and a floating Add button.
test('phone header is one row with search, Display and a floating Add @linear', async ({ page }, info) => {
  test.skip(!phone(info.project.name), 'phone widths only');
  await signIn(page);
  const header = page.locator('.btd-items-pane .btd-page-header');
  expect((await header.boundingBox())!.height).toBeLessThanOrEqual(64);
  await expect(header.getByRole('radiogroup', { name: 'Layout' })).toBeHidden();
  const search = header.getByRole('button', { name: 'Search work items' });
  await search.click();
  const field = header.getByRole('searchbox', { name: 'Search work items' }).or(header.getByRole('textbox', { name: 'Search work items' }));
  await expect(field).toBeVisible();
  expect((await header.boundingBox())!.height).toBeLessThanOrEqual(64);
  await page.keyboard.press('Escape');
  await expect(field).toBeHidden();
  await search.click();
  await header.getByRole('button', { name: 'Close search' }).click();
  await expect(search).toBeVisible();
  await header.getByRole('button', { name: 'Display' }).click();
  await page.getByRole('menu').getByText('Board', { exact: true }).click();
  await expect(page.locator('.btd-motion-scope > section[aria-label]').first()).toBeVisible();
  await header.getByRole('button', { name: 'Display' }).click();
  await page.getByRole('menu').getByText('List', { exact: true }).click();
  await expect(page.locator('.btd-item-list')).toBeVisible();

  const fab = page.getByRole('button', { name: 'Add work item' });
  const box = (await fab.boundingBox())!, vp = page.viewportSize()!;
  expect(box.width).toBeGreaterThanOrEqual(56);
  expect(box.height).toBeGreaterThanOrEqual(56);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
  const tabs = (await page.locator('.btd-tabbar').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(tabs.y);
  await page.locator('.btd-item-list').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const last = (await page.locator('.btd-item-list-row').last().boundingBox())!;
  expect(last.y + last.height <= box.y || last.x + last.width <= box.x).toBe(true);
  await fab.click();
  await expect(page.getByRole('dialog', { name: 'Create work item' })).toBeVisible();
});

test('desktop header keeps the Layout control and the Add button @linear', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-1280', 'desktop only');
  await signIn(page);
  const header = page.locator('.btd-items-pane .btd-page-header');
  await expect(header.getByRole('radiogroup', { name: 'Layout' })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Add work item' })).toBeVisible();
  await expect(header.getByRole('searchbox', { name: 'Search work items' }).or(header.getByRole('textbox', { name: 'Search work items' }))).toBeVisible();
  await expect(page.locator('.btd-fab')).toBeHidden();
});

// Card 12: checks 5 and 6.
async function openDetails(page: Page) {
  await page.locator('.btd-item-list-row').filter({ hasText: 'Synthetic hold target' }).getByText('Synthetic hold target').click();
  const panel = page.locator('aside.btd-inspector');
  await expect(panel).toBeVisible();
  return panel;
}

test('phone details: key once, property chips, no tip on tap @linear', async ({ page }, info) => {
  test.skip(!phone(info.project.name), 'phone widths only');
  await signIn(page);
  const panel = await openDetails(page);
  const key = (await panel.getAttribute('aria-label'))!.split(' ')[0]!;
  await expect(panel.getByText(key, { exact: true }).filter({ visible: true })).toHaveCount(1);
  for (const word of ['Due date', 'Start date']) await expect(panel.getByText(word, { exact: true }).filter({ visible: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /^Due date/ })).toBeVisible();
  const chips = panel.locator('section[aria-label="Properties"] > div');
  const boxes = await chips.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes.length).toBe(6);
  for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(44);
  expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBeLessThan(boxes.length);
  const scroller = panel.locator('.overflow-y-auto').first();
  expect(await scroller.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await panel.getByRole('button', { name: /^Due date/ }).tap();
  await page.waitForTimeout(700);
  await expect(page.locator('[role=tooltip]')).toHaveCount(0);
});

test('desktop details keep the property label column @linear', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-1280', 'desktop only');
  await signIn(page);
  const panel = await openDetails(page);
  await expect(panel.locator('section[aria-label="Properties"]').getByText('Due date', { exact: true }).first()).toBeVisible();
  await expect(panel.locator('section[aria-label="Properties"]').getByText('State', { exact: true })).toBeVisible();
});
