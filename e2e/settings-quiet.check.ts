import { expect, test, type Page } from '@playwright/test';

async function open(page:Page) {
  await page.goto('/#settings/projects/projects');
  await page.locator('[name=username]').fill('synthetic-owner');
  await page.locator('[name=password]').fill('synthetic-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  await expect(page.locator('.set')).toBeVisible();
}

test('settings sections use quiet surfaces and readable phone rows', async ({page},info) => {
  await open(page);
  const phone = info.project.name === 'phone-390';
  await page.goto('/#settings');
  const groups = await page.locator('.set-index a, .set-cats a').evaluateAll(links=>links.map(a=>a.getAttribute('href')!));
  for (const group of groups) {
    await page.goto('/'+group);
    const tabs = await page.locator('.set-tabs a').evaluateAll(links=>links.map(a=>a.getAttribute('href')!));
    for (const route of tabs.length ? tabs : [group]) {
      await page.goto('/'+route);
      const section = page.locator('.set-section');
      await expect(section).toHaveAttribute('data-section',route.slice(10)+(route === '#settings/about' ? '/' : ''));
      await page.waitForTimeout(250);
      if (process.env.SHOT_DIR && (phone || route === '#settings/projects/projects')) {
        await page.screenshot({path:process.env.SHOT_DIR+'/'+info.project.name+'-'+route.slice(10).replaceAll('/','-')+'.png'});
      }
      const borders = await section.evaluate(el=>[...el.querySelectorAll('*')].filter(n=>{
        if (!n.getClientRects().length || n.closest('pre,code,svg')) return false;
        const s=getComputedStyle(n);
        return ['Top','Bottom','Left','Right'].some(side=>parseFloat(s.getPropertyValue('border-'+side.toLowerCase()+'-width'))>0 &&
          !['transparent','rgba(0, 0, 0, 0)'].includes(s.getPropertyValue('border-'+side.toLowerCase()+'-color')));
      }).map(n=>n.tagName+'.'+n.className));
      expect.soft([...new Set(borders)],route).toEqual([]);
      if (phone) {
        for (const row of await section.locator('.btd-settings-row:not(.is-wide):has(.btd-toggle, #btd-due-when)').all()) {
          const label=await row.locator('label').first().boundingBox(), control=await row.locator('.btd-toggle, #btd-due-when').first().boundingBox();
          if (label && control) expect.soft(Math.abs(label.y+label.height/2-control.y-control.height/2),route).toBeLessThan(3);
        }
        await page.setViewportSize({width:320,height:844});
        expect.soft(await section.evaluate(el=>el.scrollWidth-el.clientWidth),route).toBeLessThanOrEqual(1);
        await page.setViewportSize({width:390,height:844});
      }
    }
  }
});

test('project actions edit in place and restore focus', async ({page}, info) => {
  page.setDefaultTimeout(6000);
  await open(page);
  const tag = info.project.name.startsWith('phone') ? 'phoneprobe' : 'deskprobe';
  await page.getByRole('button',{name:'Add a project'}).click();
  const input = page.getByRole('textbox',{name:'New project'});
  await input.fill(tag); await input.press('Enter');
  const row = page.locator('.btd-project-setting').filter({hasText:tag});
  const more = row.getByRole('button',{name:/More actions/});
  await more.press('Enter');
  await page.getByRole('menuitem',{name:'Rename',exact:true}).click();
  const name=page.getByLabel('Project name',{exact:true});
  await name.fill('Discard'); await name.press('Escape');
  await expect(row).toBeFocused();
  await more.click(); await page.getByRole('menuitem',{name:'Rename',exact:true}).click();
  await name.fill('Synthetic '+tag); await name.press('Enter');
  await expect(row.getByRole('heading')).toHaveText('Synthetic '+tag);
  const title=await row.getByRole('heading').boundingBox();
  const label=await page.getByText('Add a project',{exact:true}).boundingBox();
  expect(Math.abs(title!.x-label!.x)).toBeLessThanOrEqual(1);
  await more.click(); await page.getByRole('menuitem',{name:'Change color'}).click();
  await page.getByRole('radio').nth(2).press('Enter');
  await more.click(); await page.getByRole('menuitem',{name:'Edit identifier'}).click();
  const identifier=page.getByLabel('Project identifier',{exact:true});
  await identifier.fill(tag+'2'); await identifier.press('Enter');
  await expect(row).toBeFocused();
  await more.click(); await page.getByRole('menuitem',{name:'Archive',exact:true}).click();
  await expect(page.locator('summary').filter({hasText:'Archived'})).toBeVisible();
  await page.locator('summary').filter({hasText:'Archived'}).click();
  await more.click(); await page.getByRole('menuitem',{name:'Unarchive'}).click();
  await more.click(); await page.getByRole('menuitem',{name:'Remove'}).click();
  await page.getByRole('button',{name:'Remove Project',exact:true}).click();
  await expect(row).toHaveCount(0);
});
