// GOAL item 2 at 390 wide by touch alone: taps and long presses, no hover, right click or keyboard.
// Every item it makes is titled Synthetic and is gone by the end (deleted in the test, swept after).
import { expect, test, type Page } from '@playwright/test';

const API = { authorization: 'Bearer sk-demo-phase2', 'content-type': 'application/json' };

async function signIn(page: Page) {
  await page.goto('/#items');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).tap();
  await expect(page.getByRole('heading', { name: 'Work items' })).toBeVisible();
}

// A real touch hold through Chromium's input pipeline, then the lift (see e2e/longpress.e2e.ts).
async function longPress(page: Page, text: string) {
  const title = page.locator('[data-item-id]').getByText(text, { exact: true });
  // A row that just moved glides there in a view transition, which holds the list's touches meanwhile,
  // and may have moved off screen: measure until its title is on screen and takes touches.
  let [x, y] = [0, 0];
  await expect.poll(async () => {
    await title.scrollIntoViewIfNeeded();
    const box = (await title.boundingBox())!;
    [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    return page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.textContent, [x, y]);
  }).toBe(text);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(600);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const menu = page.getByLabel('Context menu');
  await expect(menu).toBeVisible();
  return menu;
}

async function openMore(page: Page) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).tap();
  const sheet = page.getByRole('dialog', { name: 'More' });
  await expect(sheet).toBeVisible();
  return sheet;
}

test.describe('every feature by touch at 390 wide', () => {
  // One after another in one worker: the walk counts rows and sweeps its own items.
  test.describe.configure({ mode: 'default' });
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile-390', 'the reach walk runs at 390 wide only');
    await signIn(page);
  });

  // Sweeps only what this test made: skipped projects run afterEach too, alongside the 390 walk.
  const made: string[] = [];
  test.afterEach(async ({ request }) => {
    if (!made.length) return;
    const feed = await (await request.get('/api/v1/work-items', { headers: API })).json() as { items: { id: string; name: string }[] };
    for (const item of feed.items.filter((i) => made.some((name) => i.name.startsWith(name)))) {
      await request.post('/api/v1/work-items/delete', { headers: API, data: { id: item.id } });
    }
  });

  test('create an item, rename it, change its state, finish it and delete it', async ({ page }) => {
    const name = `Synthetic reach ${Date.now()}`;
    const renamed = `${name} renamed`;
    made.push(name);
    await page.getByRole('button', { name: 'Add work item' }).tap();
    const create = page.getByRole('dialog', { name: 'Create work item' });
    await create.getByRole('textbox', { name: 'Title' }).tap();
    await create.getByRole('textbox', { name: 'Title' }).fill(name);
    await create.getByRole('button', { name: 'Create work item', exact: true }).tap();
    await expect(create).toHaveCount(0);
    await expect(page.locator('[data-item-id]', { hasText: name })).toBeVisible();

    // A new item opens in the inspector; close it and open it again with a tap on its title.
    const inspector = page.getByRole('complementary', { name: new RegExp(name) });
    await expect(inspector).toBeVisible();
    await inspector.getByRole('button', { name: 'Close' }).tap();
    await expect(inspector).toHaveCount(0);
    await page.locator('[data-item-id]', { hasText: name }).getByText(name, { exact: true }).tap();
    await expect(inspector).toBeVisible();
    const title = inspector.getByRole('textbox', { name: 'Title' });
    await title.tap();
    await title.fill(renamed);
    // Leave the field with a tap elsewhere in the inspector, the way a phone user would.
    await inspector.getByRole('region', { name: 'History' }).tap();
    await inspector.getByRole('button', { name: 'Close' }).tap();
    const renamedRow = page.locator('[data-item-id]', { hasText: renamed });
    await expect(renamedRow).toBeVisible();

    // State from the row's own state button.
    await renamedRow.getByRole('button', { name: /^State:/ }).tap();
    await page.getByRole('menuitemradio').filter({ hasNotText: 'Backlog' }).first().tap();
    await expect(renamedRow.getByRole('button', { name: 'State: Backlog' })).toHaveCount(0);

    // Finish it from the long press menu.
    let menu = await longPress(page, renamed);
    await menu.getByRole('menuitem', { name: 'Mark Done' }).tap();
    await expect(menu).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Completed' }).getByText(renamed)).toBeVisible();

    // Delete it from the long press menu, confirming in the banner.
    menu = await longPress(page, renamed);
    await menu.getByRole('menuitem', { name: 'Delete' }).tap();
    await page.getByRole('button', { name: 'Delete Work Item' }).tap();
    await expect(page.locator('[data-item-id]', { hasText: renamed })).toHaveCount(0);
  });

  test('filter the work items', async ({ page }) => {
    const rows = page.locator('[data-item-id]');
    await expect(rows.first()).toBeVisible();
    await page.getByRole('button', { name: 'Filter', exact: true }).tap();
    await page.getByRole('option', { name: 'Priority' }).tap();
    await page.getByRole('option', { name: 'Urgent' }).tap();
    // No seeded item is urgent, so the filter leaves the list empty; the chip removes it again.
    await expect(rows).toHaveCount(0);
    await page.getByRole('group', { name: 'Work item filters' }).getByRole('button', { name: /Remove/ }).first().tap();
    // Other projects add items to the shared server meanwhile, so check the seeded ones came back.
    for (const title of ['Synthetic hold target', 'longer name to check wrapping']) await expect(rows.filter({ hasText: title })).toHaveCount(1);
  });

  test('open settings from More and switch category', async ({ page }) => {
    await (await openMore(page)).getByRole('link', { name: 'Settings' }).tap();
    await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    const category = page.getByRole('combobox', { name: 'Settings category' });
    await category.tap();
    await category.selectOption({ label: 'Calendar' });
    await expect(category).toHaveValue(/calendar/i);
    await expect(page.getByRole('tablist', { name: /Calendar/ })).toBeVisible();
  });

  test('open a page that is not in the tab bar from More', async ({ page }) => {
    await (await openMore(page)).getByRole('link', { name: 'Agents' }).tap();
    await expect(page).toHaveURL(/#agents/);
    await expect(page.getByRole('heading', { name: /Agents/, level: 1 })).toBeVisible();
  });

  test('move between pages with the tab bar', async ({ page }) => {
    const tabs = page.getByRole('navigation', { name: 'Main' });
    for (const [name, hash] of [['Dashboard', 'dashboard'], ['Calendar', 'calendar'], ['Screen time', 'screentime'], ['Work items', 'items']]) {
      await tabs.getByRole('link', { name }).tap();
      await expect(page).toHaveURL(new RegExp(`#${hash}`));
    }
  });
});
