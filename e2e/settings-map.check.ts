import { expect, test } from '@playwright/test';

// Fixed routes from the previous Settings menu, independent of the production router.
const old: Record<string,string> = {
  'mail/mail':'mail/mail', 'mail/reading':'mail/mail', 'mail/folders':'mail/folders',
  'mail/writing':'mail/writing','mail/account':'mail/account','mail/blocked':'mail/account','mail/keyboard':'general/shortcuts',
  'views/calendar':'calendar/view','views/tasks':'projects/tasks','views/timer':'projects/tasks','views/screen':'projects/recorder',
  'projects/projects':'projects/projects','projects/rules':'projects/rules','projects/recorder':'projects/recorder',
  'connections/overview':'connections/overview','connections/tokens':'connections/tokens','connections/agents':'connections/tokens','connections/docs':'connections/docs',
  'calendar/google':'calendar/google','calendar/booking':'calendar/booking','calendar/timezone':'calendar/view',
  'general/account':'general/account','general/notifications':'general/device','general/downloads':'general/device','general/shortcuts':'general/shortcuts',
  'data/overview':'connections/data','data/export':'connections/data','about':'general/account',
};

// Stable group and row names captured on the synthetic e7a3567 server. Counts and empty states vary.
const inventory:Record<string,string[]> = {
  'mail/mail': ['Mail', 'Gatekeeper', 'Waiting on a reply', 'Group by sender', 'After archiving', 'All mail', 'Mailbox history'],
  'mail/reading': ['Reading', 'Designed mail colors', 'Images'],
  'mail/folders': ['Folders', 'Muted senders', 'Code words'],
  'mail/writing': ['Signature', 'Added to new mail and above the quoted text of replies', 'Writing', 'Reply bar', 'Undo send'],
  'mail/account': ['Gmail', 'Account', 'Last sync', 'Threads'],
  'mail/blocked': ['Blocked senders'],
  'mail/keyboard': ['Keyboard', 'Single key shortcuts'],
  'views/calendar': ['Calendar', 'Opens in', 'Show Google Tasks', 'Project for Calendar tasks', 'Calendar sets', 'Save visible calendars', 'Extra time zones', 'Time zone to add', 'Sunrise and sunset'],
  'views/tasks': ['Tasks', 'Quick add goes to', 'Layout', 'Saved filters', 'Filter by project', 'Group tasks by', 'Show completed tasks', 'Show subtasks'],
  'views/timer': ['Timer', 'Timer project'],
  'views/screen': ['Screen time', 'Period', 'Color by', 'Activities'],
  'projects/projects': ['Add a project'],
  'projects/rules': ['Attribution rules', 'Add a rule', 'Match', 'Applies from'],
  'projects/recorder': ['Recording', 'Record screen time', 'Idle after', 'What is recorded', 'Window titles', 'Focused control', 'Obsidian notes', 'Open documents', 'Git repositories', 'Websites', 'Whole page addresses', 'Page paths', 'Never record', 'Connect a Mac', 'Recorder token'],
  'connections/overview': ['Google Calendar', 'Mail', 'Recording app', 'Apps and agents', 'MCP'],
  'connections/tokens': ['Apps and agents', 'Browser sessions'],
  'connections/agents': ['Connect an agent', 'MCP address', 'Setup', 'Tools an agent can use'],
  'connections/docs': ['Filter endpoints'],
  'calendar/google': ['Google OAuth client', 'Redirect URI', 'Client ID', 'Client secret', 'Connection', 'Gmail'],
  'calendar/booking': ['Booking links'],
  'calendar/timezone': ['Days', 'Time zone'],
  'general/account': ['Account', 'Signed in as', 'Server', 'Session', 'Refresh work items', 'Sign out'],
  'general/notifications': ['This device', 'Notifications', 'Work items', 'Notify before a work item is due'],
  'general/downloads': ['Downloads', 'Save downloads to'],
  'general/shortcuts': ['Everywhere', 'Fold or unfold the sidebar', 'Search this page', 'Show keyboard shortcuts', 'Go to Calendar', 'Go to Work items', 'Go to Dashboard', 'Go to Screen time', 'Go to Mail', 'Start, pause or resume the project timer', 'Add a work item from the task input', 'Work items', 'Open Create work item', 'Calendar and screen time', 'Go to today', 'Previous day, week or month', 'Next day, week or month', 'Month view', 'Week view', 'Five-day view (Monday to Friday)', 'Day view', 'New event, typed as a sentence', 'Join the meeting that is on or about to start', 'Share availability: booking links and open times'],
  'data/overview': ['What btd holds'],
  'data/export': ['Export data', 'Export everything'],
  'about': ['Version', 'Web build', 'Server build', 'Updates', 'Health'],
};

