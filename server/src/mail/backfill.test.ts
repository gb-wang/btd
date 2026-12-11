import {test,expect} from 'bun:test';
import {TaskDatabase} from '../store';
import {MailService,fakeGmailSource} from './mail';
import {startFakeGmail} from './fakeGmail';

test('a restarted backfill keeps old, spam and trash threads and resumes within quota',async () => {
  const fake = startFakeGmail();
  let now = Date.parse('2026-12-05T10:05:00Z');
  const store = new TaskDatabase(':memory:', () => new Date(now));
  const service = () => new MailService(store,fakeGmailSource(fake),{unitsPerMinute:4800,wake:false,sleep:async ms => {now+=ms;}});
  let mail=service();
  try {
    await mail.sync(1);
    const initial=mail.status(1).threads;
    for (let i=0;i<2000;i++) {
      const m=fake.addMessage('home',{id:'bulk'+i,account:'home',kind:'notif',from:'Alerts',email:'no-reply@example.org',subject:'Receipt',body:['sample'],minutesAgo:600000+i});
      fake.modifyThread('home',m.threadId,i%3===0?['SPAM']:i%3===1?['TRASH']:[],['INBOX']);
    }
    fake.fail('threads/',[{status:400,reason:'failedPrecondition',message:'Synthetic interruption'}],1000);
    await expect(mail.backfill(1)).rejects.toThrow();
    const midway=mail.status(1).backfill;
    expect(midway.done).toBe(false);
    expect(midway.threads).toBeGreaterThanOrEqual(1000);
    const fetched=fake.hits('threads/');
    mail=service();
    await mail.backfill(1);
    expect(mail.status(1).backfill.done).toBe(true);
    expect(fake.hits('threads/')-fetched).toBe(mail.status(1).threads-midway.threads);
    expect(mail.status(1).threads).toBeGreaterThanOrEqual(initial+2000);
    const spent=mail.budget(1)!.spent;
    for (const {at} of spent) expect(spent.filter(s=>s.at>at-60000 && s.at<=at).reduce((a,s)=>a+s.units,0)).toBeLessThanOrEqual(4800);
    const old=mail.sortedRows(1,'all').find(r=>r.labelIds.includes('SPAM'))!;
    fake.modifyThread('home',old.id,['TRASH'],['SPAM']);
    await mail.sync(1);
    expect(mail.sortedRows(1,'all').find(r=>r.id===old.id)?.labelIds).toContain('TRASH');
  } finally { fake.stop(); store.close(); }
},120000);
