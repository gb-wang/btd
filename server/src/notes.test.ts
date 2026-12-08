// Card 33: notes from the thoughts bar (GOAL-ui.md check 5). Fake Gmail, synthetic data and a fake clock only.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TaskDatabase } from './store';
import { application } from './app';
import { GoogleCalendar } from './google';
import { startFakeGmail, type FakeGmail } from './mail/fakeGmail';
import { fakeGmailSource, MailService } from './mail/mail';

let fake: FakeGmail, store: TaskDatabase, app: ReturnType<typeof application>, now: Date, projectId: string;
const call = async (path: string, body?: unknown, token = 'sk-all') => {
  const r = await app(new Request(`http://127.0.0.1${path}`, { method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { status: r.status, body: await r.json() as any };
};
const rpc = async (token: string, method: string, params?: unknown) => (await call('/api/mcp', { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }, token)).body;
const tool = async (token: string, name: string, args: Record<string, unknown> = {}) => (await rpc(token, 'tools/call', { name, arguments: args })).result;
const texts = (notes: { text: string }[]) => notes.map((n) => n.text);

beforeEach(() => {
  fake = startFakeGmail();
  now = new Date('2026-12-08T15:00:00.000Z'); // 10:00 in New York, the owner's default time zone
  store = new TaskDatabase(':memory:', () => now);
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic-owner', 'x');
  store.mint(1, 'sk-all');
  store.mint(1, 'sk-notes-read', undefined, ['notes:read']);
  store.mint(1, 'sk-notes-write', undefined, ['notes:write']);
  store.mint(1, 'sk-tasks', undefined, ['tasks:read', 'tasks:write']);
  const mail = new MailService(store, fakeGmailSource(fake), { unitsPerMinute: 4800, wake: false, uploadsDir: join(tmpdir(), `btd-c33-${crypto.randomUUID()}`), timeZone: () => 'America/New_York' });
  app = application(store, { google: new GoogleCalendar(store, null, fetch, null), mail });
  store.db.query('INSERT INTO projects(account,key,tag,color) VALUES (?,?,?,?)').run(1, 'syn', 'SYN', '#4F6BED');
  projectId = store.workItems.feed(1, new URLSearchParams()).projects.find((p) => p.identifier === 'SYN')!.id;
});
afterEach(() => fake.stop());

describe('notes routes', () => {
  test('create, edit and archive; the day is the owner\'s', async () => {
    const made = (await call('/api/v1/notes/create', { text: 'Synthetic thought' })).body.note;
    expect(made).toEqual({ id: expect.any(String), text: 'Synthetic thought', day: '2026-12-08', createdAt: now.toISOString(), updatedAt: now.toISOString(),
      archivedAt: null, convertedTo: null });
    expect((await call('/api/v1/notes/create', { text: '   ' })).status).toBe(400);
    const edited = (await call('/api/v1/notes/update', { id: made.id, text: 'Synthetic thought, edited' })).body.note;
    expect(edited.text).toBe('Synthetic thought, edited');
    expect((await call('/api/v1/notes/update', { id: 'nope', text: 'x' })).status).toBe(404);
    expect((await call('/api/v1/notes/archive', { id: made.id })).body.note.archivedAt).toBe(now.toISOString());
    expect((await call('/api/v1/notes?date=2026-12-08')).body).toEqual({ date: '2026-12-08', timeZone: 'America/New_York', notes: [] });
    expect(texts((await call('/api/v1/notes?date=2026-12-08&archived=1')).body.notes)).toEqual(['Synthetic thought, edited']);
    expect((await call('/api/v1/notes/archive', { id: made.id, archived: false })).body.note.archivedAt).toBeNull();
    expect((await call('/api/v1/notes/delete', { id: made.id })).status).toBe(404);
  });

  test('list by day groups by the owner\'s day, not UTC; no date means today', async () => {
    // 22:30 on Dec 7 in New York is already Dec 8 in UTC.
    await call('/api/v1/notes/create', { text: 'Late on the 7th', createdAt: '2026-12-08T03:30:00.000Z' });
    await call('/api/v1/notes/create', { text: 'Morning of the 8th', createdAt: '2026-12-08T13:00:00.000Z' });
    await call('/api/v1/notes/create', { text: 'Now' });
    expect(texts((await call('/api/v1/notes?date=2026-12-07')).body.notes)).toEqual(['Late on the 7th']);
    expect(texts((await call('/api/v1/notes')).body.notes)).toEqual(['Morning of the 8th', 'Now']);
    expect((await call('/api/v1/notes?date=12/08/2026')).status).toBe(400);
  });

  test('convert to a task makes a work item and keeps the link', async () => {
    const note = (await call('/api/v1/notes/create', { text: 'Synthetic task idea' })).body.note;
    const out = (await call('/api/v1/notes/convert', { id: note.id, to: 'task', fields: { project_id: projectId, target_date: '2026-12-10', priority: 'high' } })).body;
    expect(out.item).toMatchObject({ name: 'Synthetic task idea', project_id: projectId, target_date: '2026-12-10', priority: 'high' });
    expect(out.note.convertedTo).toEqual({ kind: 'task', id: out.item.id, key: 'SYN-1' });
    expect(store.workItems.feed(1, new URLSearchParams()).items.map((i) => i.name)).toEqual(['Synthetic task idea']);
    // A note becomes something once.
    expect((await call('/api/v1/notes/convert', { id: note.id, to: 'task', fields: { project_id: projectId } })).status).toBe(409);
    // The task write needs tasks:write as well as notes:write.
    const other = (await call('/api/v1/notes/create', { text: 'x' }, 'sk-notes-write')).body.note;
    expect((await call('/api/v1/notes/convert', { id: other.id, to: 'task', fields: { project_id: projectId } }, 'sk-notes-write')).status).toBe(403);
  });

  test('convert to a draft saves a Gmail draft, never sends, and keeps the link', async () => {
    const note = (await call('/api/v1/notes/create', { text: 'Ask about the synthetic report' })).body.note;
    const out = (await call('/api/v1/notes/convert', { id: note.id, to: 'draft', fields: { to: ['someone@example.test'], subject: 'Synthetic report' } })).body;
    expect(out.draft).toMatchObject({ id: expect.any(String), subject: 'Synthetic report', body: 'Ask about the synthetic report', to: [{ email: 'someone@example.test' }] });
    expect(out.note.convertedTo).toEqual({ kind: 'draft', id: out.draft.id, threadId: out.draft.threadId });
    expect(fake.drafts('home')).toHaveLength(1);
    expect([fake.sent('home'), fake.sendAttempts('home'), fake.hits('messages/send'), fake.hits('drafts/send')]).toEqual([[], 0, 0, 0]);
    const other = (await call('/api/v1/notes/create', { text: 'x' })).body.note;
    expect((await call('/api/v1/notes/convert', { id: other.id, to: 'draft', fields: {} }, 'sk-notes-write')).status).toBe(403);
    expect((await call('/api/v1/notes/convert', { id: other.id, to: 'email', fields: {} })).status).toBe(400);
  });

  test('the bundle holds the owner\'s day of notes, with mail and tasks left for card 34', async () => {
    await call('/api/v1/notes/create', { text: 'Late on the 7th', createdAt: '2026-12-08T03:30:00.000Z' });
    await call('/api/v1/notes/create', { text: 'Today' });
    const archived = (await call('/api/v1/notes/create', { text: 'Archived today' })).body.note;
    await call('/api/v1/notes/archive', { id: archived.id });
    const bundle = (await call('/api/v1/notes/bundle?date=2026-12-08')).body;
    expect(bundle).toEqual({ date: '2026-12-08', timeZone: 'America/New_York', notes: [expect.objectContaining({ text: 'Today' })], importantMail: [], importantTasks: [] });
    expect(texts((await call('/api/v1/notes/bundle?date=2026-12-07')).body.notes)).toEqual(['Late on the 7th']);
    expect((await call('/api/v1/notes/bundle')).status).toBe(400);
  });

  test('scopes: notes:read reads, notes:write writes, other tokens get 403', async () => {
    expect((await call('/api/v1/notes', undefined, 'sk-notes-read')).status).toBe(200);
    expect((await call('/api/v1/notes/bundle?date=2026-12-08', undefined, 'sk-notes-read')).status).toBe(200);
    expect((await call('/api/v1/notes/create', { text: 'x' }, 'sk-notes-read')).status).toBe(403);
    expect((await call('/api/v1/notes/create', { text: 'x' }, 'sk-notes-write')).status).toBe(200);
    expect((await call('/api/v1/notes', undefined, 'sk-tasks')).status).toBe(403);
  });
});

describe('MCP save_note and get_notes_bundle', () => {
  test('save_note needs notes:write, get_notes_bundle needs notes:read', async () => {
    expect((await rpc('sk-notes-write', 'tools/list')).result.tools.map((t: any) => t.name)).toEqual(['save_note']);
    expect((await rpc('sk-notes-read', 'tools/list')).result.tools.map((t: any) => t.name)).toEqual(['get_notes_bundle']);
    const saved = await tool('sk-notes-write', 'save_note', { text: 'Synthetic agent note' });
    expect(saved.structuredContent.note).toMatchObject({ text: 'Synthetic agent note', day: '2026-12-08', convertedTo: null });
    const bundle = await tool('sk-notes-read', 'get_notes_bundle', { date: '2026-12-08' });
    expect(bundle.structuredContent).toEqual({ date: '2026-12-08', timeZone: 'America/New_York', notes: [expect.objectContaining({ text: 'Synthetic agent note' })], importantMail: [], importantTasks: [] });
    expect((await tool('sk-notes-read', 'get_notes_bundle', {})).structuredContent.date).toBe('2026-12-08');
    expect(await tool('sk-notes-read', 'save_note', { text: 'x' })).toMatchObject({ isError: true, content: [{ text: 'This token lacks notes:write' }] });
    expect(await tool('sk-tasks', 'get_notes_bundle', {})).toMatchObject({ isError: true, content: [{ text: 'This token lacks notes:read' }] });
    const catalog = (await call('/api/v1/mcp/tools')).body.tools;
    expect(catalog.find((t: any) => t.name === 'save_note')).toMatchObject({ scope: 'notes:write', readOnly: false, destructive: false });
    expect(catalog.find((t: any) => t.name === 'get_notes_bundle')).toMatchObject({ scope: 'notes:read', readOnly: true });
  });
});
