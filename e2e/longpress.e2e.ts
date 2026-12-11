import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page) {
  await page.goto('/#tasks/views/board');
  await page.locator('input[name="username"]').fill('synthetic-owner');
  await page.locator('input[name="password"]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Work items' })).toBeVisible();
}

// A real touch through Chromium's input pipeline: pointerdown with pointerType touch, a hold, then lift.
// Returns the lift so a test can look at the page while the finger is still down.
async function press(page: Page, x: number, y: number, ms: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(ms);
  return () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test.describe('touch long press on a work item', () => {
  test.beforeEach(async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile-390', 'long press runs at 390 wide only');
    await signIn(page);
  });

  test('holding about 600ms opens the context menu, and it stays open after the lift', async ({ page }) => {
    // The title, not the row's centre: on phones the row stacks its property buttons under the title.
    const title = page.locator('[data-item-id]').getByText('Synthetic hold target');
    await expect(title).toBeVisible();
    const box = (await title.boundingBox())!;
    const lift = await press(page, box.x + box.width / 2, box.y + box.height / 2, 600);
    await expect(page.getByLabel('Context menu')).toBeVisible();
    await lift();
    // The lift's mousedown used to land outside the menu and close it (cards/7.md).
    await page.waitForTimeout(500);
    await expect(page.getByLabel('Context menu')).toBeVisible();
  });

  test('after the lift a tap on a menu item runs it', async ({ page }) => {
    const row = page.locator('[data-item-id]', { hasText: 'Synthetic hold target' });
    const setPriority = async (name: string) => {
      // Measured each time, and pressed only once the title takes touches again: a changed
      // priority glides the row in a view transition, which holds the list's hits meanwhile.
      const box = (await row.getByText('Synthetic hold target').boundingBox())!;
      await expect.poll(() => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.textContent, [box.x + box.width / 2, box.y + box.height / 2])).toBe('Synthetic hold target');
      await (await press(page, box.x + box.width / 2, box.y + box.height / 2, 600))();
      await expect(page.getByLabel('Context menu')).toBeVisible();
      await page.getByLabel('Context menu').getByRole('menuitem', { name: /^Priority/ }).tap();
      await page.getByRole('menuitemradio', { name }).or(page.getByRole('menuitem', { name, exact: true })).last().tap();
      await expect(page.getByLabel('Context menu')).toHaveCount(0);
      // Phones hide an unset prop (card 10), so None is only attached; Urgent must show.
      const prop = row.getByRole('button', { name: `Priority: ${name}`, includeHidden: true });
      await (name === 'None' ? expect(prop).toBeAttached() : expect(prop).toBeVisible());
    };
    await setPriority('Urgent');
    // Put it back so the seeded item stays as other suites expect it.
    await setPriority('None');
  });

  test('lifting after 200ms opens no menu', async ({ page }) => {
    // The title, not the row's centre: on phones the row stacks its property buttons under the title.
    const title = page.locator('[data-item-id]').getByText('Synthetic hold target');
    await expect(title).toBeVisible();
    const box = (await title.boundingBox())!;
    await (await press(page, box.x + box.width / 2, box.y + box.height / 2, 200))();
    await page.waitForTimeout(600);
    await expect(page.getByLabel('Context menu')).toHaveCount(0);
  });
});
