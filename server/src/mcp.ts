import { z } from 'zod';
import { PRIORITIES, STATE_GROUPS, type Label, type State, type WorkItem, type WorkItemFeed, type WorkItemProject } from '@btd/shared/work-items';
import type { BuildInfo } from '../../shared/lib/buildInfo';
import { HttpError } from './contract';
import type { WorkItems } from './workItems';
import { localMidnight } from './calendarDays';
import type { CalendarEvent } from './google';
import { searchInput, type SearchInput } from './search';
import { markInput } from './importance';
import { SCREEN_TIME_CATEGORIES, categorizeSpan, cleanWindowTitle, formatScreenDuration, isIgnoredApp, mergeScreenTimeSummaries,
  type ScreenTimeCategoryId, type ScreenTimeDaySummary, type ScreenTimeSpan } from '../../shared/lib/screenTime';

/**
 * A recorded address for agents: scheme, host and path, parameter names with their values
 * hidden, no fragment and no credentials. A malformed address keeps only scheme, host and path,
 * and null when even that cannot be read; never the raw string.
 */
export function maskUrl(raw: string): string | null {
  let base: string, search: string;
  try {
    const u = new URL(raw);
    base = `${u.protocol}//${u.host}${u.pathname}`; search = u.search;
  } catch {
    const m = /^([a-z][a-z0-9+.-]*:\/\/)(?:[^@/?#]*@)?([^/?#]*)([^?#]*)/i.exec(raw);
    return m ? m[1]! + m[2]! + m[3]! : null;
  }
  // Only a literal plain name before `=` is kept; any other part, including one without `=`, is just `…`.
  const names = search.slice(1).split('&').filter(Boolean).map((p) => /^[A-Za-z0-9_.-]{1,64}=/.exec(p)?.[0].replace(/=$/, '=…') ?? '…');
  return names.length ? `${base}?${names.join('&')}` : base;
}

/** What the screen time tools read: the same ScreenTimeDatabase and project attribution the REST routes use. */
export type McpScreen = {
  day: (account: number, date: string) => { timeZone: string | null; summary: ScreenTimeDaySummary | null };
  overview: (account: number, from: string, to: string) => { days: { date: string; timeZone: string; summary: ScreenTimeDaySummary }[] };
  spans: (account: number, date: string) => { spans: ScreenTimeSpan[] } | null;
  projects: (account: number, date: string) => { project: string; seconds: number }[];
};

/** What the calendar tools read: btd's cached Google events (never Google itself), the per-day view and the timer. */
export type McpCalendar = {
  events: (account: number, from: string, to: string) => { calendars: { id: string; name: string }[]; events: CalendarEvent[] };
  days: (account: number, scopes: string[], query: URLSearchParams) => { timeZone: string; included: unknown[]; days: Record<string, unknown>[] };
  timer: (account: number) => { active: unknown };
  timeZone: () => string;
  search: (account: number, scopes: string[], input: SearchInput) => unknown;
  /** The owner's calendars and the event writes, through GoogleCalendar so the REST rules hold. */
  calendars: (account: number) => { id: string; name: string; color: string; primary: boolean; enabled: boolean; writable?: boolean }[];
  createEvent: (account: number, value: unknown) => Promise<CalendarEvent>;
  updateEvent: (account: number, calendarId: string, id: string, value: unknown) => Promise<CalendarEvent>;
  deleteEvent: (account: number, calendarId: string, id: string, scope: 'one' | 'following' | 'all', notify: boolean) => Promise<unknown>;
};

/** Project writes, through ProjectsDatabase so the REST rules hold. */
/** Card 30: a copy without any `url` key, so signed file links never reach an agent. */
const noUrls = (v: unknown): unknown => Array.isArray(v) ? v.map(noUrls)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'url').map(([k, x]) => [k, noUrls(x)])) : v;
/** btd's copy of Gmail (mail/mail.ts): reads, and with mail:write changes and drafts. Never a send. */
export type McpMail = {
  list: (account: number, input: { section?: string; q?: string; limit?: number }) => unknown[];
  thread: (account: number, id: string) => unknown | Promise<unknown>;
  search: (account: number, q: string, limit: number) => unknown[];
  archive: (account: number, value: { id: string }, archived: boolean) => Promise<unknown>;
  read: (account: number, value: unknown) => Promise<unknown>;
  star: (account: number, value: unknown) => Promise<unknown>;
  label: (account: number, value: unknown) => Promise<unknown>;
  snooze: (account: number, value: unknown) => Promise<unknown>;
  draft: (account: number, value: unknown) => Promise<unknown>;
  /** Card 28: triage, btd's own. */
  aside: (account: number, value: unknown) => Promise<unknown>;
  deadline: (account: number, value: unknown) => unknown;
  remind: (account: number, value: unknown) => unknown;
  sender: (account: number, value: unknown) => Promise<unknown>;
};
const MAIL_LIST_SECTIONS = ['pinned', 'people', 'newsletters', 'notifications', 'archive', 'starred', 'snoozed', 'drafts', 'waiting', 'aside', 'due', 'new_senders', 'blocked'] as const;
/** Card 33: goals and notes (goals.ts, notes.ts). */
export type McpHome = {
  goals: (account: number, archived: boolean) => unknown;
  saveNote: (account: number, value: unknown) => unknown;
  /** date null means the owner's today. */
  bundle: (account: number, date: string | null, scopes: string[]) => unknown;
  /** Card 34: an agent's importance mark; answers the resolved importance. */
  mark: (account: number, value: unknown) => unknown;
};
export type McpProjects = {
  list: (account: number) => { projects: { tag: string }[] };
  promote: (account: number, value: unknown) => unknown;
  update: (account: number, value: unknown) => unknown;
  rename: (account: number, value: unknown) => unknown;
};

/**
 * btd's work items as an MCP server (docs/MCP.md), so Claude and other MCP clients can read
 * and change tasks. Streamable HTTP without sessions: every POST to /api/mcp is one JSON-RPC
 * message answered with one JSON body. The bearer token is an ordinary btd access token; read
 * tools need tasks:read and write tools tasks:write, and tools/list shows only what it may call.
 *
 * The tools take what a person would say rather than ids: a project by its identifier, an item
 * by its key (BTD-12), a state by its name or group, labels by name. Everything goes through
 * WorkItems, so Plane's rules (docs/adr/0003-plane-shaped-tasks.md) hold here as well.
 */
export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

/** `record` notes one tools/call in the token's activity: the tool name and an HTTP-like status. */
type Account = { id: number; scopes: string[]; record?: (action: string, status: number) => void };
/** One tool as GET /api/v1/mcp/tools lists it. */
export type McpCatalogEntry = { name: string; title: string; description: string; scope: string; readOnly: boolean; destructive: boolean };
type Scope = 'tasks:read' | 'tasks:write' | 'calendar:read' | 'calendar:write' | 'screentime:read' | 'mail:read' | 'mail:write' | 'goals:read' | 'notes:read' | 'notes:write' | 'importance:write';
type Tool<S extends z.ZodType = z.ZodType> = {
  name: string; title: string; description: string; scope: Scope | Scope[]; input: S;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
  run: (account: number, input: z.output<S>, scopes: string[]) => unknown | Promise<unknown>;
};
const may = (account: Account, t: Tool) => [t.scope].flat().some((s) => account.scopes.includes(s));
const tool = <S extends z.ZodType>(t: Tool<S>) => t as unknown as Tool;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('A day, YYYY-MM-DD');
const itemRef = z.string().trim().min(1).describe('The work item key, like BTD-12, or its id');
const projectRef = z.string().trim().min(1).describe('The project identifier (like BTD), its name or its id');
const stateRef = z.string().trim().min(1).describe('A state name in the project (like "In Progress"), or a group: backlog, unstarted, started, completed, cancelled');
const OPEN_GROUPS = ['backlog', 'unstarted', 'started'] as const;
const PRIORITY_RANK = Object.fromEntries(PRIORITIES.map((p, i) => [p, i]));
const lower = (s: string) => s.trim().toLowerCase();
const MAX_DAYS = 62;
const emptySummary = (): ScreenTimeDaySummary => ({ total: 0, spanCount: 0, first: null, last: null, categories: {}, hourly: [], apps: [], domains: [],
  focus: { seconds: 0, sessions: 0, deepSessions: 0, longest: null }, switches: 0, lateNight: 0 });

