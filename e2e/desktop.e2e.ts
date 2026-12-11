import { expect, test } from '@playwright/test';

// The desktop flow at 1280px (GOAL.md check 5): the phone work must not break the wide layout.
test('desktop: create, edit, change state, board, settings, delete', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-1280', 'desktop flow runs at 1280px only');
  const name = `Desktop synthetic ${Date.now()}`;
  const renamed = `${name} edited`;

  await page.goto('/#tasks/views/board');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Work items' })).toBeVisible();

  // Create a synthetic item.
  await page.getByRole('button', { name: 'Add work item' }).first().click();
  const create = page.getByRole('dialog', { name: 'Create work item' });
  await create.getByRole('textbox', { name: 'Title' }).fill(name);
  await create.getByRole('button', { name: 'Create work item', exact: true }).click();
  await expect(create).toBeHidden();
  const row = page.locator('.btd-item-list-row').filter({ hasText: name });
  await expect(row).toHaveCount(1);

  // Open its details and edit the title.
  await row.getByText(name).click();
  const details = page.locator('aside.btd-inspector');
  await expect(details).toBeVisible();
  const title = details.getByRole('textbox', { name: 'Title' });
  await title.fill(renamed);
  await title.press('Tab');
  const renamedRow = page.locator('.btd-item-list-row').filter({ hasText: renamed });
  await expect(renamedRow).toHaveCount(1);
  await page.keyboard.press('Escape');

  // Right click, then State, then In Progress.
  await renamedRow.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Context menu' });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: /^State/ }).hover();
  await page.getByRole('menuitemradio', { name: 'In Progress', exact: true }).click();
  await expect(renamedRow.getByRole('button', { name: /^State:/ })).toHaveAccessibleName(/In Progress/);

  // Board: the columns sit side by side at 1280px.
  await page.getByRole('radio', { name: 'Board', exact: true }).click();
  const columns = page.locator('.btd-motion-scope > section[aria-label]');
  await expect(columns.nth(1)).toBeVisible();
  const [a, b] = [(await columns.nth(0).boundingBox())!, (await columns.nth(1).boundingBox())!];
  expect(Math.round(b.y)).toBe(Math.round(a.y));
  expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
  expect(Math.round(a.width)).toBe(340);
  await page.getByRole('radio', { name: 'List', exact: true }).click();

  // Settings opens.
  await page.getByRole('link', { name: 'Settings' }).first().click();
  await expect(page.getByRole('heading', { name: 'Settings' }).first()).toBeVisible();

  // Delete the item, then it is gone.
  await page.goto('/#tasks/views/board');
  await renamedRow.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete Work Item' }).click();
  await expect(page.locator('.btd-item-list-row').filter({ hasText: renamed })).toHaveCount(0);
});