test('topic index, legacy addresses and search destinations', async ({page}, info) => {
  await page.goto('/#settings');
  await page.locator('[name=username]').fill('synthetic-owner');
  await page.locator('[name=password]').fill('synthetic-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  await expect(page.locator('[data-slot=settings]')).toBeVisible();
  const phone=info.project.name==='phone-390';
  // Model a shell with overflow below the fold, as when the browser viewport contracts.
  await page.addStyleTag({content:'.btd-home::after { content:""; position:absolute; top:100%; height:44px; width:1px; }'});
  async function checkScroll() {
    await expect(page.locator('[data-found]').first()).toBeInViewport();
    expect.soft(await page.locator('.btd-home').evaluate(el => [el.scrollTop,document.scrollingElement!.scrollTop])).toEqual([0,0]);
  }
  await page.goto('/#settings/mail/blocked');
  await checkScroll();
  if (process.env.SHOT_DIR && phone) await page.screenshot({path:process.env.SHOT_DIR+'/settings-blocked-390.png'});
  await page.goto('/#settings');
  if (phone) {
    const links=page.locator('.set-index a');
    await expect(links).toHaveCount(5);
    for (const link of await links.all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await links.first().click();
    await expect(page.locator('.set-section')).toHaveAttribute('data-section','mail/mail');
    await page.goBack(); await expect(links).toHaveCount(5);
  }
  for (const [name,dest] of Object.entries({account:'general/account',shortcuts:'general/shortcuts',access:'connections/tokens',security:'connections/tokens',docs:'connections/docs',projects:'projects/projects',brief:'calendar/view',reports:'calendar/view',about:'general/account'})) {
    await page.goto('/?settings='+name+'#settings');
    await expect(page.locator('.set-section')).toHaveAttribute('data-section',dest);
  }
  for (const address of ['/#settings/calendar', '/?settings=calendar#settings']) {
    await page.goto(address);
    await expect(page.locator('.set-section')).toHaveAttribute('data-section','calendar/google');
  }
  for (const [before,after] of Object.entries(old)) {
    const [category,section='']=before.split('/');
    await page.goto('/?settings='+category+'&section='+section+'#settings');
    await expect(page.locator('.set-section')).toHaveAttribute('data-section',after);
    await page.goto('/#settings/'+before);
    await expect(page.locator('.set-section')).toHaveAttribute('data-section',after);
  }
  const oldNames = ['Mail','Reading','Folders','Writing','Account','Blocked senders','Keyboard',
    'Calendar','Tasks','Timer','Screen time','Projects','Time attribution','Recording app','Overview','Access tokens','Agents & MCP','API reference',
    'Google Calendar','Booking links','Time zone','Account','Notifications','Downloads','Keyboard shortcuts','Overview','Export','About'];
  await page.goto('/#settings');
  for (const [i,route] of Object.values(old).entries()) {
    await page.getByRole('searchbox',{name:'Find a setting'}).fill(oldNames[i]!);
    await expect(page.locator('.set-found a[href="#settings/'+route+'"]').first()).toBeVisible();
  }
  for (const [query,route] of [['signature','mail/writing'],['time zone','calendar/view'],['undo send','mail/writing'],['blocked','mail/account']]) {
    await page.goto('/#settings');
    await page.getByRole('searchbox',{name:'Find a setting'}).fill(query!);
    await page.locator('.set-found a').first().click();
    await expect(page.locator('.set-section')).toHaveAttribute('data-section',route!);
    await checkScroll();
  }
});

test('settings fit the viewport and the selected values fit their controls', async ({page},info) => {
  test.setTimeout(150_000);
  await page.goto('/#settings');
  await page.locator('[name=username]').fill('synthetic-owner');
  await page.locator('[name=password]').fill('synthetic-password');
  await page.getByRole('button',{name:'Sign in'}).click();
  await expect(page.locator('[data-slot=settings]')).toBeVisible();
  const phone = info.project.name === 'phone-390';
  const pages = [...new Set(Object.values(old))];
  const seen=new Map<string,Set<string>>();
  for (const width of phone ? [320,390,440] : [1440]) {
    await page.setViewportSize({width,height:phone?844:900});
    for (const route of [...pages,'index','home']) {
      await page.goto(route==='home' ? '/#home' : route==='index' ? '/#settings' : '/#settings/'+route);
      if (route !== 'home' && route !== 'index') await expect(page.locator('.set-section')).toHaveAttribute('data-section',route);
      await page.waitForTimeout(170);
      if (width===(phone?320:1440) && !['index','home'].includes(route)) {
        const names=await page.locator('.set-section :is(.btd-fieldset-heading h3,.btd-connection-card h3,.btd-settings-row-description label,summary,.set-more button,.mail-rule-editor label,[aria-label="Filter endpoints"])').evaluateAll(nodes=>nodes.flatMap(n=>[
          n.getAttribute('aria-label') ?? '', [...n.childNodes].filter(c=>c.nodeType===3).map(c=>c.textContent).join('').trim().replace(/ · [0-9]+$/,'')
        ]));
        for (const name of names) {
          if(!seen.has(name)) seen.set(name,new Set());
          seen.get(name)!.add(route);
        }
      }
      if (process.env.MAP_SHOTS && (phone ? width!==320 : ['projects/projects','mail/mail','home'].includes(route))) {
        await page.screenshot({path:process.env.MAP_SHOTS+'/'+width+'-'+route.replace('/','-')+'.png',animations:'disabled'});
      }
      if (route==='home' || width>390) continue;
      const problems=await page.evaluate(()=>{
        const errors:string[]=[];
        if (document.documentElement.scrollWidth > innerWidth) errors.push('page scrolls sideways');
        const section=document.querySelector('.set-section');
        if(section && section.scrollWidth-section.clientWidth>1) {
          const edge=section.getBoundingClientRect().right;
          errors.push('past section edge: '+[...section.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>edge+1).map(e=>e.tagName+'.'+e.className).slice(0,4).join(', '));
        }
        const ctx=document.createElement('canvas').getContext('2d')!;
        for (const select of document.querySelectorAll<HTMLSelectElement>('.set select')) {
          if (!select.getClientRects().length) continue;
          const s=getComputedStyle(select); ctx.font=s.fontSize+' '+s.fontFamily;
          const text=select.selectedOptions[0]?.text ?? '';
          if (select.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)+2 < ctx.measureText(text).width) errors.push('clipped '+text);
        }
        for (const parent of document.querySelectorAll('.set .btd-settings-row-controls')) {
          const boxes=[...parent.querySelectorAll<HTMLElement>('input:not([type=hidden]),select,textarea,button,a')].filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect());
          for(let i=0;i<boxes.length;i++) for(const b of boxes.slice(i+1)) {
            const a=boxes[i]!;
            if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1) errors.push('overlap in '+parent.textContent?.trim().slice(0,45));
          }
        }
        return errors;
      });
      expect.soft(problems,route+' at '+width).toEqual([]);
    }
  }
  if (process.env.MAP_SHOTS) {
    for (const width of phone ? [390,440] : [1440]) {
      await page.setViewportSize({width,height:phone?844:900});
      if (phone) for (const slot of ['mail','tasks','calendar','screen']) {
        await page.goto('/#'+slot);
        await expect(page.locator('[data-slot="'+slot+'"]')).toBeVisible();
        await page.screenshot({path:process.env.MAP_SHOTS+'/'+width+'-'+slot+'.png',animations:'disabled'});
      }
      await page.goto('/#settings/projects/projects');
      const api = '/api/v1/btd/projects/';
      const headers = {authorization:'Bearer sk-demo-phase2'};
      for (const tag of ['samplebook','sampleplan']) {
        const projects = await (await page.request.get(api.slice(0,-1),{headers})).json();
        if (!projects.projects.some((project: {tag:string})=>project.tag.toLowerCase()===tag))
          expect((await page.request.post(api+'promote',{headers,data:{tag,name:tag}})).ok()).toBe(true);
      }
      expect((await page.request.post(api+'update',{headers,data:{tag:'samplebook',archived:true,date:'2026-12-01'}})).ok()).toBe(true);
      await page.reload();
      const more = page.getByRole('button',{name:'More actions for sampleplan'});
      await expect(more).toBeVisible();
      await page.screenshot({path:process.env.MAP_SHOTS+'/'+width+'-projects-projects.png',animations:'disabled'});
      await more.click();
      await page.screenshot({path:process.env.MAP_SHOTS+'/'+width+'-project-menu.png',animations:'disabled'});
      await page.getByRole('menuitem',{name:'Change color'}).click();
      await expect(page.getByRole('radiogroup')).toBeVisible();
      await page.screenshot({path:process.env.MAP_SHOTS+'/'+width+'-project-color.png',animations:'disabled'});
      await page.keyboard.press('Escape');
    }
  }
  const wanted=new Map<string,Set<string>>();
  for (const [source,names] of Object.entries(inventory)) for (const name of names) {
    if(!wanted.has(name)) wanted.set(name,new Set());
    wanted.get(name)!.add(old[source]!);
  }
  for (const [name,places] of wanted) expect.soft([...(seen.get(name) ?? [])].sort(),name).toEqual([...places].sort());
});