/** The feed, with lookups by what a person would type. */
class Context {
  readonly projects: WorkItemProject[];
  readonly states: State[];
  readonly labels: Label[];
  private readonly keys = new Map<string, string>();
  constructor(private readonly work: WorkItems, private readonly account: number, feed: WorkItemFeed) {
    this.projects = feed.projects; this.states = feed.states; this.labels = feed.labels;
    for (const item of feed.items) this.keys.set(item.id, item.key);
  }
  project(ref: string): WorkItemProject {
    const text = lower(ref);
    const found = this.projects.find((p) => p.id === ref.trim() || lower(p.identifier) === text) ?? this.projects.find((p) => lower(p.name) === text);
    if (!found) throw new HttpError(404, `No project ${ref}. Projects: ${this.projects.filter((p) => !p.archived_on).map((p) => p.identifier).join(', ') || 'none yet'}`);
    return found;
  }
  state(project: string, ref: string): State {
    const states = this.states.filter((s) => s.project_id === project), text = lower(ref);
    const named = states.find((s) => lower(s.name) === text);
    if (named) return named;
    const group = states.filter((s) => s.group === text);
    const found = group.find((s) => s.default) ?? group[0];
    if (!found) throw new HttpError(404, `No state ${ref} in this project. States: ${states.map((s) => s.name).join(', ')}`);
    return found;
  }
  labelIds(project: string, names: string[]): string[] {
    const labels = this.labels.filter((l) => l.project_id === project);
    return names.map((name) => {
      const found = labels.find((l) => lower(l.name) === lower(name));
      if (!found) throw new HttpError(404, `No label ${name} in this project. Labels: ${labels.map((l) => l.name).join(', ') || 'none yet'} (create_label adds one)`);
      return found.id;
    });
  }
  key(id: string | null): string | null {
    if (!id) return null;
    if (!this.keys.has(id)) {
      try { this.keys.set(id, this.work.detail(this.account, id).item.key); } catch { return null; }
    }
    return this.keys.get(id)!;
  }
  /** An item as the tools show it: names instead of ids. */
  view(item: WorkItem, full = false) {
    const state = this.states.find((s) => s.id === item.state_id);
    return {
      key: item.key, id: item.id, name: item.name, project: this.projects.find((p) => p.id === item.project_id)?.identifier ?? null,
      state: state?.name ?? null, state_group: state?.group ?? null, priority: item.priority,
      labels: item.label_ids.map((id) => this.labels.find((l) => l.id === id)?.name).filter(Boolean),
      parent: this.key(item.parent_id), sub_items: item.sub_issues_count, start_date: item.start_date, target_date: item.target_date,
      completed_at: item.completed_at, archived: !!item.archived_at, ...(full ? { description: item.description, created_at: item.created_at } : {}),
      updated_at: item.updated_at,
    };
  }
}

export class McpServer {
  private readonly tools: Tool[];
  constructor(private readonly work: WorkItems, private readonly build: BuildInfo, private readonly calendar?: McpCalendar, private readonly projects?: McpProjects, private readonly screen?: McpScreen, private readonly mail?: McpMail, private readonly home?: McpHome) {
    this.tools = this.define();
  }
  private context(account: number, archived = false) {
    const feed = this.work.feed(account, new URLSearchParams());
    if (archived) feed.items.push(...this.work.feed(account, new URLSearchParams({ archived: '1' })).items);
    return new Context(this.work, account, feed);
  }
  /** The item after a write, as the tools show it. */
  private shown(account: number, item: WorkItem) { return { item: this.context(account).view(item, true) }; }

