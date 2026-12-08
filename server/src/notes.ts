import { z } from 'zod';
import type { Note, NoteLink, NotesBundle, NotesDay } from '@btd/shared/goals';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const text = z.string().trim().min(1).max(20_000);
const id = z.string().min(1).max(100);
const iso = z.string().refine((v) => /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v)), 'expected an ISO date time').transform((v) => new Date(v).toISOString());
export const noteCreate = z.object({ text, createdAt: iso.optional() }).strict();
export const noteUpdate = z.object({ id, text }).strict();
export const noteArchive = z.object({ id, archived: z.boolean().default(true) }).strict();
/** fields go to the work item create (project_id required; name defaults to the note's first line) or the draft save (body defaults to the note). */
export const noteConvert = z.object({ id, to: z.enum(['task', 'draft']), fields: z.record(z.string(), z.unknown()).default({}) }).strict();

type Row = { id: string; text: string; day: string; createdAt: string; updatedAt: string; archivedAt: string | null; convertedTo: string | null };
const view = (r: Row): Note => ({ id: r.id, text: r.text, day: r.day, createdAt: r.createdAt, updatedAt: r.updatedAt, archivedAt: r.archivedAt,
  convertedTo: r.convertedTo ? JSON.parse(r.convertedTo) as NoteLink : null });

/** What a conversion writes through: the existing work item create and Gmail draft save. Never a send. */
export type NoteTargets = {
  createTask: (account: number, fields: Record<string, unknown>) => { item: { id: string; key: string } };
  createDraft: (account: number, fields: Record<string, unknown>) => Promise<{ id: string; threadId: string | null }>;
  /** Card 34: the bundle's important mail and tasks, each only with its read scope. */
  important?: (account: number, scopes: string[]) => Pick<NotesBundle, 'importantMail' | 'importantTasks'>;
};

/**
 * Card 33: notes from the thoughts bar. Each note belongs to the owner's day it was written in
 * (their time zone at that moment). A note can become a work item or a Gmail draft once, and
 * keeps a link to it. Notes are archived, never deleted.
 */
export class Notes {
  constructor(private readonly store: TaskDatabase, private readonly timeZone: () => string, private readonly targets: NoteTargets) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS notes(account INTEGER NOT NULL,id TEXT NOT NULL,text TEXT NOT NULL,day TEXT NOT NULL,createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,archivedAt TEXT,convertedTo TEXT,PRIMARY KEY(account,id));
      CREATE INDEX IF NOT EXISTS notes_day ON notes(account,day,createdAt);`);
  }
  private get db() { return this.store.db; }
  private localDay(instant: string | Date) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: this.timeZone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
  }
  /** The owner's today. */
  today() { return this.localDay(this.store.now()); }
  private row(account: number, note: string) {
    const r = this.db.query('SELECT * FROM notes WHERE account=? AND id=?').get(account, note) as Row | null;
    if (!r) throw new HttpError(404, 'No such note');
    return r;
  }
  private changed(account: number, note: string) { this.store.publishChange(account); return { note: view(this.row(account, note)) }; }
  /** A day's notes, oldest first; no date means the owner's today. */
  list(account: number, date?: string | null, archived = false): NotesDay {
    const on = date ? day.parse(date) : this.today();
    const rows = this.db.query(`SELECT * FROM notes WHERE account=? AND day=? ${archived ? '' : 'AND archivedAt IS NULL'} ORDER BY createdAt, rowid`).all(account, on) as Row[];
    return { date: on, timeZone: this.timeZone(), notes: rows.map(view) };
  }
  /** The day's notes with the important mail and tasks (card 34) the token's scopes allow. */
  bundle(account: number, date: string | null, scopes: string[] = []): NotesBundle {
    return { ...this.list(account, day.parse(date ?? '')), ...(this.targets.important?.(account, scopes) ?? { importantMail: [], importantTasks: [] }) };
  }
  create(account: number, value: unknown) {
    const input = noteCreate.parse(value), note = crypto.randomUUID(), now = this.store.now().toISOString(), at = input.createdAt ?? now;
    this.db.query('INSERT INTO notes(account,id,text,day,createdAt,updatedAt) VALUES (?,?,?,?,?,?)').run(account, note, input.text, this.localDay(at), at, now);
    return this.changed(account, note);
  }
  update(account: number, value: unknown) {
    const input = noteUpdate.parse(value);
    this.row(account, input.id);
    this.db.query('UPDATE notes SET text=?,updatedAt=? WHERE account=? AND id=?').run(input.text, this.store.now().toISOString(), account, input.id);
    return this.changed(account, input.id);
  }
  archive(account: number, value: unknown) {
    const input = noteArchive.parse(value);
    this.row(account, input.id);
    this.db.query('UPDATE notes SET archivedAt=?,updatedAt=? WHERE account=? AND id=?')
      .run(input.archived ? this.store.now().toISOString() : null, this.store.now().toISOString(), account, input.id);
    return this.changed(account, input.id);
  }
  /** Makes the work item or the Gmail draft, then links it on the note. Scope checks are the caller's. */
  async convert(account: number, value: unknown) {
    const input = noteConvert.parse(value), note = this.row(account, input.id);
    if (note.convertedTo) throw new HttpError(409, 'This note was already turned into something');
    const [first = '', ...rest] = note.text.split('\n');
    let link: NoteLink, made: Record<string, unknown>;
    if (input.to === 'task') {
      const { item } = this.targets.createTask(account, { name: first.trim().slice(0, 255), ...(rest.join('').trim() ? { description: note.text } : {}), ...input.fields });
      link = { kind: 'task', id: item.id, key: item.key }; made = { item };
    } else {
      const draft = await this.targets.createDraft(account, { to: [], cc: [], bcc: [], subject: '', body: note.text, ...input.fields });
      link = { kind: 'draft', id: draft.id, threadId: draft.threadId }; made = { draft };
    }
    this.db.query('UPDATE notes SET convertedTo=?,updatedAt=? WHERE account=? AND id=?').run(JSON.stringify(link), this.store.now().toISOString(), account, note.id);
    return { ...this.changed(account, note.id), ...made };
  }
}
