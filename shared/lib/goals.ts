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

/** GET /api/v1/notes/bundle: the day for an agent. importantMail and importantTasks (card 34) need mail:read and tasks:read, else []. */
export type NotesBundle = NotesDay & { importantMail: HomeRow[]; importantTasks: HomeRow[] };

// Card 34: importance and the home summary (server/src/importance.ts, home.ts).
export type Urgency = 'late' | 'today' | 'soon' | 'later' | 'none';
export type ImportanceBy = 'agent' | 'rules';
export type Importance = { kind: 'mail' | 'task'; id: string; important: boolean; reason: string | null; by: ImportanceBy };

/** One row on the home: a mail thread, a work item or an agent's Gmail draft. */
export type HomeRow = {
  kind: 'mail' | 'task' | 'draft';
  /** Thread id, work item id or draft id. */
  id: string;
  /** What to open: the thread id, the item key (SYN-12) or the draft id. */
  ref: string;
  title: string;
  snippet: string | null;
  /** ISO time of the newest message or the draft's last save; null for tasks. */
  time: string | null;
  /** YYYY-MM-DD: the task's due date or the thread's btd due date. */
  due: string | null;
  urgency: Urgency;
  level: 1 | 2 | 3;
  reason: string | null;
  by: ImportanceBy | null;
  /** Mail: the sender (a draft: its first recipient). Tasks: the project identifier and colour. */
  avatar: { name: string | null; email: string | null; color: string | null };
};

export type Home = {
  date: string;
  timeZone: string;
  toRead: HomeRow[];
  toDo: HomeRow[];
  toReview: { undatedTasks: HomeRow[]; agentDrafts: HomeRow[]; waitingOnReply: HomeRow[] };
  counts: { toRead: number; toDo: number; toReview: number };
  tonightNotes: number;
  pinnedGoals: Goal[];
  /** null without screentime:read. */
  screenToday: { totalMinutes: number; topCategory: string | null } | null;
};
