import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { WorkItemFeed } from '../shared/lib/workItems';

test('open, edit and revisit a task', async ({ page, request }, info) => {
  const headers = { authorization: 'Bearer sk-demo-phase2' };
  const post = async (path: string, data: unknown) => {
    const r = await request.post('/api/v1/' + path, { headers, data });
    expect(r.ok(), path).toBe(true);
    return r.json();
  };
  const desktop = info.project.name.startsWith('desktop');
  const tag = desktop ? 'DTEST' : 'PTEST';
  await post('btd/projects/promote', { tag, name: tag });
  const feed: WorkItemFeed = await (await request.get('/api/v1/work-items', { headers })).json();
  const destination = feed.projects.find(p => p.identifier === tag)!;
  const { label } = await post('work-items/labels/create', { project_id: destination.id, name: 'Review' });
  const { item } = await post('work-items/create', { project_id: feed.projects.find(p => p.identifier === 'SYN')!.id, name: 'Review sample ' + tag });
  const sampleDates = [-1, 0, 4].map(days => {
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
  await audit();
  if (desktop) {
    for (const group of ['Overdue', 'Due today', 'Next 7 days']) await expect(page.getByRole('heading', { name: new RegExp(group) })).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/summary.png' });
  }
  await link.focus();
  await link.press('Enter');
  await expect(page).toHaveURL(new RegExp('/#tasks/' + item.id + '$'));
  const pane = page.getByRole('region', { name: 'Task details' });
  await expect(pane.getByLabel('Name', { exact: true })).toHaveValue(item.name);
  if (desktop) {
    const list = (await link.boundingBox())!;
    expect((await pane.boundingBox())!.x).toBeGreaterThan(list.x + list.width);
  } else await expect(link).toBeHidden();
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
  await save(() => pane.getByLabel('Due date').fill('2027-03-08'));
  await save(() => pane.getByLabel(label.name, { exact: true }).check());
  await page.reload();
  for (const [field, value] of [['Name', 'Sample revised'], ['Description', 'Check with the design team'], ['Project', destination.id], ['State', state.id], ['Priority', 'high'], ['Due date', '2027-03-08']] as const)
    await expect(pane.getByLabel(field, { exact: true })).toHaveValue(value);
  await expect(pane.getByLabel(label.name)).toBeChecked();
  await audit();
  if (desktop && process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/detail.png' });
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
});
