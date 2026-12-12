import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('Views carries choices across reloads and applies them to Calendar and Screen', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 12, longitude: 34 });
  const calendar = { id:'synthetic-calendar', name:'Synthetic calendar', color:'#abcdef', enabled:true, writable:true };
  await page.route('**/api/v1/google/status', async route => {
    const response = await route.fetch();
    await route.fulfill({response, json:{...await response.json(), canTasks:true, calendars:[calendar]}});
  });
  await page.route('**/api/v1/calendar/tasks', route => route.fulfill({json:{available:true, lists:[],
    tasks:[{id:'fixture', listId:'demo', title:'Synthetic Google task', done:false}]}}));
  await page.goto('/#settings');
  await page.locator('input[name=username]').fill('synthetic-owner');
  await page.locator('input[name=password]').fill('synthetic-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('input[name=password]')).toHaveCount(0);
  await page.evaluate(() => {
    localStorage.removeItem('btd.views.migrated.v1');
    localStorage.removeItem('btd.home.cal.mode');
    localStorage.setItem('btd.calendar.mode','week');
  });
  await page.reload(); // Simulate the first load after upgrading a browser with saved choices.
  const open = async (tab: string) => {
    await page.goto('/#settings/views/' + tab);
    await expect(page.locator('[data-section="' + ({calendar:'calendar/view',tasks:'projects/tasks',timer:'projects/tasks',screen:'projects/recorder'} as Record<string,string>)[tab] + '"]')).toBeVisible();
  };
  const select = (label: string) => page.getByRole('combobox', { name: label, exact: true });
  if (process.env.AXE_PATH) await page.route('**/__views-test/axe.js', route =>
    route.fulfill({contentType:'text/javascript', body:readFileSync(process.env.AXE_PATH!)}));
  const scan = async () => {
    if (!process.env.AXE_PATH) return;
    await expect(page.locator('.set-section[data-enter]')).toHaveCount(0);
    await page.addScriptTag({url:'/__views-test/axe.js'});
    const issues = await page.evaluate(async () => (await (window as any).axe.run(document)).violations
      .filter((v: any) => ['critical','serious'].includes(v.impact)).map((v: any) => v.id));
    expect(issues).toEqual([]);
  };
  await open('calendar');
  await expect(select('Opens in')).toHaveValue('week');
  await select('Opens in').selectOption('fiveDay');
  await page.getByRole('switch',{name:'Synthetic calendar'}).click();
  await page.getByLabel('Set name').fill('Synthetic calendars');
  await page.getByRole('button',{name:'Save set'}).click();
  await page.getByRole('switch',{name:'Synthetic calendar'}).click();
  await page.getByRole('button',{name:'Apply Synthetic calendars'}).click();
  await expect(page.getByRole('switch',{name:'Synthetic calendar'})).toHaveAttribute('aria-checked','false');
  await page.getByLabel('Time zone to add').fill('Asia/Tokyo');
  await page.getByRole('button',{name:'Add time zone'}).click();
  await page.getByRole('button',{name:'Use this location'}).click();
  await expect(page.getByText(/Near 12.00, 34.00/)).toBeVisible();
  await select('Show Google Tasks').selectOption('closed');
  const projectId = (await select('Project for Calendar tasks').selectOption({index:1}))[0]!;
  await page.reload();
  await expect(page.getByRole('button',{name:'Apply Synthetic calendars'})).toBeVisible();
  await expect(select('Show Google Tasks')).toHaveValue('closed');
  await scan();
  await page.goto('/#calendar');
  await expect(page.locator('[data-mode=fiveDay]')).toHaveAttribute('aria-pressed','true');
  await expect(page.getByText(/Asia\/Tokyo/)).toBeVisible();
  await expect(page.getByText(/Sunrise/)).toBeVisible();
  await expect(page.getByText('Synthetic Google task')).toHaveCount(0);
  const capture = page.getByRole('textbox',{name:/Add task for/});
  await capture.fill('Synthetic calendar capture');
  const posted = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/work-items/create'));
  await capture.press('Enter');
  expect((await posted).postDataJSON().project_id).toBe(projectId);
  await open('calendar');
  await select('Show Google Tasks').selectOption('open');
  await page.goto('/#calendar');
  await expect(page.getByText('Synthetic Google task')).toBeVisible();
  await open('tasks');
  await select('Quick add goes to').selectOption({index:1});
  await select('Filter by project').selectOption(projectId);
  await page.getByRole('switch',{name:'Show completed tasks'}).click();
  await select('Group tasks by').selectOption('priority');
  await page.getByRole('switch',{name:'Show subtasks'}).click();
  await page.reload();
  await expect(select('Quick add goes to')).toHaveValue(projectId);
  await expect(select('Filter by project')).toHaveValue(projectId);
  await expect(page.getByRole('switch',{name:'Show completed tasks'})).toHaveAttribute('aria-checked','false');
  await expect(select('Group tasks by')).toHaveValue('priority');
  await expect(page.getByRole('switch',{name:'Show subtasks'})).toHaveAttribute('aria-checked','true');
  await scan();
  await open('screen');
  await select('Period').selectOption('week');
  await select('Color by').selectOption('project');
  await select('Activities').selectOption('chronological');
  await page.reload();
  await expect(select('Activities')).toHaveValue('chronological');
  await scan();
  await page.goto('/#screen');
  await expect(page.getByRole('heading',{name:'This week'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Projects'})).toBeVisible();
  await open('timer');
  const id = await select('Timer project').locator('option').nth(1).getAttribute('value');
  await select('Timer project').selectOption(id!);
  await page.reload();
  await expect(select('Timer project')).toHaveValue(id!);
  await scan();
});
