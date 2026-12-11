import { expect, test } from 'bun:test';
import { defaultRules, sortThread } from './mailRules';
import type { Thread } from './mail';

test('a muted person stays out of Important even on a starred inbox thread', () => {
  const thread: Thread = { id: 'sample', accountId: 'owner@example.org', subject: 'Lunch', kind: 'people',
    labelIds: ['INBOX', 'STARRED'], messages: [{ id: 'sample-message', threadId: 'sample',
      from: { email: 'friend@news.example.com' }, to: [], cc: [], subject: 'Lunch', snippet: '',
      bodyText: '', hasHtml: false, attachments: [], date: '2026-04-01T10:00:00Z', labelIds: ['INBOX'], unread: true }] };
  const rules = { ...defaultRules(), mute: ['example.com'] };
  expect(sortThread(thread, rules, ['owner@example.org'], new Date('2026-04-01T11:00:00Z')))
    .toMatchObject({ hidden: true, important: false, folder: null });
});

const now = new Date('2026-04-05T15:00:00Z');
const self = 'owner@example.org';
const sample: Thread['messages'][number] = {
  id:'m',threadId:'thread',from:{email:'no-reply@notices.example.com'},to:[],cc:[],
  subject:'Notice',snippet:'',bodyText:'',hasHtml:false,attachments:[],date:now.toISOString(),labelIds:['INBOX'],unread:false,
};
function sorted(overrides: Partial<typeof sample> = {}, flags: Partial<Parameters<typeof sortThread>[0]> = {}) {
  const rules = defaultRules();
  rules.folders.find(f => f.slug === 'dev')!.senders = ['example.com'];
  rules.folders.find(f => f.slug === 'purchases')!.senders = ['no-reply@notices.example.com'];
  rules.folders.find(f => f.slug === 'travel')!.addresses = ['trips@example.org'];
  rules.folders.find(f => f.slug === 'utils')!.words = ['meter'];
  return sortThread({id:'thread',accountId:self,kind:'notification',subject:'Notice',labelIds:['INBOX'],
    messages:[{...sample,...overrides}],...flags},rules,[self],now);
}
test('sender, recipient and subject precedence', () => {
  const to = [{email:'TRIPS+west@Example.org'}];
  expect(sorted({to}).folder).toBe('purchases');
  expect(sorted({from:{email:'no-reply@sub.example.com'},to}).folder).toBe('dev');
  for (const field of ['to','cc','deliveredTo'])
    expect(sorted({from:{email:'no-reply@example.org'},[field]:to}).folder).toBe('travel');
  expect(sorted({from:{email:'no-reply@example.org'},subject:'Meter ready'}).folder).toBe('utils');
  expect(sorted({from:{email:'no-reply@example.org'}}).folder).toBe('other');
  expect(sorted({subject:'Verification code'})).toMatchObject({folder:'codes',important:true});
  expect(sorted({from:{email:'pen@example.org'},subject:'Verification code',unread:true}, {kind:'people'})).toMatchObject({folder:'people',important:true});
  expect(sorted({from:{email:'pen@example.org'},listUnsubscribe:true}).folder).toBe('other');
});
test('Important follows inbox, thread history, time limits, and triage', () => {
  const outbound = {...sample, from:{email:self},labelIds:['SENT'],date:'2026-04-04T10:00:00Z'};
  expect(sorted({}, {messages:[outbound]})).toMatchObject({folder:'other',important:false});
  const answer = {...sample, from:{email:'pen@example.org'}};
  expect(sorted({}, {messages:[outbound,answer]})).toMatchObject({folder:'people',important:true});
  const later = {...outbound,date:'2026-04-05T15:01:00Z'};
  expect(sorted({}, {messages:[outbound,{...answer,unread:true},later]})).toMatchObject({folder:'people',important:false});
  for (const from of [sample.from, {...answer.from,name:'Pen via Linkup'}])
    expect(sorted({}, {messages:[outbound,{...answer,from}]}).important).toBe(false);
  expect(sorted({subject:'Security alert',date:'2026-04-04T15:00:00Z'}).important).toBe(false);
  const travel = {from:{email:'no-reply@example.org'},cc:[{email:'trips@example.org'}],unread:true};
  expect(sorted(travel).important).toBe(true);
  expect(sorted({...travel,date:'2026-03-22T15:00:00Z'}).important).toBe(false);
  expect(sorted({...travel,unread:false}).important).toBe(false);
  for (const subject of ['action required','action advised','activate','expires','payment failed','past due'])
    expect(sorted({subject}).important).toBe(true);
  for (const flag of ['pinned','dueNow','noReply']) expect(sorted({}, {[flag]:true}).important).toBe(true);
  expect(sorted({}, {labelIds:['INBOX','STARRED']}).important).toBe(true);
  expect(sorted({}, {labelIds:['STARRED']}).important).toBe(false);
  for (const label of ['SPAM','TRASH']) expect(sorted({}, {labelIds:['INBOX','STARRED',label]})).toMatchObject({folder:null,important:false});
});

test('stored kind, list headers and relayed display names distinguish people from announcements', () => {
  const from = { email: 'editor@example.org' };
  for (const subject of ['April bulletin', 'Weekly Digest', 'Offer expires tonight']) {
    expect(sorted({ from, subject, unread: true }, { kind: 'newsletter', labelIds: ['INBOX','CATEGORY_PROMOTIONS'] }))
      .toMatchObject({ folder: 'other', important: false });
  }
  expect(sorted({ from, subject: 'Offer expires tonight', listUnsubscribe: true }, {kind:'people'}).important).toBe(false);
  expect(sorted({ from: {...from, name:'Ana Test vIa Linkup'}, unread:true })).toMatchObject({folder:'other',important:false});
  expect(sorted({ from:{email:'notifications@example.org'}, unread:true }, {kind:'people'}).folder).toBe('other');
  expect(sorted({ from, subject:'Action advised' })).toMatchObject({folder:'other',important:true});
  for (const unread of [false,true])
    expect(sorted({ from, unread }, {kind:'people'})).toMatchObject({folder:'people',important:unread});
});
