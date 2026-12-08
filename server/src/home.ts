import type { Goal, Home, HomeRow } from '@btd/shared/goals';
import type { WorkItemFeed } from '@btd/shared/work-items';
import type { Draft, InboxRow } from '../../shared/lib/mail';
import type { ScreenTimeDaySummary } from '../../shared/lib/screenTime';
import { decide, level, mailRule, taskRule, urgency, type ImportanceMarks } from './importance';

const OPEN = new Set(['backlog', 'unstarted', 'started']);

/** What the home reads; app.ts wires these to the mail copy, work items, notes, goals and screen time. */
export type HomeSources = {
  today: () => string;
  timeZone: () => string;
  marks: ImportanceMarks;
  mail: (account: number) => { open: InboxRow[]; waiting: InboxRow[]; drafts: Draft[] };
  work: (account: number) => WorkItemFeed;
  notesToday: (account: number) => number;
  pinnedGoals: (account: number) => Goal[];
  screen: (account: number, date: string) => ScreenTimeDaySummary | null;
};

/**
 * Card 34: the home summary and the importance behind it. An agent's mark wins; otherwise the
 * rules in importance.ts decide. The notes bundle uses importantMail and importantTasks from here.
 */
export class HomeSummary {
  constructor(private readonly src: HomeSources) {}

  private mailRow(r: InboxRow, today: string, why: { reason: string | null; by: HomeRow['by'] }): HomeRow {
    const due = r.due?.date ?? null;
    return { kind: 'mail', id: r.id, ref: r.id, title: r.subject, snippet: r.snippet, time: r.time, due, urgency: urgency(due, today), level: 1, ...why,
      avatar: { name: r.from.name ?? null, email: r.from.email, color: null } };
  }
  /** Open threads an agent or the rules call important, newest first; unread tells "to read" apart. */
  private mail(account: number) {
    const today = this.src.today(), marks = this.src.marks.all(account, 'mail'), { open, waiting, drafts } = this.src.mail(account);
    const important = open.flatMap((r) => {
      const d = decide(marks.get(r.id), mailRule(r));
      return d.important ? [{ unread: r.unread, row: this.mailRow(r, today, d) }] : [];
    }).sort((a, b) => (b.row.time ?? '').localeCompare(a.row.time ?? ''));
    const agent = this.src.marks.agentDrafts(account);
    const agentDrafts = drafts.filter((d) => agent.has(d.id)).map((d): HomeRow => ({ kind: 'draft', id: d.id, ref: d.id, title: d.subject || '(no subject)',
      snippet: d.body.slice(0, 200) || null, time: d.updatedAt, due: null, urgency: 'none', level: 1, reason: 'Drafted by an agent', by: null,
      avatar: { name: d.to[0]?.name ?? null, email: d.to[0]?.email ?? null, color: null } }));
    return { important: important.map((x) => x.row), toRead: important.filter((x) => x.unread).map((x) => x.row), agentDrafts,
      waitingOnReply: waiting.map((r) => this.mailRow(r, today, { reason: 'Waiting on a reply', by: null })) };
  }
  /** Open important work items: dated ones soonest first, then undated ones by level. */
  private tasks(account: number) {
    const today = this.src.today(), marks = this.src.marks.all(account, 'task'), feed = this.src.work(account);
    const groups = new Map(feed.states.map((s) => [s.id, s.group])), projects = new Map(feed.projects.map((p) => [p.id, p]));
    const rows = feed.items.filter((i) => OPEN.has(groups.get(i.state_id) ?? '')).flatMap((i): HomeRow[] => {
      const d = decide(marks.get(i.id), taskRule(i, today));
      if (!d.important) return [];
      const p = projects.get(i.project_id);
      return [{ kind: 'task', id: i.id, ref: i.key, title: i.name, snippet: null, time: null, due: i.target_date, urgency: urgency(i.target_date, today),
        level: level(i.priority, d.by), reason: d.reason, by: d.by, avatar: { name: p?.identifier ?? null, email: null, color: p?.color ?? null } }];
    });
    return { dated: rows.filter((r) => r.due).sort((a, b) => a.due!.localeCompare(b.due!) || b.level - a.level),
      undated: rows.filter((r) => !r.due).sort((a, b) => b.level - a.level) };
  }
  /** The bundle's lists, each only with its read scope. */
  important(account: number, scopes: string[]) {
    const tasks = scopes.includes('tasks:read') ? this.tasks(account) : null;
    return { importantMail: scopes.includes('mail:read') ? this.mail(account).important : [], importantTasks: tasks ? [...tasks.dated, ...tasks.undated] : [] };
  }
  /** GET /api/v1/home; the route checks tasks:read and mail:read. Goals, notes and screen time follow their own read scopes. */
  home(account: number, scopes: string[]): Home {
    const today = this.src.today(), mail = this.mail(account), tasks = this.tasks(account);
    const toReview = { undatedTasks: tasks.undated, agentDrafts: mail.agentDrafts, waitingOnReply: mail.waitingOnReply };
    const summary = scopes.includes('screentime:read') ? this.src.screen(account, today) : undefined;
    const top = Object.entries(summary?.categories ?? {}).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0];
    return { date: today, timeZone: this.src.timeZone(), toRead: mail.toRead, toDo: tasks.dated, toReview,
      counts: { toRead: mail.toRead.length, toDo: tasks.dated.length, toReview: toReview.undatedTasks.length + toReview.agentDrafts.length + toReview.waitingOnReply.length },
      tonightNotes: scopes.includes('notes:read') ? this.src.notesToday(account) : 0, pinnedGoals: scopes.includes('goals:read') ? this.src.pinnedGoals(account) : [],
      screenToday: summary === undefined ? null : { totalMinutes: Math.round((summary?.total ?? 0) / 60), topCategory: top && (top[1] ?? 0) > 0 ? top[0] : null } };
  }
}
