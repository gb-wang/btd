import { expect, test } from '@playwright/test';

test('phone Home keeps the menu and greeting aligned', async ({page,request}, info) => {
  test.skip(info.project.name !== 'phone-390', 'Checks four phone widths');
  const headers = {authorization:'Bearer sk-demo-phase2'};
  await request.post('/api/v1/mail/sync', {headers,data:{}});
  await request.put('/api/v1/importance', {headers,data:{kind:'mail',id:'t-m2',important:true,reason:'Synthetic layout'}});
  await page.goto('/#home');
  await page.locator('[name=username]').fill('synthetic-owner');
  await page.locator('[name=password]').fill('synthetic-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  const menu = page.locator('.home-top :is(a,button)');
  const measure = () => menu.evaluateAll(links => links.map(el => {
    const r = document.createRange(); r.selectNodeContents(el.firstChild!);
    const word = r.getBoundingClientRect(), hit = el.getBoundingClientRect();
    return {x:word.left,end:word.right,y:word.top,left:hit.left,right:hit.right,h:hit.height};
  }));
  await expect(page.locator('#bt')).toBeVisible();
  const note = await request.post('/api/v1/notes/create', {headers,data:{text:'Synthetic spacing note'}});
  expect(note.ok()).toBe(true);
  const withNote = (await (await request.get('/api/v1/home',{headers})).json()).tonightNotes;
  expect(withNote).toBeGreaterThan(0);
  for (const count of [0,withNote]) {
    if (!count) await page.route('**/api/v1/home', async route => {
      const response = await route.fetch();
      await route.fulfill({response,json:{...await response.json(),tonightNotes:count}});
    });
    for (const width of [320,360,390,440]) {
      await page.setViewportSize({width,height:844});
      await page.reload();
      await expect(page.locator('.hello .chip').first()).toBeVisible();
      await expect(page.locator('[data-notes-n]')).toHaveText(String(count));
      await page.evaluate(() => document.fonts.ready);
      const field = page.locator('#bt');
      const offset = await field.evaluate(el => {
        const style=getComputedStyle(el), box=el.getBoundingClientRect(), bar=el.closest('.bar .in')!.getBoundingClientRect();
        return box.top+parseFloat(style.paddingTop)+parseFloat(style.lineHeight)/2-bar.top-bar.height/2;
      });
      expect.soft(Math.abs(offset), 'placeholder center at '+width+' with '+count+' notes').toBeLessThanOrEqual(2);
      expect.soft(await field.evaluate(el => el.scrollHeight <= parseFloat(getComputedStyle(el).lineHeight)+
        parseFloat(getComputedStyle(el).paddingTop)+parseFloat(getComputedStyle(el).paddingBottom)+1)).toBe(true);
      if (process.env.SHOT_DIR && width>=390) await page.screenshot({path:process.env.SHOT_DIR+'/home-'+width+'-notes-'+Number(count>0)+'.png'});
    }
    await page.unroute('**/api/v1/home');
  }
  await request.post('/api/v1/notes/archive',{headers,data:{id:(await note.json()).note.id}});
  for (const width of [320,360,390,440]) {
    await page.setViewportSize({width,height:844});
    await page.goto('/#home');
    await expect(page.locator('.hello .chip').first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(600);
    if (process.env.SHOT_DIR && width >= 390) await page.screenshot({path:process.env.SHOT_DIR+'/home-'+width+'.png'});
    const home = await measure();
    expect.soft(Math.abs(home[0]!.x - (await page.locator('.hello').boundingBox())!.x)).toBeLessThanOrEqual(1);
    if (width >= 390) {
      const gaps = home.slice(1).map((item, i) => item.x - home[i]!.end);
      expect.soft(Math.max(...gaps) - Math.min(...gaps), 'even word gaps').toBeLessThanOrEqual(2);
    }
    for (const [i,r] of home.entries()) {
      expect.soft(r.h).toBeGreaterThanOrEqual(44);
      expect.soft(Math.abs(r.y-home[0]!.y)).toBeLessThanOrEqual(1);
      if (i) {
        expect.soft(r.left).toBeGreaterThanOrEqual(home[i-1]!.right-0.1);
        if (width >= 360) expect.soft(r.x-home[i-1]!.end).toBeGreaterThanOrEqual(10);
      }
    }
    expect.soft(home.at(-1)!.right).toBeLessThanOrEqual(width);
    await expect.soft(page.locator('.quick')).toBeHidden();
    if (await page.locator('[data-notes-n]').textContent() === '0') await expect.soft(page.locator('.bar .meta')).toBeHidden();
    const geometry = await page.locator('.hello').evaluate(el => {
      const mid = (r:DOMRect) => r.top+r.height/2;
      const centers = [...el.querySelectorAll('.chip')].map(chip => {
        const label=chip.querySelector('u')!.getBoundingClientRect();
        return [...chip.querySelectorAll('.av')].map(av=>Math.abs(mid(av.getBoundingClientRect())-mid(label)));
      }).flat();
      const tops = [...new Set([...el.querySelectorAll(':scope > .w')].map(w=>Math.round(w.getBoundingClientRect().top)))].sort((a,b)=>a-b);
      return {centers,steps:tops.slice(1).map((y,i)=>y-tops[i]!), heights:[...el.querySelectorAll('.chip')].map(c=>c.getBoundingClientRect().height)};
    });
    for (const d of geometry.centers) expect.soft(d).toBeLessThanOrEqual(2);
    expect.soft(Math.max(...geometry.steps)-Math.min(...geometry.steps)).toBeLessThanOrEqual(2);
    expect.soft(Math.min(...geometry.heights)).toBeGreaterThanOrEqual(44);
    await page.goto('/#tasks');
    const filters = page.getByRole('navigation',{name:'Task filters'}).getByRole('button');
    await expect(filters.first()).toBeVisible();
    const boxes = await filters.evaluateAll(buttons => buttons.map(button => {
      const hit = button.getBoundingClientRect(), range = document.createRange();
      range.selectNodeContents(button);
      const word = range.getBoundingClientRect();
      return {left:hit.left,right:hit.right,w:hit.width,h:hit.height,x:word.left,end:word.right};
    }));
    const gaps = boxes.slice(1).map((box,i) => box.x-boxes[i]!.end);
    expect.soft(Math.max(...gaps)-Math.min(...gaps)).toBeLessThanOrEqual(2);
    expect.soft(Math.abs(boxes[0]!.x-home[0]!.x)).toBeLessThanOrEqual(2);
    for (const [i,box] of boxes.entries()) {
      expect.soft(Math.min(box.h,box.w)).toBeGreaterThanOrEqual(44);
      if (i) expect.soft(box.left).toBeGreaterThanOrEqual(boxes[i-1]!.right);
    }
    if (process.env.SHOT_DIR && width>=390) await page.screenshot({path:process.env.SHOT_DIR+'/tasks-'+width+'.png'});
    await page.goto('/#settings');
    await expect(page.locator('.set')).toBeVisible();
    expect.soft((await measure()).map(r=>r.x)).toEqual(home.map(r=>r.x));
  }
});
