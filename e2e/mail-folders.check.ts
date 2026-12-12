import {expect,test} from '@playwright/test';
import {readFileSync} from 'node:fs';

test('Important, folder counts, mute rules and import',async ({page,request}) => {
  page.setDefaultTimeout(8000);
  const headers = {authorization:'Bearer sk-demo-phase2'};
  const get = async (path:string) => (await request.get('/api/v1/mail/'+path,{headers})).json();
  const rules = await get('rules');
  const wide = page.viewportSize()!.width > 720;
  try {
    await request.post('/api/v1/mail/sync',{headers});
    await request.post('/api/v1/mail/backfill',{headers});
    await expect.poll(async () => {
      const status = await get('status');
      return !!status.syncedAt && !status.syncing && status.backfill.done;
    },{timeout:30000}).toBe(true);
    await page.goto('/#mail');
    await page.locator('[name=username]').fill('synthetic-owner');
    await page.locator('[name=password]').fill('synthetic-password');
    await page.getByRole('button',{name:'Sign in'}).click();
    await expect(page.getByRole('button',{name:'Folder: Important'})).toBeVisible();
    const folders = await get('folders');
    for (const f of folders) {
      if (!wide) await page.getByRole('button',{name:/^Folder:/}).click();
      const choice = page.getByRole(wide?'link':'menuitem',{name:f.name+' '+f.unread,exact:true});
      await choice.click();
      const rows = await get('folder?name='+f.slug);
      await expect(page.locator('[data-page=mail] [data-row]')).toHaveCount(rows.length);
      for (const row of rows) await expect(page.locator('[data-row="'+row.id+'"]')).toHaveCount(1);
    }
    const item = (await get('folder?name=people'))[0];
    expect(item).toBeTruthy();
    await page.goto('/#settings/mail/folders');
    // A preceding compose test may leave an outgoing draft at the top of Other.
    const other = (await get('folder?name=other')).find((r: {labelIds:string[]; count:number}) =>
      r.count === 1 && r.labelIds.includes('INBOX') && !r.labelIds.includes('SENT') && !r.labelIds.includes('DRAFT'));
    expect(other).toBeTruthy();
    await page.getByRole('button',{name:/^Dev(?: |$)/}).click();
    await page.getByRole('group',{name:'Dev',exact:true}).getByLabel('Senders',{exact:true}).fill(other.from.email);
    await page.getByLabel('Muted senders').fill(item.from.email);
    await page.getByRole('button',{name:'Save folders'}).click();
    await expect.poll(async () => (await get('folder?name=all')).find((r:any)=>r.id===item.id)?.hidden).toBe(true);
    expect((await get('folder?name=dev')).some((r:any)=>r.id===other.id)).toBe(true);
    for (const f of folders.filter((f:any)=>f.slug!=='all'))
      expect((await get('folder?name='+f.slug)).some((r:any)=>r.id===item.id)).toBe(false);
    await page.getByLabel('Import rules').setInputFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({folders:[{name:'Sample'}],mute:['TODO sample'],codeWords:[]}))});
    await expect(page.getByRole('status').filter({hasText:'TODO sample'})).toBeVisible();
    const scan = async () => {
      if (!process.env.AXE_PATH) return;
      await page.waitForTimeout(1200);
      const issues=await page.evaluate(async code=>{
        (0,eval)(code);
        const result=await (window as any).axe.run(document.querySelector('main'));
        return result.violations.filter((v:any)=>['serious','critical'].includes(v.impact)).map((v:any)=>[v.id,v.nodes.map((n:any)=>n.target)]);
      },readFileSync(process.env.AXE_PATH,'utf8'));
      expect(issues).toEqual([]);
    };
    await scan();
    await page.goto('/#mail/all');
    await expect(page.locator('[data-row="'+item.id+'"]')).toContainText('Hidden');
    await scan();
    const marks = ['Archived','Spam','Trash'];
    const sample = (await get('folder?name=all'))[0];
    await page.route('**/api/v1/mail/folder?name=all', route => route.fulfill({json:marks.map((mark,i) => ({
      ...sample,id:'synthetic-mark-'+i,hidden:false,archived:mark==='Archived',labelIds:[mark.toUpperCase()],
    }))}));
    await page.reload();
    for (const [i,mark] of marks.entries())
      await expect(page.locator('[data-row="synthetic-mark-'+i+'"] small')).toHaveText(mark);
  } finally { await request.put('/api/v1/mail/rules',{headers,data:rules}); }
});
