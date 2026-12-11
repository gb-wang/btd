import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { WorkItemFeed } from '../shared/lib/workItems';

test('open, edit and revisit a task', async ({ page, request }) => { await checkTask(page, request); });

test('laptop list and details', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'desktop-1440', 'Use the desktop browser at 1024px');
  await page.setViewportSize({ width: 1024, height: 800 });
  await checkTask(page, request);
});

async function checkTask(page: Page, request: APIRequestContext) {
  const headers = { authorization: 'Bearer sk-demo-phase2' };
  const post = async (path: string, data: unknown) => {
    const r = await request.post('/api/v1/' + path, { headers, data });
    expect(r.ok(), path).toBe(true);
    return r.json();
  };
  const width = page.viewportSize()!.width;
  const desktop = width > 720;
  const tag = width > 1180 ? 'DTEST' : desktop ? 'MTEST' : 'PTEST';
  await post('btd/projects/promote', { tag, name: tag });
  const feed: WorkItemFeed = await (await request.get('/api/v1/work-items', { headers })).json();
  const destination = feed.projects.find(p => p.identifier === tag)!;
  const { label } = await post('work-items/labels/create', { project_id: destination.id, name: 'Review' });
  const { item } = await post('work-items/create', { project_id: feed.projects.find(p => p.identifier === 'SYN')!.id, name: 'Review sample ' + tag });
  const sampleDates = [-2, 0, 2].map(days => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  });
  for (const [index, name] of ['Review sketch', 'Prepare outline', 'Share draft'].entries())
    await post('work-items/create', { project_id: destination.id, name, target_date: sampleDates[index], priority: 'high' });
  await page.goto('/#tasks');
  await page.locator('[name=username]').fill('synthetic-owner');
  await page.locator('[name=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const link = page.locator(`.pg-list a[href='#tasks/${item.id}']`);
  await expect(link).toBeVisible();
  await expect(page.locator('[data-page=tasks][data-enter]')).toHaveCount(0);
  async function audit() {
    if (!process.env.AXE_PATH) return;
    const violations = await page.evaluate(async src => {
      (0, eval)(src);
      const result = await (window as any).axe.run(document);
      return result.violations.filter((v: any) => ['critical', 'serious'].includes(v.impact)).map((v: any) => [v.id, v.nodes.map((n: any) => n.target)]);
    }, readFileSync(process.env.AXE_PATH, 'utf8'));
    expect(violations).toEqual([]);
  }
  const rail = page.getByRole('complementary', { name: 'Task views' });
  if (width > 1180) {
    await expect(rail).toBeVisible();
    await rail.getByRole('button', { name: new RegExp(tag) }).click();
    await expect(page.locator('h1')).toHaveText('3 open · 1 late, 1 due today');
    await rail.getByRole('button', { name: /^All/ }).click();
  } else await expect(rail).toBeHidden();
  expect((await link.locator('..').boundingBox())!.height).toBeLessThanOrEqual(40);
  const add = page.getByRole('textbox', { name: 'Add a task' });
  await add.fill('Review due: tomorrow !! #syn');
  await expect(page.getByText(/btd reads:/i)).toContainText(/due tomorrow.*importance 2.*project syn/i);
  await add.fill('');
  await audit();
  if (desktop) {
    for (const group of ['Today', 'Late', 'Next 3 days']) await expect(page.getByRole('complementary', { name: 'Task summary' }).getByRole('heading', { name: new RegExp(group) })).toBeVisible();
  }
  if (process.env.SHOTS) await page.screenshot({ scale: 'css', path: process.env.SHOTS + '/' + width + '-tasks.png' });
  await link.focus();
  await link.press('Enter');
  await expect(page).toHaveURL(new RegExp('/#tasks/' + item.id + '$'));
  const pane = page.getByRole('region', { name: 'Task details' });
  await expect(pane.getByLabel('Name', { exact: true })).toHaveValue(item.name);
  if (desktop) {
    const list = (await link.boundingBox())!;
    expect((await pane.boundingBox())!.x).toBeGreaterThan(list.x + list.width);
  } else {
    expect((await pane.boundingBox())!.y).toBeGreaterThan(60);
    await page.mouse.click(12, 75);
    await expect(pane).toBeHidden();
    await link.click();
  }
  const save = async (edit: () => Promise<unknown>) => {
    const saved = page.waitForResponse(r => r.url().endsWith('/work-items/update') && r.ok());
    await edit();
    await saved;
  };
  for (const [field, value] of [['Name', 'Sample revised'], ['Description', 'Check with the design team']]) {
    const input = pane.getByLabel(field!, { exact: true });
    await input.fill(value!);
    await save(() => input.press('Tab'));
  }
  const state = feed.states.find(s => s.project_id === destination.id && s.group === 'started')!;
  for (const [field, value] of [['Project', destination.id], ['State', state.id], ['Priority', 'high']] as const)
    await save(() => pane.getByLabel(field, { exact: true }).selectOption(value));
  await save(() => pane.getByLabel('Start date').fill('2027-03-01'));
  await save(() => pane.getByLabel('Parent', { exact: true }).selectOption({ label: 'Prepare outline' }));
  await save(() => pane.getByLabel('Due date').fill('2027-03-08'));
  await save(() => pane.getByLabel(label.name, { exact: true }).check());
  for (const [name, group] of [['Review notes', 'completed'], ['Check wording', 'started']]) {
    await post('work-items/create', { project_id: destination.id, parent_id: item.id, name,
      state_id: feed.states.find(s => s.project_id === destination.id && s.group === group)!.id });
  }
  await page.reload();
  for (const [field, value] of [['Name', 'Sample revised'], ['Description', 'Check with the design team'], ['Project', destination.id], ['State', state.id], ['Priority', 'high'], ['Due date', '2027-03-08']] as const)
    await expect(pane.getByLabel(field, { exact: true })).toHaveValue(value);
  await expect(pane.getByLabel(label.name)).toBeChecked();
  await expect(pane.getByLabel('Start date')).toHaveValue('2027-03-01');
  await expect(pane.getByLabel('Parent', { exact: true }).locator('option:checked')).toHaveText('Prepare outline');
  await expect(pane.getByText('1 of 2', { exact: false })).toBeVisible();
  await expect(pane.getByRole('link', { name: 'Review notes' })).toBeVisible();
  await expect(pane.getByRole('list', { name: 'Task history' }).getByText(/created/i)).toBeVisible();
  await audit();
  if (process.env.SHOTS) await page.screenshot({ scale: 'css', path: process.env.SHOTS + '/' + width + '-detail.png' });
  await page.keyboard.press('Escape');
  const revised = link;
  await revised.click();
  await pane.getByRole('link', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/#tasks$/);
  await link.click();
  await expect(pane.getByRole('button', { name: 'Archive' })).toBeDisabled();
  await pane.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page).toHaveURL(/\/#tasks$/);
  await expect(link).toHaveCount(0);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await link.click();
  await save(() => pane.getByLabel('State', { exact: true }).selectOption({ label: 'Done' }));
  await pane.getByRole('button', { name: 'Archive' }).click();
  await page.getByRole('button', { name: /^Undo/ }).click();
  await page.goto('/#tasks/' + item.id);
  await expect(pane.getByLabel('Name', { exact: true })).toHaveValue('Sample revised');
}
