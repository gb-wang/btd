import { expect, test } from 'bun:test';
import { application } from '../app';
import { TaskDatabase } from '../store';
import { MailService } from './mail';
import { startFakeGmail } from './fakeGmail';
import { GmailProvider } from './gmailProvider';

test('local rules refile existing mail without fetching messages again', async () => {
  const fake = startFakeGmail();
  const store = new TaskDatabase(':memory:');
  const mail = new MailService(store, () => ({ canModify: true, provider: new GmailProvider({
    accountId: 'gmail', baseUrl: fake.url, getToken: async () => fake.tokenFor('home'),
  }) }));
  try {
    store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner','x');
    store.mint(1,'sk-mail-rules',undefined,['mail:read','mail:write']);
    const app = application(store,{mail});
    const call = async (path: string, method='GET', data?: unknown) => {
      const response = await app(new Request('http://127.0.0.1'+path,{method,headers:{Authorization:'Bearer sk-mail-rules','Content-Type':'application/json'},
        body:data === undefined ? undefined : JSON.stringify(data)}));
      expect(response.status).toBe(200);
      return response.json();
    };
    await mail.sync(1);
    const rows = mail.sortedRows(1, 'all');
    expect(rows.length).toBeGreaterThan(0);
    const calls = fake.hits('threads/');
    const rule = await call('/api/v1/mail/rules');
    expect(await call('/api/v1/mail/rules','PUT',rule)).toEqual(rule);
    expect(await call('/api/v1/mail/folders')).toContainEqual(expect.objectContaining({slug:'all',total:rows.length}));
    expect(await call('/api/v1/mail/folder?name=all')).toHaveLength(rows.length);
    const sender = rows[0]!.from.email;
    const result = await call('/api/v1/mail/rules/import','POST', { ...rule, mute: [sender, 'TODO sample'] });
    expect(result.skipped).toEqual(['TODO sample']);
    expect(mail.sortedRows(1, 'all').find(r => r.id === rows[0]!.id)?.hidden).toBe(true);
    expect(mail.list(1, { section: 'folder:important' }).some(r => r.id === rows[0]!.id)).toBe(false);
    const list = async (section:string) => (await call('/api/mcp','POST',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_mail_threads',arguments:{section,limit:100}}})).result.structuredContent.threads;
    expect(await list('folder:all')).toContainEqual(expect.objectContaining({id:rows[0]!.id,hidden:true}));
    expect(await list('people')).toEqual(mail.list(1,{section:'people',limit:100}));
    expect(fake.hits('threads/')).toBe(calls);
  } finally { fake.stop(); store.db.close(); }
});
