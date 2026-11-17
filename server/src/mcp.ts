import { z } from 'zod';
import { PRIORITIES, STATE_GROUPS, type Label, type State, type WorkItem, type WorkItemFeed, type WorkItemProject } from '@btd/shared/work-items';
import type { BuildInfo } from '../../shared/lib/buildInfo';
import { HttpError } from './contract';
import type { WorkItems } from './workItems';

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

type Account = { id: number; scopes: string[] };
type Scope = 'tasks:read' | 'tasks:write';
type Tool<S extends z.ZodType = z.ZodType> = {
  name: string; title: string; description: string; scope: Scope; input: S;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
  run: (account: number, input: z.output<S>) => unknown;
};
const tool = <S extends z.ZodType>(t: Tool<S>) => t as unknown as Tool;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('A day, YYYY-MM-DD');
const itemRef = z.string().trim().min(1).describe('The work item key, like BTD-12, or its id');
const projectRef = z.string().trim().min(1).describe('The project identifier (like BTD), its name or its id');
const stateRef = z.string().trim().min(1).describe('A state name in the project (like "In Progress"), or a group: backlog, unstarted, started, completed, cancelled');
const OPEN_GROUPS = ['backlog', 'unstarted', 'started'] as const;
const PRIORITY_RANK = Object.fromEntries(PRIORITIES.map((p, i) => [p, i]));
const lower = (s: string) => s.trim().toLowerCase();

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
  constructor(private readonly work: WorkItems, private readonly build: BuildInfo) {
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
          return { projects: ctx.projects.filter((p) => input.include_archived || !p.archived_on).map((p) => ({
            identifier: p.identifier, name: p.name, id: p.id, archived: !!p.archived_on,
            states: ctx.states.filter((s) => s.project_id === p.id).map((s) => ({ name: s.name, group: s.group, default: s.default })),
            labels: ctx.labels.filter((l) => l.project_id === p.id).map((l) => l.name),
            open_items: work.feed(account, new URLSearchParams({ project_id: p.id })).items
              .filter((i) => OPEN_GROUPS.includes(ctx.states.find((s) => s.id === i.state_id)?.group as never)).length,
          })) };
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
    ];
  }

  private allowed(account: Account) { return this.tools.filter((t) => account.scopes.includes(t.scope)); }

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
        if (!found) return reply(id, { error: { code: -32602, message: `Unknown tool: ${name}` } });
        const failed = (text: string) => reply(id, { result: { content: [{ type: 'text', text }], isError: true } });
        if (!account.scopes.includes(found.scope)) return failed(`This token lacks ${found.scope}`);
        try {
          const result = found.run(account.id, found.input.parse(params.arguments ?? {})) as Record<string, unknown>;
          return reply(id, { result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result } });
        } catch (error) {
          if (error instanceof z.ZodError) return failed('Invalid arguments: ' + error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
          if (error instanceof HttpError) return failed(error.message);
          console.error('btd MCP tool failed');
          return failed('btd could not do that');
        }
      }
      default: return reply(id, { error: { code: -32601, message: `Method not found: ${String(method)}` } });
    }
  }
}
