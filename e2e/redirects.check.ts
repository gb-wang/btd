import { expect, test } from '@playwright/test';
import type { WorkItemFeed } from '../shared/lib/workItems';

test('legacy addresses reach their destination with the original item selected', async ({ page, request }) => {
  const headers = { authorization: 'Bearer sk-demo-phase2' };
  const feed: WorkItemFeed = await (await request.get('/api/v1/work-items', { headers })).json();
  const item = feed.items[0]!;
  for (const path of ['/raw', '/raw/', '/raw/old-path']) {
    const response = await request.get(path + '?section=booking', { maxRedirects: 0 });
    expect(response.status()).toBeGreaterThanOrEqual(300);
    expect(response.status()).toBeLessThan(400);
    expect(response.headers().location).toBe('/?section=booking');
  }
  await page.goto('/raw#items/' + item.id);
  await page.locator('[name=username]').fill('synthetic-owner');
  await page.locator('[name=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(item.name);
  await expect(page).toHaveURL(new RegExp('/#tasks/' + item.id + '$'));
  for (const [old, slot] of [['dashboard','home'], ['items','tasks'], ['screentime','screen'], ['settings','settings']]) {
    await page.goto('/#' + old);
    await expect(page.locator('.btd-home')).toHaveAttribute('data-view', slot!);
  }
  await page.goto('/#project/' + item.project_id);
  await expect(page.locator('.pg-list [data-project]')).toHaveCount(1);
  await expect(page.locator('.pg-list')).toContainText(item.name);
  await page.goto('/#calendar/' + item.id);
  await expect(page.locator('.btd-home')).toHaveAttribute('data-view', 'calendar');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(item.name);
  await page.goto('/#calendar/00000000-0000-4000-8000-000000000000');
  await expect(page).toHaveURL(/#calendar$/);
  await expect(page.getByText('Task unavailable.')).toBeVisible();
  await request.post('/api/v1/mail/sync', { headers, data: {} });
  const inbox = async () => (await (await request.get('/api/v1/mail/inbox', { headers })).json()).people;
  await expect.poll(async () => (await inbox()).length).toBeGreaterThan(0);
  const thread = (await inbox())[0];
  await page.goto('/raw#mail/' + thread.id);
  await expect(page.getByRole('region', { name: 'Mail thread' })).toContainText(thread.subject);
  const subject = 'Synthetic saved draft';
  const saved = await request.post('/api/v1/mail/drafts', { headers, data: { to: [], cc: [], bcc: [], subject, body: 'Synthetic text' } });
  expect(saved.ok()).toBe(true);
  const draft = await saved.json();
  await page.goto('/#mail/draft/' + draft.id);
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Message' })).toContainText('Synthetic text');
  await page.goto('/#menubar');
  await expect(page.getByRole('navigation', { name: 'btd', exact: true })).toBeVisible();
});

test('Screen has the day report and project timer; Tasks uses the saved quick add project', async ({ page, request }) => {
  const headers = { authorization: 'Bearer sk-demo-phase2' };
  const name = 'Synthetic preference ' + test.info().project.name;
  const tag = test.info().project.name.startsWith('phone') ? 'PHON' : 'DESK';
  expect((await request.post('/api/v1/btd/projects/promote', { headers, data: { tag, name } })).ok()).toBe(true);
  const feed: WorkItemFeed = await (await request.get('/api/v1/work-items', { headers })).json();
  const project = feed.projects.find(p => p.identifier === tag)!;
  await page.addInitScript(id => localStorage.setItem('btd.add.project', id), project.id);
  await page.goto('/#tasks');
  await page.locator('[name=username]').fill('synthetic-owner');
  await page.locator('[name=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Add a task').fill(name);
  await page.getByLabel('Add a task').press('Enter');
  await expect(page.locator(`[data-project="${tag}"] [data-row]`)).toContainText(name);
  await page.goto('/#screen');
  await page.getByRole('button', { name: 'Day report' }).click();
  await expect(page.getByRole('dialog', { name: 'Day report' })).toBeVisible();
  await page.getByRole('button', { name: 'Close report' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.press('p');
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start timer' })).toBeVisible();
});

test('workspace tools remain reachable through Jump', async ({ page }) => {
  await page.goto('/');
  await page.locator('[name=username]').fill('synthetic-owner');
  await page.locator('[name=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  for (const [label, heading] of [
    ['Focus and agenda', 'Dashboard'], ['Task board and saved filters', 'Work items'],
    ['Time blocks and availability', 'Calendar'], ['Screen activity history', 'Screen time'],
  ] as const) {
    await page.getByRole('button', { name: /Jump/ }).click();
    await page.getByRole('option', { name: 'Go to ' + label }).click();
    await expect(page.getByRole('region', { name: label, exact: true }).getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
  }
});

test('find a setting and sign out from the new shell', async ({ page }) => {
  await page.goto('/#settings');
  await page.locator('[name=username]').fill('synthetic-owner');
  await page.locator('[name=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const search = page.getByRole('searchbox', { name: 'Find a setting' });
  await search.fill('session');
  await page.getByRole('navigation', { name: 'Settings categories' }).getByRole('link', { name: 'General' }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.locator('[name=username]')).toBeVisible();
});
