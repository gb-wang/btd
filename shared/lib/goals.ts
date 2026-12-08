/** Card 33: long term goals and the thoughts bar's notes, as the server returns them (server/src/goals.ts, notes.ts). */
export type Goal = {
  id: string;
  title: string;
  why: string | null;
  /** YYYY-MM-DD */
  targetDate: string | null;
  /** 0 to 100 */
  progress: number;
  pinned: boolean;
  /** Place among the pinned goals, from 0; null when not pinned. */
  pinOrder: number | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** What a note became: a work item or a Gmail draft. */
export type NoteLink = { kind: 'task'; id: string; key: string } | { kind: 'draft'; id: string; threadId: string | null };

export type Note = {
  id: string;
  text: string;
  /** The owner's day the note was written, YYYY-MM-DD. */
  day: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  convertedTo: NoteLink | null;
};

export type NotesDay = { date: string; timeZone: string; notes: Note[] };

/** GET /api/v1/notes/bundle: the day for an agent. importantMail and importantTasks are filled by card 34. */
export type NotesBundle = NotesDay & { importantMail: unknown[]; importantTasks: unknown[] };
