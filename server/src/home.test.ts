// Card 34: GET /api/v1/home, PUT /api/v1/importance, MCP mark_important and the filled notes bundle. Fake Gmail, synthetic data, fixed clock.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TaskDatabase } from './store';
import { application } from './app';
import { GoogleCalendar } from './google';
import { startFakeGmail, type FakeGmail } from './mail/fakeGmail';
import { fakeGmailSource, MailService } from './mail/mail';

let fake: FakeGmail, store: TaskDatabase, mail: MailService, app: ReturnType<typeof application>, now: Date, projectId: string;
const call = async (path: string, body?: unknown, token = 'sk-all', method?: string) => {
  const r = await app(new Request(`http://127.0.0.1${path}`, { method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: r.status, body: await r.json() as any };
};
const tool = async (token: string, name: string, args: Record<string, unknown>) =>
  (await call('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token)).body.result;
const task = (name: string, fields: Record<string, unknown> = {}) => store.workItems.create(1, { project_id: projectId, name, ...fields }).item;
const home = async (token = 'sk-all') => (await call('/api/v1/home', undefined, token)).body;
const refs = (rows: { ref: string }[]) => rows.map((r) => r.ref);

beforeEach(async () => {
  fake = startFakeGmail();
  now = new Date('2026-12-08T15:00:00.000Z'); // Tuesday 10:00 in New York
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  store.mint(1, 'sk-all');
  store.mint(1, 'sk-mark', undefined, ['importance:write']);
  store.mint(1, 'sk-read', undefined, ['tasks:read', 'mail:read', 'notes:read']);
  store.mint(1, 'sk-notes', undefined, ['notes:read']);
  mail = new MailService(store, fakeGmailSource(fake), { unitsPerMinute: 4800, wake: false, uploadsDir: join(tmpdir(), `btd-c34-${crypto.randomUUID()}`), timeZone: () => 'America/New_York' });
  app = application(store, { google: new GoogleCalendar(store, null, fetch, null), mail });
  store.db.query('INSERT INTO projects(account,key,tag,color) VALUES (?,?,?,?)').run(1, 'syn', 'SYN', '#4F6BED');
  projectId = store.workItems.feed(1, new URLSearchParams()).projects.find((p) => p.identifier === 'SYN')!.id;
  await mail.sync(1);
});
afterEach(() => fake.stop());

describe('GET /api/v1/home', () => {
  test('tasks: to do holds important dated tasks, to review the undated ones, with urgency and level per row', async () => {
    task('Late', { target_date: '2026-12-01' });
    task('Today urgent', { target_date: '2026-12-08', priority: 'urgent' });
    task('Soon', { target_date: '2026-12-10' });
    task('Far high', { target_date: '2027-01-20', priority: 'high' });
    task('Far plain', { target_date: '2027-01-20' });
    task('Undated high', { priority: 'high' });
    task('Undated medium', { priority: 'medium' });
    const h = await home();
    expect(h.toDo.map((r: any) => [r.title, r.urgency, r.level, r.reason, r.by])).toEqual([
      ['Late', 'late', 1, 'Overdue', 'rules'], ['Today urgent', 'today', 3, 'Urgent priority', 'rules'], ['Soon', 'soon', 1, 'Due in 2 days', 'rules'],
      ['Far high', 'later', 2, 'High priority', 'rules']]);
    expect(h.toReview.undatedTasks.map((r: any) => [r.title, r.urgency, r.level])).toEqual([['Undated high', 'none', 2]]);
    expect(h.toDo[0]).toMatchObject({ kind: 'task', ref: 'SYN-1', avatar: { name: 'SYN', email: null, color: '#4F6BED' } });
  });

  test('mail: to read is important unread mail; rows carry the sender for the avatar; counts equal list lengths', async () => {
    const h = await home();
    expect(h.toRead.length).toBeGreaterThan(0);
    for (const r of h.toRead) expect(r).toMatchObject({ kind: 'mail', reason: 'Unread mail from a person', by: 'rules', level: 1, urgency: 'none', avatar: { email: expect.any(String) } });
    const unreadPeople = mail.list(1, { limit: 500 }).filter((r: any) => r.kind === 'people' && r.unread).map((r: any) => r.id).sort();
    expect(refs(h.toRead).sort()).toEqual(unreadPeople);
    const waiting = mail.list(1, { section: 'waiting', limit: 500 }).map((r: any) => r.id);
    expect(refs(h.toReview.waitingOnReply)).toEqual(waiting);
    expect(h.counts).toEqual({ toRead: h.toRead.length, toDo: h.toDo.length,
      toReview: h.toReview.undatedTasks.length + h.toReview.agentDrafts.length + h.toReview.waitingOnReply.length });
  });

  test('an agent mark beats the rules both ways, over REST and MCP; importance:write is required', async () => {
    const t = task('Plain', {});
    const first = (await home()).toRead[0].ref;
    const read = mail.list(1, { limit: 500 }).find((r: any) => !r.unread)!.id;
    // PUT: off for a rule-important thread.
    expect((await call('/api/v1/importance', { kind: 'mail', id: first, important: false, reason: 'Already handled' }, 'sk-mark', 'PUT')).body)
      .toEqual({ kind: 'mail', id: first, important: false, reason: 'Already handled', by: 'agent' });
    expect(refs((await home()).toRead)).not.toContain(first);
    // MCP: on for a plain undated task, by key.
    const marked = await tool('sk-mark', 'mark_important', { kind: 'task', id: 'SYN-1', important: true, reason: 'Gabriel asked for it' });
    expect(marked.structuredContent).toEqual({ kind: 'task', id: t.id, important: true, reason: 'Gabriel asked for it', by: 'agent' });
    expect((await home()).toReview.undatedTasks.map((r: any) => [r.title, r.level, r.reason, r.by])).toEqual([['Plain', 1, 'Gabriel asked for it', 'agent']]);
    // A read thread marked important is important, but not "to read".
    await call('/api/v1/importance', { kind: 'mail', id: read, important: true, reason: 'Keep an eye on it' }, 'sk-mark', 'PUT');
    expect(refs((await home()).toRead)).not.toContain(read);
    // null clears the mark: the rules decide again.
    await call('/api/v1/importance', { kind: 'mail', id: first, important: null }, 'sk-mark', 'PUT');
    expect(refs((await home()).toRead)).toContain(first);
    // Scope and unknown ids.
    expect((await call('/api/v1/importance', { kind: 'mail', id: first, important: true, reason: 'x' }, 'sk-read', 'PUT')).status).toBe(403);
    expect(await tool('sk-read', 'mark_important', { kind: 'mail', id: first, important: true, reason: 'x' })).toMatchObject({ isError: true, content: [{ text: 'This token lacks importance:write' }] });
    expect((await call('/api/v1/importance', { kind: 'task', id: 'SYN-99', important: true, reason: 'x' }, 'sk-mark', 'PUT')).status).toBe(404);
    expect((await call('/api/v1/importance', { kind: 'mail', id: 'no-such-thread', important: true, reason: 'x' }, 'sk-mark', 'PUT')).status).toBe(404);
  });

  test('agent drafts, tonight\'s notes, pinned goals and screen time', async () => {
    store.mint(1, 'sk-agent', undefined, ['mail:read', 'mail:write']);
    const draft = (await tool('sk-agent', 'create_mail_draft', { to: ['someone@example.test'], subject: 'Synthetic agent draft', body: 'x' })).structuredContent;
    await call('/api/v1/mail/drafts', { to: ['other@example.test'], subject: 'Owner draft', body: 'y' });
    await call('/api/v1/notes/create', { text: 'Synthetic note' });
    const g = (await call('/api/v1/goals/create', { title: 'Synthetic goal' })).body.goal;
    await call('/api/v1/goals/create', { title: 'Loose goal' });
    await call('/api/v1/goals/pin', { id: g.id, pinned: true });
    const h = await home();
    expect(h.toReview.agentDrafts.map((r: any) => [r.kind, r.ref, r.title, r.avatar.email])).toEqual([['draft', draft.id, 'Synthetic agent draft', 'someone@example.test']]);
    expect([h.tonightNotes, h.pinnedGoals.map((x: any) => x.title), h.screenToday, h.date, h.timeZone]).toEqual([1, ['Synthetic goal'], { totalMinutes: 0, topCategory: null }, '2026-12-08', 'America/New_York']);
  });

  test('a token sees only what its scopes allow; without tasks:read or mail:read it is refused', async () => {
    expect((await call('/api/v1/home', undefined, 'sk-notes')).status).toBe(403);
    const h = await home('sk-read');
    expect([h.pinnedGoals, h.screenToday]).toEqual([[], null]);
  });
});

describe('the notes bundle is filled from the same code', () => {
  test('important mail and tasks, each only with its read scope', async () => {
    task('Urgent one', { priority: 'urgent' });
    task('Plain one');
    const h = await home();
    const bundle = (await call('/api/v1/notes/bundle?date=2026-12-08')).body;
    expect(bundle.importantTasks.map((r: any) => r.title)).toEqual(['Urgent one']);
    expect(refs(bundle.importantMail)).toEqual(expect.arrayContaining(refs(h.toRead)));
    const mcp = (await tool('sk-notes', 'get_notes_bundle', { date: '2026-12-08' })).structuredContent;
    expect([mcp.importantMail, mcp.importantTasks]).toEqual([[], []]);
    expect((await tool('sk-read', 'get_notes_bundle', { date: '2026-12-08' })).structuredContent.importantTasks).toHaveLength(1);
  });
});