  private define(): Tool[] {
    const work = this.work;
    return [
      tool({
        name: 'list_projects', title: 'List projects', scope: 'tasks:read', annotations: { readOnlyHint: true },
        description: 'Every btd project with its states (in order, with their groups) and labels, and how many open work items it holds. Call this first to learn the identifiers, state names and labels the other tools take.',
        input: z.object({ include_archived: z.boolean().optional().describe('Also list archived projects') }).strict(),
        run: (account, input) => {
          const ctx = this.context(account);
          return { projects: ctx.projects.filter((p) => input.include_archived || !p.archived_on).map((p) => this.projectView(account, ctx, p)) };
        },
      }),
      tool({
        name: 'list_work_items', title: 'List work items', scope: 'tasks:read', annotations: { readOnlyHint: true },
        description: 'Find work items. Without filters it lists open items (backlog, unstarted and started) across every project, soonest due first. Descriptions are left out; get_work_item has them.',
        input: z.object({
          project: projectRef.optional(),
          state_groups: z.array(z.enum(STATE_GROUPS)).min(1).optional().describe('State groups to include. Default: backlog, unstarted, started'),
          state: z.string().trim().min(1).optional().describe('Only items in the state with this name'),
          priorities: z.array(z.enum(PRIORITIES)).min(1).optional(),
          label: z.string().trim().min(1).optional().describe('Only items with this label'),
          search: z.string().trim().min(1).optional().describe('Text the name or description contains, ignoring case'),
          due_from: day.optional().describe('Only items due on or after this day'),
          due_to: day.optional().describe('Only items due on or before this day; overdue items are those due before today'),
          parent: itemRef.optional().describe('Only the sub-items of this work item'),
          include_archived: z.boolean().optional().describe('Also search archived items'),
          limit: z.number().int().min(1).max(500).optional().describe('At most this many items. Default 100'),
        }).strict(),
        run: (account, input) => {
          const ctx = this.context(account, input.include_archived);
          const project = input.project ? ctx.project(input.project) : null;
          const groups = new Set<string>(input.state_groups ?? (input.state ? STATE_GROUPS : OPEN_GROUPS));
          const parent = input.parent ? work.resolve(account, input.parent) : null;
          const search = input.search ? lower(input.search) : null;
          const label = input.label ? lower(input.label) : null;
          const items = this.work.feed(account, new URLSearchParams()).items;
          if (input.include_archived) items.push(...this.work.feed(account, new URLSearchParams({ archived: '1' })).items);
          const matching = items.filter((item) => {
            const state = ctx.states.find((s) => s.id === item.state_id);
            if (project && item.project_id !== project.id) return false;
            if (!state || !groups.has(state.group)) return false;
            if (input.state && lower(state.name) !== lower(input.state)) return false;
            if (input.priorities && !input.priorities.includes(item.priority)) return false;
            if (label && !item.label_ids.some((id) => lower(ctx.labels.find((l) => l.id === id)?.name ?? '') === label)) return false;
            if (search && !lower(item.name).includes(search) && !lower(item.description).includes(search)) return false;
            if (input.due_from && (!item.target_date || item.target_date < input.due_from)) return false;
            if (input.due_to && (!item.target_date || item.target_date > input.due_to)) return false;
            if (parent && item.parent_id !== parent) return false;
            return true;
          }).sort((a, b) => (a.target_date ?? '9999').localeCompare(b.target_date ?? '9999')
            || PRIORITY_RANK[a.priority]! - PRIORITY_RANK[b.priority]! || a.key.localeCompare(b.key, undefined, { numeric: true }));
          const limit = input.limit ?? 100;
          return { total: matching.length, shown: Math.min(limit, matching.length), items: matching.slice(0, limit).map((item) => ctx.view(item)) };
        },
      }),
      tool({
        name: 'get_work_item', title: 'Get a work item', scope: 'tasks:read', annotations: { readOnlyHint: true },
        description: 'One work item in full: its description, sub-items and history.',
        input: z.object({ item: itemRef }).strict(),
        run: (account, input) => {
          const ctx = this.context(account, true);
          const detail = work.detail(account, work.resolve(account, input.item));
          const stateName = (id: string | null) => ctx.states.find((s) => s.id === id)?.name ?? id;
          const labelNames = (text: string | null) => {
            try { return (JSON.parse(text ?? 'null') as string[] | null)?.map((id) => ctx.labels.find((l) => l.id === id)?.name ?? id).join(', ') ?? null; } catch { return text; }
          };
          const value = (field: string | null, text: string | null) => field === 'state' ? stateName(text) : field === 'labels' ? labelNames(text)
            : field === 'parent' ? ctx.key(text) ?? text : field === 'project' ? ctx.projects.find((p) => p.id === text)?.identifier ?? text : text;
          return {
            item: ctx.view(detail.item, true), sub_items: detail.sub_items.map((s) => ctx.view(s)),
            history: detail.activity.slice(-50).map((a) => ({ at: a.created_at, verb: a.verb, field: a.field,
              ...(a.field === 'description' ? {} : { from: value(a.field, a.old_value), to: value(a.field, a.new_value) }) })),
          };
        },
      }),
      tool({
        name: 'create_work_item', title: 'Create a work item', scope: 'tasks:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        description: 'Add a work item to a project. Without a state it goes to the project\'s default state; a backlog item that gets a due date moves to Todo.',
        input: z.object({
          project: projectRef, name: z.string().trim().min(1).max(255).describe('One line'),
          description: z.string().max(100_000).optional().describe('Markdown'),
          state: stateRef.optional(), priority: z.enum(PRIORITIES).optional(),
          labels: z.array(z.string().trim().min(1)).max(100).optional().describe('Label names from this project'),
          parent: itemRef.optional().describe('Make it a sub-item of this work item, in the same project'),
          start_date: day.optional(), target_date: day.optional().describe('The due date'),
        }).strict(),
        run: (account, input) => {
          const ctx = this.context(account), project = ctx.project(input.project);
          const { item } = work.create(account, {
            project_id: project.id, name: input.name,
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.state ? { state_id: ctx.state(project.id, input.state).id } : {}),
            ...(input.priority ? { priority: input.priority } : {}),
            ...(input.labels ? { label_ids: ctx.labelIds(project.id, input.labels) } : {}),
            ...(input.parent ? { parent_id: work.resolve(account, input.parent) } : {}),
            ...(input.start_date ? { start_date: input.start_date } : {}), ...(input.target_date ? { target_date: input.target_date } : {}),
          });
          return this.shown(account, item);
        },
      }),
      tool({
        name: 'update_work_item', title: 'Update a work item', scope: 'tasks:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        description: 'Change a work item. Only the fields given change; null clears a date or the parent. Moving it to another project gives it a new key there. To finish an item, set state to "completed" (or call complete_work_item).',
        input: z.object({
          item: itemRef, name: z.string().trim().min(1).max(255).optional(), description: z.string().max(100_000).optional().describe('Markdown; replaces the whole description'),
          state: stateRef.optional(), priority: z.enum(PRIORITIES).optional(),
          labels: z.array(z.string().trim().min(1)).max(100).optional().describe('Replace the labels with these'),
          add_labels: z.array(z.string().trim().min(1)).max(100).optional(), remove_labels: z.array(z.string().trim().min(1)).max(100).optional(),
          parent: itemRef.nullable().optional().describe('A work item to nest it under, or null to take it out'),
          start_date: day.nullable().optional(), target_date: day.nullable().optional().describe('The due date, or null to clear it'),
          project: projectRef.optional().describe('Move it to this project'),
        }).strict().refine((v) => !(v.labels && (v.add_labels || v.remove_labels)), 'Pass labels, or add_labels and remove_labels, not both'),
        run: (account, input) => {
          const ctx = this.context(account);
          const id = work.resolve(account, input.item), before = work.detail(account, id).item;
          const project = input.project ? ctx.project(input.project).id : before.project_id;
          let labelIds: string[] | undefined;
          if (input.labels) labelIds = ctx.labelIds(project, input.labels);
          else if (input.add_labels || input.remove_labels) {
            const removed = new Set(ctx.labelIds(project, input.remove_labels ?? []));
            labelIds = [...new Set([...before.label_ids, ...ctx.labelIds(project, input.add_labels ?? [])])].filter((l) => !removed.has(l));
          }
          const { item } = work.update(account, {
            id, ...(project !== before.project_id ? { project_id: project } : {}),
            ...(input.name !== undefined ? { name: input.name } : {}), ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.state ? { state_id: ctx.state(project, input.state).id } : {}), ...(input.priority ? { priority: input.priority } : {}),
            ...(labelIds ? { label_ids: labelIds } : {}),
            ...(input.parent !== undefined ? { parent_id: input.parent === null ? null : work.resolve(account, input.parent) } : {}),
            ...(input.start_date !== undefined ? { start_date: input.start_date } : {}), ...(input.target_date !== undefined ? { target_date: input.target_date } : {}),
          });
          return this.shown(account, item);
        },
      }),
      tool({
        name: 'complete_work_item', title: 'Complete a work item', scope: 'tasks:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        description: 'Mark a work item done: move it to its project\'s completed state.',
        input: z.object({ item: itemRef }).strict(),
        run: (account, input) => {
          const ctx = this.context(account), id = work.resolve(account, input.item), before = work.detail(account, id).item;
          return this.shown(account, work.update(account, { id, state_id: ctx.state(before.project_id, 'completed').id }).item);
        },
      }),
      tool({
        name: 'archive_work_item', title: 'Archive a work item', scope: 'tasks:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        description: 'Archive a completed or cancelled work item. Archived items are read only until restored.',
        input: z.object({ item: itemRef }).strict(),
        run: (account, input) => this.shown(account, work.archive(account, { id: work.resolve(account, input.item) }).item),
      }),
      tool({
        name: 'restore_work_item', title: 'Restore a work item', scope: 'tasks:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        description: 'Bring an archived work item back.',
        input: z.object({ item: itemRef }).strict(),
        run: (account, input) => this.shown(account, work.restore(account, { id: work.resolve(account, input.item) }).item),
      }),
      tool({
        name: 'delete_work_item', title: 'Delete a work item', scope: 'tasks:write', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        description: 'Delete a work item. It disappears from every list and its sub-items lose their parent. Prefer complete_work_item or archive_work_item unless the owner asks to delete.',
        input: z.object({ item: itemRef }).strict(),
        run: (account, input) => {
          const id = work.resolve(account, input.item), key = work.detail(account, id).item.key;
          work.delete(account, { id });
          return { deleted: key };
        },
      }),
            tool({
        name: 'create_label', title: 'Create a label', scope: 'tasks:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        description: 'Add a label to a project. Names are unique in a project, ignoring case.',
        input: z.object({ project: projectRef, name: z.string().trim().min(1).max(255), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().describe('Like #4F6BED') }).strict(),
        run: (account, input) => {
          const project = this.context(account).project(input.project);
          const { label } = work.createLabel(account, { project_id: project.id, name: input.name, ...(input.color ? { color: input.color } : {}) });
          return { label: { name: label.name, color: label.color, project: project.identifier } };
        },
      }),
      ...(this.projects ? this.projectTools(this.projects) : []),
      ...(this.calendar ? this.calendarTools(this.calendar) : []),
      ...(this.screen ? this.screenTools(this.screen) : []),
      ...(this.mail ? this.mailTools(this.mail) : []),
      ...(this.home ? this.homeTools(this.home) : []),
    ];
  }

  private calendarTools(calendar: McpCalendar): Tool[] {
    const range = (from: string, to: string) => {
      if (from > to) throw new HttpError(400, 'from must not be after to');
      if ((Date.parse(to) - Date.parse(from)) / 86400000 + 1 > MAX_DAYS) throw new HttpError(400, `At most ${MAX_DAYS} days per request`);
    };
    const zoneOf = (timeZone?: string) => {
      const zone = timeZone || calendar.timeZone();
      try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); } catch { throw new HttpError(400, 'Unknown timeZone'); }
      return zone;
    };
    const nextDay = (date: string) => new Date(Date.parse(date + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
    return [
      tool({
        name: 'list_events', title: 'List calendar events', scope: 'calendar:read', annotations: { readOnlyHint: true },
        description: 'Calendar events that overlap the days from to to (at most 62 days), from btd\'s copy of the owner\'s calendars. Times are UTC instants; all day events have whole days, the end day exclusive.',
        input: z.object({
          from: day, to: day,
          calendar: z.string().trim().min(1).optional().describe('Only this calendar, by name or id'),
          text: z.string().trim().min(1).optional().describe('Text the title, location or description contains, ignoring case'),
        }).strict(),
        run: (account, input) => {
          range(input.from, input.to);
          const { calendars, events } = calendar.events(account, input.from, input.to);
          const names = new Map(calendars.map((c) => [c.id, c.name]));
          const wanted = input.calendar ? calendars.find((c) => c.id === input.calendar!.trim() || lower(c.name) === lower(input.calendar!)) : null;
          if (input.calendar && !wanted) throw new HttpError(404, `No calendar ${input.calendar}. Calendars: ${calendars.map((c) => c.name).join(', ') || 'none'}`);
          const text = input.text ? lower(input.text) : null;
          return { events: events.filter((e) => (!wanted || e.calendarId === wanted.id)
            && (!text || [e.title, e.location, e.description].some((v) => v && lower(v).includes(text)))
            && (e.allDay ? e.start <= input.to && e.end > input.from : e.end.slice(0, 10) >= input.from && e.start.slice(0, 10) <= input.to))
            .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
            .map((e) => ({ id: e.id, calendar: names.get(e.calendarId) ?? e.calendarId, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, link: e.link })) };
        },
      }),
      tool({
        name: 'free_busy', title: 'Free and busy times', scope: 'calendar:read', annotations: { readOnlyHint: true },
        description: 'When the owner is busy between the start of from and the end of to in a time zone (default btd\'s): merged blocks from timed events, leaving out all day, free (transparent) and declined events.',
        input: z.object({ from: day, to: day, timeZone: z.string().trim().min(1).optional().describe('An IANA time zone, like Europe/Berlin') }).strict(),
        run: (account, input) => {
          range(input.from, input.to);
          const timeZone = zoneOf(input.timeZone);
          const start = localMidnight(input.from, timeZone), end = localMidnight(nextDay(input.to), timeZone);
          const blocks = calendar.events(account, input.from, input.to).events
            .filter((e) => !e.allDay && e.kind !== 'workingLocation' && !e.attendees?.some((a) => a.self && a.response === 'declined'))
            .map((e) => [Math.max(Date.parse(e.start), start), Math.min(Date.parse(e.end), end)] as [number, number])
            .filter(([a, b]) => a < b).sort((x, y) => x[0] - y[0]);
          const busy: [number, number][] = [];
          for (const block of blocks) {
            const last = busy.at(-1);
            if (last && block[0] <= last[1]) last[1] = Math.max(last[1], block[1]); else busy.push([...block]);
          }
          return { from: input.from, to: input.to, timeZone, busy: busy.map(([a, b]) => ({ start: new Date(a).toISOString(), end: new Date(b).toISOString() })) };
        },
      }),
      tool({
        name: 'get_day', title: 'Get a day', scope: 'calendar:read', annotations: { readOnlyHint: true },
        description: 'One day of context at once: the events, and the work items due, starting and done (with tasks:read), screen time (with screentime:read), and the running timer (with tasks:read).',
        input: z.object({ date: day, timeZone: z.string().trim().min(1).optional().describe('An IANA time zone; default btd\'s') }).strict(),
        run: (account, input, scopes) => {
          const query = new URLSearchParams({ from: input.date, to: input.date, ...(input.timeZone ? { timeZone: input.timeZone } : {}) });
          const result = calendar.days(account, scopes, query);
          const { date: _, ...sections } = result.days[0]!;
          return { date: input.date, timeZone: result.timeZone, included: result.included, ...sections,
            ...(scopes.includes('tasks:read') ? { timer: { active: calendar.timer(account).active } } : {}) };
        },
      }),
      tool({
        name: 'search', title: 'Search', scope: ['tasks:read', 'calendar:read', 'mail:read'], annotations: { readOnlyHint: true },
        description: 'One search over work items (name and description), calendar events (title, place and description) and mail (subject, sender and text, with mail:read), ignoring case. Each result has a kind, a ref (item key, calendarId/eventId, or mail thread id), title, snippet and day. Title matches first, then nearest to today. Results follow the token\'s scopes.',
        input: searchInput.extend({ q: searchInput.shape.q.describe('What to look for'), kinds: searchInput.shape.kinds.describe('Only these kinds; default all the token may read'),
          limit: searchInput.shape.limit.describe('At most this many results. Default 20') }).strict(),
        run: (account, input, scopes) => calendar.search(account, scopes, input),
      }),
      ...this.calendarWriteTools(calendar),
    ];
  }

  /** Mail: reads with mail:read; archive, read, star, label, snooze and drafts with mail:write. There is no send tool: agents draft, the owner sends. */
  private mailTools(mail: McpMail): Tool[] {
    const limit = z.number().int().min(1).max(100);
    const id = z.string().trim().min(1).max(200).describe('The thread id');
    return [
      tool({
        name: 'list_mail_threads', title: 'List mail threads', scope: 'mail:read', annotations: { readOnlyHint: true },
        description: 'Open threads in btd\'s copy of the owner\'s Gmail inbox, newest first, in the sections pinned, people, newsletters and notifications (archived threads are left out). Each has id, section, from, subject, snippet, time, count, unread, starred, snoozedUntil and labelIds. section archive, starred, snoozed or drafts lists that folder instead; waiting (sent, no reply after the waiting days), aside (set aside), due (by due date), new_senders (first time senders) or blocked list those. Use folder:<slug> for local folders, folder:important or folder:all. Rows also carry folder, hidden, newSender, waiting, noReply, aside, due, steps and remindAt.',
        input: z.object({ section: z.union([z.enum(MAIL_LIST_SECTIONS),z.string().regex(/^folder:[a-z0-9]+(?:-[a-z0-9]+)*$/)]).optional().describe('Only this section or folder'),
          q: z.string().trim().min(1).max(200).optional().describe('Words in the subject, sender or text'), limit: limit.default(25).describe('At most this many. Default 25') }).strict(),
        run: (account, input) => ({ threads: mail.list(account, input) }),
      }),
      tool({
        name: 'get_mail_thread', title: 'Get a mail thread', scope: 'mail:read', annotations: { readOnlyHint: true },
        description: 'One mail thread by its id (from list_mail_threads or search_mail), with every message: from, to, date, the plain text body and its attachments by name, type and size (agents cannot download them).',
        input: z.object({ id: z.string().trim().min(1).max(200).describe('The thread id') }).strict(),
        // Card 26: attachment names, types and sizes only; no ids, so there is nothing to download through MCP.
        run: async (account, input) => {
          const t = await mail.thread(account, input.id) as { messages: { attachments?: { name: string; type: string; size: number }[] }[] };
          return { ...t, messages: t.messages.map((m) => ({ ...m, attachments: (m.attachments ?? []).map(({ name, type, size }) => ({ name, type, size })) })) };
        },
      }),
      tool({
        name: 'search_mail', title: 'Search mail', scope: 'mail:read', annotations: { readOnlyHint: true },
        description: 'Threads in btd\'s mail copy whose subject, sender or text holds the words, done ones included, newest first.',
        input: z.object({ q: z.string().trim().min(1).max(200).describe('What to look for'), limit: limit.default(20).describe('At most this many. Default 20') }).strict(),
        run: (account, input) => ({ threads: mail.search(account, input.q, input.limit) }),
      }),
      tool({
        name: 'archive_mail', title: 'Archive mail', scope: 'mail:write', annotations: { readOnlyHint: false, idempotentHint: true },
        description: 'Archives a thread in Gmail (takes it out of the Inbox; this is done in btd), or with archived false puts it back. Returns the thread row.',
        input: z.object({ id, archived: z.boolean().default(true).describe('false puts it back in the Inbox') }).strict(),
        run: (account, input) => mail.archive(account, { id: input.id }, input.archived),
      }),
      tool({
        name: 'mark_mail_read', title: 'Mark mail read', scope: 'mail:write', annotations: { readOnlyHint: false, idempotentHint: true },
        description: 'Marks a thread read in Gmail, or unread with read false.',
        input: z.object({ id, read: z.boolean().default(true).describe('false marks it unread') }).strict(),
        run: (account, input) => mail.read(account, input),
      }),
      tool({
        name: 'star_mail', title: 'Star mail', scope: 'mail:write', annotations: { readOnlyHint: false, idempotentHint: true },
        description: 'Stars a thread in Gmail (its newest message), or removes the star with starred false.',
        input: z.object({ id, starred: z.boolean().default(true).describe('false removes the star') }).strict(),
        run: (account, input) => mail.star(account, input),
      }),
      tool({
        name: 'label_mail', title: 'Label mail', scope: 'mail:write', annotations: { readOnlyHint: false, idempotentHint: true },
        description: 'Adds and removes Gmail labels on a thread, by label name or id. An unknown label is refused with the list of labels.',
        input: z.object({ id, add: z.array(z.string().trim().min(1).max(200)).max(50).default([]).describe('Labels to add'),
          remove: z.array(z.string().trim().min(1).max(200)).max(50).default([]).describe('Labels to remove') }).strict(),
        run: (account, input) => mail.label(account, input),
      }),
      tool({
        name: 'snooze_mail', title: 'Snooze mail', scope: 'mail:write', annotations: { readOnlyHint: false, idempotentHint: true },
        description: 'Archives a thread now and brings it back to the Inbox, unread, at the given time.',
        input: z.object({ id, until: z.string().trim().min(1).max(40).describe('ISO time in the future, like 2026-12-08T09:00:00-05:00') }).strict(),
        run: (account, input) => mail.snooze(account, input),
      }),
      tool({
        name: 'create_mail_draft', title: 'Create a mail draft', scope: 'mail:write', annotations: { readOnlyHint: false },
        description: 'Writes a Gmail draft for the owner to review and send; agents cannot send. replyTo (a message id from get_mail_thread) makes it a reply in that thread, with Re: on the subject. With id it updates that draft: what the call leaves out (recipients, subject, text, formatting, files) stays as it was; body or html replace the text, and dropFiles removes the files.',
        input: z.object({ id: z.string().trim().min(1).max(200).optional().describe('A draft id to update'), replyTo: z.string().trim().min(1).max(200).optional().describe('The message id answered'),
          to: z.array(z.string().trim()).max(100).optional().describe('Addresses'), cc: z.array(z.string().trim()).max(100).optional(), bcc: z.array(z.string().trim()).max(100).optional(),
          subject: z.string().max(900).optional().describe('Subject; a reply takes the thread\'s'), body: z.string().max(100_000).optional().describe('Plain text body'),
          html: z.string().max(500_000).optional().describe('Formatted text (sanitized by btd); replaces body'), dropFiles: z.boolean().optional().describe('On an update, remove the draft\'s files') }).strict(),
        // Card 30: no signed file url reaches an agent.
        run: async (account, input) => noUrls(await mail.draft(account, input)),
      }),
      tool({
        name: 'set_mail_deadline', title: 'Set a mail deadline', scope: 'mail:write', annotations: { readOnlyHint: false, idempotentHint: true },
        description: 'Gives a thread a due date (YYYY-MM-DD in the owner\'s time zone, optional HH:MM) and, optionally, a new list of steps (at most 20). date null removes the due date. btd only; Gmail is not changed.',
        input: z.object({ id, date: z.string().trim().nullable().describe('YYYY-MM-DD, or null to clear'), time: z.string().trim().optional().describe('HH:MM, 24 hour'),
          steps: z.array(z.string().trim().min(1).max(200)).max(20).optional().describe('Replaces the steps, all not done') }).strict(),
        run: (account, input) => mail.deadline(account, input),
      }),
      tool({
        name: 'set_mail_aside', title: 'Set mail aside', scope: 'mail:write', annotations: { readOnlyHint: false, idempotentHint: true },
        description: 'Sets a thread aside to read later (archives it in Gmail and lists it under aside), or with aside false puts it back in the Inbox. A new reply brings it back on its own.',
        input: z.object({ id, aside: z.boolean().default(true) }).strict(),
        run: (account, input) => mail.aside(account, input),
      }),
      tool({
        name: 'set_mail_reminder', title: 'Set a follow up reminder', scope: 'mail:write', annotations: { readOnlyHint: false, idempotentHint: true },
        description: 'At the given time, if nobody replied since the thread\'s newest message, the thread returns to the Inbox, unread, marked no reply yet. at null removes the reminder.',
        input: z.object({ id, at: z.string().trim().min(1).max(40).nullable().describe('ISO time, like 2026-12-08T09:00:00-05:00, or null') }).strict(),
        run: (account, input) => mail.remind(account, input),
      }),
      tool({
        name: 'allow_or_block_sender', title: 'Allow or block a sender', scope: 'mail:write', annotations: { readOnlyHint: false, idempotentHint: true },
        description: 'allowed clears a new sender; blocked archives their Inbox threads now and every later one on sync (nothing is deleted; they list under blocked); new marks them new again. Unblocking (allowed or new) returns the threads the block archived to the Inbox, unless the owner moved them since, and answers their ids as restored. The owner\'s own address cannot be blocked.',
        input: z.object({ email: z.string().trim().max(320).describe('The sender\'s address'), status: z.enum(['allowed', 'blocked', 'new']) }).strict(),
        run: (account, input) => mail.sender(account, input),
      }),
    ];
  }

  private screenTools(screen: McpScreen): Tool[] {
    const timed = (seconds: number) => ({ seconds: Math.round(seconds), duration: formatScreenDuration(seconds) });
    const clock = (unix: number | null, zone: string) => unix === null ? null
      : new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(new Date(unix * 1000));
    const label = (id: string) => SCREEN_TIME_CATEGORIES.find((c) => c.id === id)?.label ?? id;
    const compact = (summary: ScreenTimeDaySummary, zone: string | null) => ({
      total: Math.round(summary.total), duration: formatScreenDuration(summary.total),
      first: zone ? clock(summary.first, zone) : null, last: zone ? clock(summary.last, zone) : null,
      categories: Object.entries(summary.categories).map(([id, v]) => ({ category: id, label: label(id), ...timed(v ?? 0) })).sort((a, b) => b.seconds - a.seconds),
      focus: { seconds: Math.round(summary.focus.seconds), sessions: summary.focus.sessions, deepSessions: summary.focus.deepSessions,
        longest: summary.focus.longest ? Math.round(summary.focus.longest.seconds) : null },
      switches: summary.switches, lateNight: Math.round(summary.lateNight),
      apps: summary.apps.map((a) => ({ name: a.label, bundleId: a.bundleId, category: a.category, ...timed(a.seconds) })),
      websites: summary.domains.map((d) => ({ domain: d.key, ...timed(d.seconds) })),
    });
    const days = (from: string, to: string, max: number, what: string) => {
      if (from > to) throw new HttpError(400, 'from must not be after to');
      const list: string[] = [];
      for (let d = from; d <= to; d = new Date(Date.parse(d + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10)) {
        if (list.length === max) throw new HttpError(400, `${what} is at most ${max} days`);
        list.push(d);
      }
      return list;
    };
    const SPAN_KEYS: Record<string, (s: ScreenTimeSpan) => string | null | undefined> = {
      app: (s) => s.bundleId, website: (s) => s.domain, page: (s) => s.page, url: (s) => s.url ? maskUrl(s.url) : null,
      window: (s) => cleanWindowTitle(s.title, s.appName), document: (s) => s.path, repo: (s) => s.repo, category: (s) => categorizeSpan(s),
    };
    const OPTIONAL = new Set(['page', 'url', 'window', 'document', 'repo', 'website']);
    return [
      tool({
        name: 'screen_time_day', title: 'Screen time for a day', scope: 'screentime:read', annotations: { readOnlyHint: true },
        description: 'One day of the Mac\'s recorded screen time: total, first and last activity (local time), categories, focus, app switches, late night, top apps and websites. With tasks:read also time per project. Idle time is never counted. A day with no recording has total 0.',
        input: z.object({ date: day }).strict(),
        run: (account, input, scopes) => {
          const result = screen.day(account, input.date);
          return { date: input.date, timeZone: result.timeZone, ...compact(result.summary ?? emptySummary(), result.timeZone),
            ...(scopes.includes('tasks:read') ? { projects: screen.projects(account, input.date).map((p) => ({ project: p.project, ...timed(p.seconds) })) } : {}) };
        },
      }),
      tool({
        name: 'screen_time_range', title: 'Screen time over a range', scope: 'screentime:read', annotations: { readOnlyHint: true },
        description: 'Screen time per recorded day from from to to (at most 92 days), and one merged summary for the range: total, categories, focus, top apps and websites.',
        input: z.object({ from: day, to: day }).strict(),
        run: (account, input) => {
          days(input.from, input.to, 92, 'A range');
          const overview = screen.overview(account, input.from, input.to).days;
          const { first: _f, last: _l, ...merged } = compact(overview.length ? mergeScreenTimeSummaries(overview.map((d) => d.summary)) : emptySummary(), null);
          return { from: input.from, to: input.to,
            days: overview.map((d) => ({ date: d.date, total: Math.round(d.summary.total), duration: formatScreenDuration(d.summary.total), focus: Math.round(d.summary.focus.seconds) })),
            ...merged };
        },
      }),
      tool({
        name: 'screen_time_breakdown', title: 'Screen time by one dimension', scope: 'screentime:read', annotations: { readOnlyHint: true },
        description: 'Totals for one dimension over a range, largest first: app (bundle id), website (domain), page (host and path), url (whole address), window (title), document (path), repo, category, or project (needs tasks:read). app narrows to one app by bundle id or name, e.g. the URLs inside one browser. At most 31 days (92 for project). Page and url are optional recorder signals; when they were not captured the list is empty with a note.',
        input: z.object({ from: day, to: day, by: z.enum(['app', 'website', 'page', 'url', 'window', 'document', 'repo', 'category', 'project']),
          app: z.string().trim().min(1).optional().describe('One app, by bundle id or name'),
          limit: z.number().int().min(1).max(200).default(25) }).strict(),
        run: (account, input, scopes) => {
          const totals = new Map<string, { key: string; label: string; bundleId?: string; seconds: number }>();
          const add = (key: string, labelText: string, seconds: number, bundleId?: string) => {
            const t = totals.get(key) ?? { key, label: labelText, ...(bundleId ? { bundleId } : {}), seconds: 0 };
            t.seconds += seconds; totals.set(key, t);
          };
          let recorded = false;
          if (input.by === 'project') {
            if (!scopes.includes('tasks:read')) throw new HttpError(403, 'The project breakdown also needs tasks:read');
            if (input.app) throw new HttpError(400, 'The app filter does not apply to projects');
            for (const d of days(input.from, input.to, 92, 'A breakdown by project')) {
              if (screen.spans(account, d)) recorded = true;
              for (const p of screen.projects(account, d)) add(p.project, p.project, p.seconds);
            }
          } else {
            const key = SPAN_KEYS[input.by]!;
            const wanted = input.app?.toLowerCase();
            for (const d of days(input.from, input.to, 31, `A breakdown by ${input.by}`)) {
              const found = screen.spans(account, d);
              if (!found) continue;
              for (const s of found.spans) {
                if (s.idle || s.end <= s.start || isIgnoredApp(s.bundleId)) continue;
                if (wanted && s.bundleId.toLowerCase() !== wanted && s.appName.toLowerCase() !== wanted) continue;
                recorded = true;
                const k = key(s);
                if (!k) continue;
                add(k, input.by === 'app' ? s.appName : input.by === 'category' ? label(k) : k, s.end - s.start, input.by === 'app' ? s.bundleId : undefined);
              }
            }
          }
          const all = [...totals.values()].sort((a, b) => b.seconds - a.seconds || a.key.localeCompare(b.key));
          const shown = all.slice(0, input.limit), rest = all.slice(input.limit);
          const note = !recorded ? 'No screen time recorded in this range'
            : !all.length && OPTIONAL.has(input.by) ? `The recorder did not capture ${input.by} for these days (an optional signal)` : undefined;
          return { from: input.from, to: input.to, by: input.by, ...(input.app ? { app: input.app } : {}),
            total: Math.round(all.reduce((sum, t) => sum + t.seconds, 0)),
            rows: shown.map((t) => ({ ...t, ...timed(t.seconds) })),
            omitted: { rows: rest.length, seconds: Math.round(rest.reduce((sum, t) => sum + t.seconds, 0)) }, ...(note ? { note } : {}) };
        },
      }),
    ];
  }

  /** A project as list_projects shows it. */
  private projectView(account: number, ctx: Context, p: WorkItemProject) {
    return {
      identifier: p.identifier, name: p.name, id: p.id, archived: !!p.archived_on,
      states: ctx.states.filter((s) => s.project_id === p.id).map((s) => ({ name: s.name, group: s.group, default: s.default })),
      labels: ctx.labels.filter((l) => l.project_id === p.id).map((l) => l.name),
      open_items: this.work.feed(account, new URLSearchParams({ project_id: p.id })).items
        .filter((i) => OPEN_GROUPS.includes(ctx.states.find((s) => s.id === i.state_id)?.group as never)).length,
    };
  }
  private shownProject(account: number, identifier: string) {
    const ctx = this.context(account);
    return { project: this.projectView(account, ctx, ctx.project(identifier)) };
  }

  private projectTools(projects: McpProjects): Tool[] {
    const identifier = z.string().trim().min(1).max(100).regex(/^#?[\p{L}\p{N}_/-]*\p{L}[\p{L}\p{N}_/-]*$/u, 'Letters, digits, _ / - and at least one letter').describe('The project identifier, the prefix of its item keys (like BTD); letters, digits, _ / -');
    const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/).describe('A colour, #RRGGBB');
    /** Today in the owner's zone: archiving ends the project's rules on this day. */
    const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: this.calendar?.timeZone() || 'UTC' }).format(new Date());
    return [
      tool({
        name: 'create_project', title: 'Create a project', scope: 'tasks:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        description: 'Creates a project with Plane\'s default states, as the web does. The identifier prefixes its work item keys and names its screen time.',
        input: z.object({ identifier, name: z.string().trim().min(1).max(200).optional(), color: color.optional() }).strict(),
        run: (account, input) => {
          const tag = input.identifier.replace(/^#/, '');
          const existing = projects.list(account).projects.find((p) => lower(p.tag) === lower(tag));
          if (existing) throw new HttpError(409, `Project ${existing.tag} already exists`);
          projects.promote(account, { tag, ...(input.name ? { name: input.name } : {}), ...(input.color ? { color: input.color } : {}) });
          return this.shownProject(account, tag);
        },
      }),
      tool({
        name: 'update_project', title: 'Update a project', scope: 'tasks:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        description: 'Changes a project: name (null clears it), colour, archived, and its identifier (renamed everywhere it is stored; item keys follow). Only the fields sent change.',
        input: z.object({ project: projectRef, identifier: identifier.optional(), name: z.string().trim().min(1).max(200).nullable().optional(), color: color.optional(),
          archived: z.boolean().optional() }).strict(),
        run: (account, input) => {
          const tag = this.context(account, true).project(input.project).identifier;
          if (input.name !== undefined || input.color || input.archived !== undefined) {
            projects.update(account, { tag, ...(input.name !== undefined ? { name: input.name } : {}), ...(input.color ? { color: input.color } : {}),
              ...(input.archived !== undefined ? { archived: input.archived, ...(input.archived ? { date: today() } : {}) } : {}) });
          }
          const to = input.identifier?.replace(/^#/, '');
          if (to && to !== tag) projects.rename(account, { tag, to });
          return this.shownProject(account, to ?? tag);
        },
      }),
    ];
  }

  private calendarWriteTools(calendar: McpCalendar): Tool[] {
    const enabled = (account: number) => calendar.calendars(account).filter((c) => c.enabled);
    const find = (account: number, ref: string) => {
      const all = enabled(account);
      const found = all.find((c) => c.id === ref.trim()) ?? all.find((c) => lower(c.name) === lower(ref));
      if (!found) throw new HttpError(404, `No calendar ${ref}. Calendars: ${all.map((c) => c.name).join(', ') || 'none'}`);
      return found;
    };
    const named = (account: number, id: string) => calendar.calendars(account).find((c) => c.id === id)?.name ?? id;
    const shown = (account: number, e: CalendarEvent) => ({ event: { id: e.id, calendar: named(account, e.calendarId), calendarId: e.calendarId, title: e.title,
      start: e.start, end: e.end, allDay: e.allDay, location: e.location, link: e.link } });
    /** "calendarId/eventId" as search returns it, or an id with the calendar named apart. */
    const target = (account: number, input: { calendar?: string; event: string }) => {
      const slash = input.event.indexOf('/');
      if (slash > 0) return { calendarId: find(account, input.event.slice(0, slash)).id, id: input.event.slice(slash + 1) };
      if (!input.calendar) throw new HttpError(400, 'Name the calendar, or pass the event as calendarId/eventId');
      return { calendarId: find(account, input.calendar).id, id: input.event };
    };
    /** allDay may be left out when start and end are given: days mean all day. */
    const times = <T extends { allDay?: boolean; start?: string; end?: string }>(v: T) =>
      v.allDay === undefined && v.start !== undefined && v.end !== undefined ? { ...v, allDay: v.start.length === 10 } : v;
    const calendarRef = z.string().trim().min(1).describe('A calendar by id or name, as list_calendars shows it');
    const eventRef = z.string().trim().min(1).describe('The event id, or calendarId/eventId as list_events and search give it');
    const fields = {
      title: z.string().trim().min(1).max(500).optional(),
      start: z.string().optional().describe('ISO time, or a day YYYY-MM-DD for an all day event'),
      end: z.string().optional().describe('ISO time, or the day after the last day for an all day event'),
      allDay: z.boolean().optional().describe('Defaults to whether start and end are days'),
      location: z.string().max(500).nullable().optional(),
      description: z.string().max(8000).nullable().optional(),
      attendees: z.array(z.object({ email: z.string(), optional: z.boolean().optional() }).strict()).max(100).optional().describe('Guests, the whole list'),
      reminders: z.array(z.number().int()).max(5).nullable().optional().describe('Minutes before; null for the calendar default'),
      addMeet: z.boolean().optional().describe('Add a Google Meet link'),
      timeZone: z.string().optional().describe('The zone the times were chosen in'),
      notify: z.boolean().optional().describe('Email the guests; on when there are guests'),
    };
    const drop = <T extends Record<string, unknown>>(v: T) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
    return [
      tool({
        name: 'list_calendars', title: 'List calendars', scope: 'calendar:read', annotations: { readOnlyHint: true },
        description: 'The owner\'s calendars shown in btd, with their ids, and whether btd can write to them (Google access owner or writer).',
        input: z.object({}).strict(),
        run: (account) => ({ calendars: enabled(account).map((c) => ({ id: c.id, name: c.name, color: c.color, primary: !!c.primary, writable: c.writable !== false })) }),
      }),
      tool({
        name: 'create_event', title: 'Create a calendar event', scope: 'calendar:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        description: 'Creates an event in Google Calendar through btd. Without a calendar it goes to the primary one, and is refused when that is hidden or read only. Timed events take ISO times; all day events take days, the end day exclusive.',
        input: z.object({ calendar: calendarRef.optional(), ...fields, title: z.string().trim().min(1).max(500), start: fields.start.unwrap(), end: fields.end.unwrap() }).strict(),
        run: async (account, input) => {
          const { calendar: ref, ...rest } = input;
          // Without a name, only the primary, and only when it is shown in btd and writable: never a shared calendar.
          const writable = enabled(account).filter((c) => c.writable !== false);
          const chosen = ref ? find(account, ref) : writable.find((c) => c.primary);
          if (!chosen) throw new HttpError(409, `No calendar named and the primary calendar is not writable in btd. Name one of: ${writable.map((c) => c.name).join(', ') || 'none'}`);
          return shown(account, await calendar.createEvent(account, { calendarId: chosen.id, ...drop(times(rest)) }));
        },
      }),
      tool({
        name: 'update_event', title: 'Update a calendar event', scope: 'calendar:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        description: 'Changes only the fields sent. start and end go together. move_to moves the event to another calendar.',
        input: z.object({ calendar: calendarRef.optional(), event: eventRef, move_to: calendarRef.optional(), ...fields }).strict(),
        run: async (account, input) => {
          const { calendar: _c, event: _e, move_to, ...rest } = input;
          const at = target(account, input);
          const patch = drop({ ...times(rest), ...(move_to ? { calendarId: find(account, move_to).id } : {}) });
          return shown(account, await calendar.updateEvent(account, at.calendarId, at.id, patch));
        },
      }),
      tool({
        name: 'delete_event', title: 'Delete a calendar event', scope: 'calendar:write', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
        description: 'Deletes an event from Google Calendar. For a repeating event, scope says one occurrence, it and the following ones, or the whole series. Guests are not emailed unless notify is true.',
        input: z.object({ calendar: calendarRef.optional(), event: eventRef, scope: z.enum(['one', 'following', 'all']).default('one'), notify: z.boolean().default(false) }).strict(),
        run: async (account, input) => {
          const at = target(account, input);
          await calendar.deleteEvent(account, at.calendarId, at.id, input.scope, input.notify);
          return { deleted: { calendar: named(account, at.calendarId), id: at.id, scope: input.scope } };
        },
      }),
    ];
  }

  /** Card 33: goals to read, notes to save, and the day's bundle for an end of day agent. */
  private homeTools(home: McpHome): Tool[] {
    return [
      tool({
        name: 'list_goals', title: 'List goals', scope: 'goals:read', annotations: { readOnlyHint: true },
        description: 'The owner\'s long term goals: pinned ones first in the owner\'s order, then the rest oldest first. Each has id, title, why, targetDate (YYYY-MM-DD), progress (0 to 100), pinned, pinOrder, archivedAt, createdAt and updatedAt.',
        input: z.object({ include_archived: z.boolean().optional().describe('Also list archived goals') }).strict(),
        run: (account, input) => home.goals(account, input.include_archived ?? false),
      }),
      tool({
        name: 'save_note', title: 'Save a note', scope: 'notes:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
        description: 'Saves a note in btd for the owner\'s day it is written in (owner\'s time zone). Answers the note: id, text, day, createdAt, updatedAt, archivedAt and convertedTo.',
        input: z.object({ text: z.string().trim().min(1).max(20_000).describe('The note') }).strict(),
        run: (account, input) => home.saveNote(account, { text: input.text }),
      }),
      tool({
        name: 'get_notes_bundle', title: 'Get the notes bundle', scope: 'notes:read', annotations: { readOnlyHint: true },
        description: 'One day for an end of day agent: the owner\'s notes of that day (time zone in timeZone), with importantMail and importantTasks. Without date, the owner\'s today.',
        input: z.object({ date: day.optional() }).strict(),
        run: (account, input, scopes) => home.bundle(account, input.date ?? null, scopes),
      }),
      tool({
        name: 'mark_important', title: 'Mark important', scope: 'importance:write', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
        description: 'Marks a mail thread (kind mail, id = thread id) or a work item (kind task, id = key like BTD-12 or its id) important or not, with a one line reason. The mark beats btd\'s rules (mail: unread from a person, or Gmail IMPORTANT from an allowed sender; tasks: urgent or high priority, or due within 3 days). important null removes the mark. Answers { kind, id, important, reason, by }.',
        input: markInput,
        run: (account, input) => home.mark(account, input),
      }),
    ];
  }

  private allowed(account: Account) { return this.tools.filter((t) => may(account, t)); }
  /** Every tool in tools/list order, whatever the caller may call. */
  catalog(): McpCatalogEntry[] {
    return this.tools.map((t) => ({ name: t.name, title: t.title, description: t.description, scope: [t.scope].flat().join(' or '),
      readOnly: t.annotations.readOnlyHint, destructive: t.annotations.destructiveHint ?? false }));
  }

  /** One JSON-RPC message in, one answer out. Notifications and client responses get 202. */
  async handle(request: Request, account: Account, read: () => Promise<unknown>): Promise<Response> {
    const headers = { 'Cache-Control': 'no-store' };
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } });
    const message = await read() as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Record<string, unknown> } | unknown[];
    const reply = (id: unknown, body: { result: unknown } | { error: { code: number; message: string } }, status = 200) =>
      Response.json({ jsonrpc: '2.0', id: id ?? null, ...body }, { status, headers });
    if (Array.isArray(message) || !message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
      return reply(null, { error: { code: -32600, message: 'Expected one JSON-RPC 2.0 message' } }, 400);
    }
    if (message.id === undefined || message.method === undefined) return new Response(null, { status: 202, headers });
    const { id, method, params = {} } = message;
    switch (method) {
      case 'initialize': {
        const asked = String(params.protocolVersion ?? '');
        return reply(id, { result: {
          protocolVersion: (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'btd', title: 'btd tasks', version: this.build.version },
          instructions: 'btd holds the owner\'s tasks as Plane-style work items in projects. Name projects by identifier and items by key (BTD-12). '
            + 'Call list_projects to learn the states and labels. Dates are whole days, YYYY-MM-DD; target_date is the due date.',
        } });
      }
      case 'ping': return reply(id, { result: {} });
      case 'tools/list':
        return reply(id, { result: { tools: this.allowed(account).map((t) => {
          const { $schema: _, ...inputSchema } = z.toJSONSchema(t.input, { io: 'input' }) as Record<string, unknown>;
          return { name: t.name, title: t.title, description: t.description, inputSchema, annotations: { title: t.title, openWorldHint: false, ...t.annotations } };
        }) } });
      case 'tools/call': {
        const name = String(params.name ?? '');
        const found = this.tools.find((t) => t.name === name);
        if (!found) { account.record?.('mcp ' + name.slice(0, 80), 404); return reply(id, { error: { code: -32602, message: `Unknown tool: ${name}` } }); }
        const failed = (text: string, status: number) => { account.record?.('mcp ' + name, status); return reply(id, { result: { content: [{ type: 'text', text }], isError: true } }); };
        if (!may(account, found)) return failed(`This token lacks ${[found.scope].flat().join(' or ')}`, 403);
        try {
          const result = await found.run(account.id, found.input.parse(params.arguments ?? {}), account.scopes) as Record<string, unknown>;
          account.record?.('mcp ' + name, 200);
          return reply(id, { result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result } });
        } catch (error) {
          if (error instanceof z.ZodError) return failed('Invalid arguments: ' + error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '), 400);
          if (error instanceof HttpError) return failed(error.message, error.status);
          console.error('btd MCP tool failed');
          return failed('btd could not do that', 500);
        }
      }
      default: return reply(id, { error: { code: -32601, message: `Method not found: ${String(method)}` } });
    }
  }
}
