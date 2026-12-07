import { z } from 'zod';
import { TOKEN_SCOPE_INFO, TOKEN_SCOPES } from './store';
import { curatedSchema } from './brief/brief';
import { actionInput, deleteInput, editInput, heartbeatInput, logInput, splitInput, startInput } from './timer';
import { createInput, idInput, labelCreate, labelUpdate, legacyCreate, legacyUpdate, stateCreate, stateUpdate, updateInput } from './workItems';
import type { BuildInfo } from '../../shared/lib/buildInfo';

/**
 * The btd REST API as OpenAPI 3.1, served at /api/openapi.json and rendered
 * by the web API Docs page. `ROUTES` lists every route app.ts serves; a test
 * reads app.ts and fails when a route is missing here.
 */
type Param = { name: string; description: string; required?: boolean; example?: string };
export type RouteDoc = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; tag: string; summary: string
  /** The scope a token needs; null for public routes, 'any' for any valid token. */
  scope: (typeof TOKEN_SCOPES)[number] | 'any' | null
  query?: Param[]; body?: Record<string, unknown>; bodyType?: string; response?: string
};

const schema = (value: z.ZodType) => {
  try { const { $schema: _s, ...rest } = z.toJSONSchema(value, { unrepresentable: 'any' }) as Record<string, unknown>; return rest; }
  catch { return { type: 'object' }; }
};
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
const day = (name = 'date'): Param => ({ name, description: 'Local day, YYYY-MM-DD', required: true, example: '2026-11-01' });

export const ROUTES: RouteDoc[] = [
  // Public
  { method: 'GET', path: '/api/version', tag: 'Server', summary: 'Server version, build number and Git revision', scope: null },
  { method: 'GET', path: '/healthz', tag: 'Server', summary: 'Health check with protocol and build', scope: null },
  { method: 'GET', path: '/api/openapi.json', tag: 'Server', summary: 'This OpenAPI document', scope: null },
  { method: 'GET', path: '/privacy', tag: 'Server', summary: 'The public privacy page, linked from the Google consent screen', scope: null, response: 'text/html' },
  { method: 'GET', path: '/api/brief/health', tag: 'Morning brief', summary: 'Whether today\'s brief has arrived, for a status tracker; always 200, `status` carries the signal', scope: null },
  { method: 'GET', path: '/api/google/callback', tag: 'Calendar', summary: 'Google OAuth redirect; shows a page to close', scope: null, response: 'text/html' },
  { method: 'GET', path: '/api/auth/status', tag: 'Auth', summary: 'Whether registration is open and where password sign-in works', scope: null },
  { method: 'POST', path: '/api/auth/register', tag: 'Auth', summary: 'Register the owner (only while the server has no account; web only)', scope: null,
    body: obj({ name: str('Account name'), password: str('At least 10 characters') }, ['name', 'password']), response: 'A 30 day web session token' },
  { method: 'POST', path: '/api/auth/login', tag: 'Auth', summary: 'Password sign-in (web only; apps and scripts use access tokens)', scope: null,
    body: obj({ username: str('Account name'), password: str('Password') }, ['username', 'password']), response: 'A 30 day web session token' },
  { method: 'POST', path: '/api/v1/user/login', tag: 'Auth', summary: 'Alias of /api/auth/login (web only)', scope: null,
    body: obj({ name: str('Account name'), password: str('Password') }, ['name', 'password']) },
  // Account
  { method: 'GET', path: '/api/auth/profile', tag: 'Auth', summary: 'The signed in account and token expiry', scope: 'any' },
  { method: 'POST', path: '/api/auth/logout', tag: 'Auth', summary: 'Revoke the token used for this request', scope: 'any' },
  { method: 'GET', path: '/api/v1/user/detail', tag: 'Auth', summary: 'Account id and name', scope: 'any' },
  { method: 'GET', path: '/api/v1/export', tag: 'Auth', summary: 'Everything this account keeps, as one zip (full access sessions only; secrets left out)', scope: 'any', response: 'application/zip' },
  // Access tokens
  { method: 'GET', path: '/api/v1/btd/tokens', tag: 'Access tokens', summary: 'List sessions and access tokens', scope: 'settings:read' },
  { method: 'GET', path: '/api/v1/btd/tokens/scopes', tag: 'Access tokens', summary: 'List token scopes and what each allows', scope: 'any' },
  { method: 'POST', path: '/api/v1/btd/tokens/create', tag: 'Access tokens', summary: 'Create a named access token; the secret is returned once', scope: 'settings:write',
    body: obj({ name: str('Shown in the token list, e.g. "MacBook" or "Raycast"'), scopes: { type: 'array', items: { enum: [...TOKEN_SCOPES] } },
      expiresInDays: { type: ['integer', 'null'], enum: [30, 90, 365, null], description: 'null never expires' } }, ['name', 'scopes']) },
  { method: 'POST', path: '/api/v1/btd/tokens/revoke', tag: 'Access tokens', summary: 'Revoke a session or access token by id', scope: 'settings:write',
    body: obj({ id: str('Token id from the list (64 hex characters)') }, ['id']) },
  // Settings
  { method: 'GET', path: '/api/v1/settings/server', tag: 'Settings', summary: 'Google Calendar, brief, redar or rakazo settings: values, where each comes from, and secrets only as their last four characters', scope: 'settings:read',
    query: [{ name: 'group', description: 'google, brief, redar or rakazo', required: true }] },
  { method: 'POST', path: '/api/v1/settings/server', tag: 'Settings', summary: 'Change Google Calendar, brief, redar or rakazo settings; null clears a saved value back to the server environment', scope: 'settings:write',
    body: obj({ group: { enum: ['google', 'brief', 'redar', 'rakazo'] }, values: { type: 'object', additionalProperties: { type: ['string', 'boolean', 'number', 'null'] } } }, ['group', 'values']) },
  { method: 'GET', path: '/api/v1/settings/notifications', tag: 'Settings', summary: 'What btd\'s apps notify about besides event reminders: work items close to due (days before the due date and the local hour; null is off) and rakazo\'s messages', scope: 'settings:read' },
  { method: 'POST', path: '/api/v1/settings/notifications', tag: 'Settings', summary: 'Change the notification settings; only the fields given change, and null turns due reminders off', scope: 'settings:write',
    body: obj({ due: { type: ['object', 'null'], properties: { days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 7 }, minItems: 1, maxItems: 3 }, hour: { type: 'integer', minimum: 0, maximum: 23 } }, required: ['days', 'hour'] }, rakazo: { type: 'boolean' } }, []) },
  { method: 'GET', path: '/api/v1/settings/redar', tag: 'Settings', summary: 'Whether redar\'s webhook is set, when redar was last asked to write, and the days a request covers: today\'s brief and yesterday\'s report', scope: 'settings:read' },
  { method: 'POST', path: '/api/v1/settings/redar/ask', tag: 'Settings', summary: 'Ask redar to write yesterday\'s screen time report and today\'s Daily Brief now, through its rakazo webhook; btd writes nothing itself. 409 without a webhook or a routine that listens, 429 within a minute of the last request, 502 when rakazo refuses', scope: 'settings:write' },
  // Work items
  { method: 'POST', path: '/api/mcp', tag: 'Work items', summary: 'The work item tools as an MCP server (Streamable HTTP, one JSON-RPC message per request, no sessions; docs/MCP.md). Write tools also need tasks:write, and tools/list shows only the tools the token may call', scope: 'tasks:read',
    body: obj({ jsonrpc: { const: '2.0' }, id: { type: ['string', 'integer'] }, method: str('initialize, ping, tools/list or tools/call'), params: { type: 'object' } }, ['jsonrpc', 'method']) },
  { method: 'GET', path: '/api/v1/work-items', tag: 'Work items', summary: 'Work items that are not archived, with the projects, states and labels to draw them', scope: 'tasks:read',
    query: [{ name: 'project_id', description: 'Only this project' }, { name: 'archived', description: '1 lists archived items instead' },
      { name: 'from', description: 'First local day, YYYY-MM-DD: keeps items due, starting or completed around the range' }, { name: 'to', description: 'Last local day, YYYY-MM-DD' },
      { name: 'since', description: 'The cursor of an earlier whole feed: only items changed after it, with removed, the ids archived or deleted since (full false). A cursor from another database or account gets the whole feed (full true). Ignored with the other filters' }] },
  { method: 'GET', path: '/api/v1/work-items/item', tag: 'Work items', summary: 'One work item with its sub-items and history', scope: 'tasks:read', query: [{ name: 'id', description: 'Work item id', required: true }] },
  { method: 'POST', path: '/api/v1/work-items/create', tag: 'Work items', summary: 'Create a work item; without a state it gets the project\'s default state', scope: 'tasks:write', body: schema(createInput) },
  { method: 'POST', path: '/api/v1/work-items/update', tag: 'Work items', summary: 'Change a work item; entering a completed state sets completed_at and leaving it clears it', scope: 'tasks:write', body: schema(updateInput) },
  { method: 'POST', path: '/api/v1/work-items/archive', tag: 'Work items', summary: 'Archive a completed or cancelled work item', scope: 'tasks:write', body: schema(idInput) },
  { method: 'POST', path: '/api/v1/work-items/restore', tag: 'Work items', summary: 'Bring an archived work item back', scope: 'tasks:write', body: schema(idInput) },
  { method: 'POST', path: '/api/v1/work-items/delete', tag: 'Work items', summary: 'Delete a work item; its key is not reused and its sub-items lose their parent', scope: 'tasks:write', body: schema(idInput) },
  { method: 'POST', path: '/api/v1/work-items/states/create', tag: 'Work items', summary: 'Add a state to a project', scope: 'tasks:write', body: schema(stateCreate) },
  { method: 'POST', path: '/api/v1/work-items/states/update', tag: 'Work items', summary: 'Rename, recolour, regroup or reorder a state, or make it the default', scope: 'tasks:write', body: schema(stateUpdate) },
  { method: 'POST', path: '/api/v1/work-items/states/delete', tag: 'Work items', summary: 'Delete a state that is not the default and holds no work items', scope: 'tasks:write', body: schema(idInput) },
  { method: 'POST', path: '/api/v1/work-items/labels/create', tag: 'Work items', summary: 'Add a label to a project', scope: 'tasks:write', body: schema(labelCreate) },
  { method: 'POST', path: '/api/v1/work-items/labels/update', tag: 'Work items', summary: 'Rename, recolour, reorder or reparent a label', scope: 'tasks:write', body: schema(labelUpdate) },
  { method: 'POST', path: '/api/v1/work-items/labels/delete', tag: 'Work items', summary: 'Delete a label; it leaves every work item', scope: 'tasks:write', body: schema(idInput) },
  // The Plane-mirror routes, kept for the SwiftUI apps and the old web client
  { method: 'GET', path: '/api/v1/plane/items', tag: 'Work items (older shape)', summary: 'Open work items in the older shape, or with from and to those due, starting or finished in those days', scope: 'tasks:read',
    query: [{ name: 'from', description: 'First local day, YYYY-MM-DD' }, { name: 'to', description: 'Last local day, YYYY-MM-DD' }] },
  { method: 'POST', path: '/api/v1/plane/item/create', tag: 'Work items (older shape)', summary: 'Create a work item, older shape', scope: 'tasks:write', body: schema(legacyCreate) },
  { method: 'POST', path: '/api/v1/plane/item/update', tag: 'Work items (older shape)', summary: 'Change a work item, older shape; done moves it to the first completed state or back to the default open state', scope: 'tasks:write', body: schema(legacyUpdate) },
  { method: 'GET', path: '/api/v1/events', tag: 'Server', summary: 'Server-sent events: "dirty" whenever work items or projects change', scope: 'any', response: 'text/event-stream' },
  // Project timer
  { method: 'GET', path: '/api/v1/btd/timer/state', tag: 'Project timer', summary: 'The running timer, if any', scope: 'tasks:read' },
  { method: 'GET', path: '/api/v1/btd/timer/history', tag: 'Project timer', summary: 'Past sessions, newest first', scope: 'tasks:read', query: [{ name: 'cursor', description: 'Page cursor' }] },
  { method: 'GET', path: '/api/v1/btd/timer/session', tag: 'Project timer', summary: 'One session', scope: 'tasks:read', query: [{ name: 'id', description: 'Session id', required: true }] },
  { method: 'POST', path: '/api/v1/btd/timer/start', tag: 'Project timer', summary: 'Start a timer on a project, optionally naming a work item; the same project and item on the same local day continues that day\'s session', scope: 'tasks:write',
    body: schema(startInput) },
  { method: 'POST', path: '/api/v1/btd/timer/heartbeat', tag: 'Project timer', summary: 'Keep the running timer leased to this device', scope: 'tasks:write', body: schema(heartbeatInput) },
  { method: 'POST', path: '/api/v1/btd/timer/pause', tag: 'Project timer', summary: 'Pause', scope: 'tasks:write', body: schema(actionInput) },
  { method: 'POST', path: '/api/v1/btd/timer/resume', tag: 'Project timer', summary: 'Resume', scope: 'tasks:write', body: schema(actionInput) },
  { method: 'POST', path: '/api/v1/btd/timer/stop', tag: 'Project timer', summary: 'Stop and record the session', scope: 'tasks:write', body: schema(actionInput) },
  { method: 'POST', path: '/api/v1/btd/timer/edit', tag: 'Project timer', summary: 'Edit a recorded session', scope: 'tasks:write', body: schema(editInput) },
  { method: 'POST', path: '/api/v1/btd/timer/split', tag: 'Project timer', summary: 'Split a recorded session', scope: 'tasks:write', body: schema(splitInput) },
  { method: 'POST', path: '/api/v1/btd/timer/delete', tag: 'Project timer', summary: 'Delete a recorded session', scope: 'tasks:write', body: schema(deleteInput) },
  { method: 'POST', path: '/api/v1/btd/timer/log', tag: 'Project timer', summary: 'Record finished work on a project as a stopped session; it may not overlap other sessions', scope: 'tasks:write', body: schema(logInput) },
  // Projects
  { method: 'GET', path: '/api/v1/btd/projects', tag: 'Projects', summary: 'Projects and their rules; every project write returns this', scope: 'tasks:read' },
  { method: 'POST', path: '/api/v1/btd/projects/promote', tag: 'Projects', summary: 'Add a project: it holds work items and collects time', scope: 'tasks:write',
    body: obj({ tag: str('Short tag'), color: str('#RRGGBB; a default is chosen when left out'), name: str('Display name') }, ['tag']) },
  { method: 'POST', path: '/api/v1/btd/projects/update', tag: 'Projects', summary: 'Change a project\'s color or name, or archive it (its rules end on that day) or unarchive it', scope: 'tasks:write',
    body: obj({ tag: str('Project tag'), color: str('#RRGGBB'), name: { type: ['string', 'null'] }, archived: { type: 'boolean' }, date: str('Local day, YYYY-MM-DD; required to archive') }, ['tag']) },
  { method: 'POST', path: '/api/v1/btd/projects/demote', tag: 'Projects', summary: 'Remove a project and its rules', scope: 'tasks:write', body: obj({ tag: str('Project tag') }, ['tag']) },
  { method: 'POST', path: '/api/v1/btd/projects/rename', tag: 'Projects', summary: 'Rename a project\'s tag on its rules, periods and timer sessions', scope: 'tasks:write',
    body: obj({ tag: str('Current project tag'), to: str('New tag') }, ['tag', 'to']) },
  { method: 'GET', path: '/api/v1/btd/projects/suggestions', tag: 'Projects', summary: 'Rules proposed from three or more hand assignments of the same matcher in the last 60 days (also needs screentime:read)', scope: 'tasks:read',
    query: [day('today')] },
  { method: 'POST', path: '/api/v1/btd/projects/suggestions/dismiss', tag: 'Projects', summary: 'Stop proposing a suggestion', scope: 'tasks:write',
    body: obj({ kind: { enum: ['app', 'title', 'site', 'repo', 'path'] }, pattern: str('Pattern'), project: str('Project tag') }, ['kind', 'pattern', 'project']) },
  { method: 'POST', path: '/api/v1/btd/projects/rules/create', tag: 'Projects', summary: 'Add a rule that sends matching screen time to a project', scope: 'tasks:write',
    body: obj({ id: str('Optional client UUID, so a retry is not duplicated'), kind: { enum: ['app', 'title', 'site', 'repo', 'path'] },
      pattern: str('Bundle id or app name; title text; host or host/path; git remote prefix; or file path prefix. Case-insensitive, no regex'),
      project: str('Project tag'), from: str('First local day, YYYY-MM-DD'), to: { type: ['string', 'null'], description: 'Last local day, or null' },
      countsWhileIdle: { type: 'boolean' } }, ['kind', 'pattern', 'project', 'from']) },
  { method: 'POST', path: '/api/v1/btd/projects/rules/update', tag: 'Projects', summary: 'Change a rule; set `to` to turn it off from a day while keeping past days', scope: 'tasks:write',
    body: obj({ id: str('Rule id'), kind: { enum: ['app', 'title', 'site', 'repo', 'path'] }, pattern: str('Pattern'), project: str('Project tag'), from: str('YYYY-MM-DD'),
      to: { type: ['string', 'null'] }, countsWhileIdle: { type: 'boolean' } }, ['id']) },
  { method: 'POST', path: '/api/v1/btd/projects/rules/delete', tag: 'Projects', summary: 'Delete a rule, including from past days', scope: 'tasks:write', body: obj({ id: str('Rule id') }, ['id']) },
  { method: 'POST', path: '/api/v1/btd/projects/rules/copy', tag: 'Projects', summary: 'Copy one project\'s matchers to another from a start day', scope: 'tasks:write',
    body: obj({ from: str('Source project'), to: str('Target project'), start: str('First local day, YYYY-MM-DD') }, ['from', 'to', 'start']) },
  { method: 'POST', path: '/api/v1/btd/projects/periods/create', tag: 'Projects', summary: 'Assign a range by hand to a project, or to none (clears automatic attribution)', scope: 'tasks:write',
    body: obj({ id: str('Optional client UUID'), start: { type: 'number', description: 'Unix seconds' }, end: { type: 'number', description: 'Unix seconds' },
      project: { type: ['string', 'null'] } }, ['start', 'end', 'project']) },
  { method: 'GET', path: '/api/v1/btd/projects/periods', tag: 'Projects', summary: 'Periods assigned by hand that overlap a range (at most 92 days)', scope: 'tasks:read',
    query: [{ name: 'from', description: 'Unix seconds', required: true }, { name: 'to', description: 'Unix seconds', required: true }] },
  { method: 'POST', path: '/api/v1/btd/projects/periods/delete', tag: 'Projects', summary: 'Remove a period assigned by hand', scope: 'tasks:write', body: obj({ id: str('Period id') }, ['id']) },
  { method: 'GET', path: '/api/v1/btd/projects/day', tag: 'Projects', summary: 'One day attributed: spans, periods, pieces with project, work item, source and reason, and totals (also needs screentime:read)', scope: 'tasks:read',
    query: [day(), { name: 'timeZone', description: 'IANA zone; needed when nothing was recorded that day', example: 'America/New_York' }] },
  { method: 'GET', path: '/api/v1/btd/projects/totals', tag: 'Projects', summary: 'Project and work item totals per day and for the range, each second once (also needs screentime:read)', scope: 'tasks:read',
    query: [day('from'), day('to'), { name: 'timeZone', description: 'IANA zone', required: true, example: 'America/New_York' }] },
  // Screen time
  { method: 'GET', path: '/api/v1/screen-time/devices', tag: 'Screen time', summary: 'Macs that upload screen time', scope: 'screentime:read' },
  { method: 'GET', path: '/api/v1/screen-time/day', tag: 'Screen time', summary: 'One day: summary, spans, time blocks and insights', scope: 'screentime:read', query: [day()] },
  { method: 'GET', path: '/api/v1/screen-time/overview', tag: 'Screen time', summary: 'Daily summaries for a range', scope: 'screentime:read', query: [day('from'), day('to')] },
  { method: 'GET', path: '/api/v1/screen-time/report', tag: 'Screen time', summary: 'The day report: computed from the recorded day, with `page`, the address of the report redar published for it (null when none)', scope: 'screentime:read', query: [day()] },
  { method: 'GET', path: '/api/v1/screen-time/report/facts', tag: 'Screen time', summary: 'What a report writer reads for one day: the computed report, and per period the top apps, sites, window titles and categories. `finished` is false until the recorded day has ended', scope: 'screentime:read', query: [day()] },
  { method: 'GET', path: '/api/v1/screen-time/reports', tag: 'Screen time', summary: 'Stored reports for a range, as saved', scope: 'screentime:read', query: [day('from'), day('to')] },
  { method: 'POST', path: '/api/v1/screen-time/days', tag: 'Screen time', summary: 'Upload one whole recorded day (replaces that device and day)', scope: 'screentime:write',
    body: obj({ deviceId: str('Stable device id'), deviceName: str('Device name'), trackerVersion: str('Recorder version'), date: str('YYYY-MM-DD'),
      timeZone: str('IANA zone'), dayStart: { type: 'integer' }, dayEnd: { type: 'integer' }, spans: { type: 'array', items: { type: 'object' } } },
      ['deviceId', 'deviceName', 'trackerVersion', 'date', 'timeZone', 'dayStart', 'dayEnd', 'spans']) },
  { method: 'GET', path: '/api/v1/screen-time/settings', tag: 'Screen time', summary: 'Recorder settings (also readable with the recorder scope)', scope: 'settings:read' },
  { method: 'POST', path: '/api/v1/screen-time/settings', tag: 'Screen time', summary: 'Change recorder settings', scope: 'settings:write',
    body: obj({ idleMinutes: { type: 'integer' }, recordTitles: { type: 'boolean' }, recordWebsites: { type: 'boolean' }, excludedApps: { type: 'array', items: { type: 'string' } },
      dailyGoalMinutes: { type: ['integer', 'null'] }, focusGoalMinutes: { type: ['integer', 'null'] }, syncIntervalMinutes: { type: 'integer' },
      recording: { type: ['boolean', 'null'] }, recordPagePaths: { type: 'boolean' }, recordObsidianNotes: { type: 'boolean' }, findOpenDocuments: { type: 'boolean' },
      matchGitRepos: { type: 'boolean' }, recordFullURLs: { type: 'boolean' }, recordFocusedElement: { type: 'boolean' } }) },
  { method: 'GET', path: '/api/v1/screen-time/icons/known', tag: 'Screen time', summary: 'Bundle ids that already have an icon', scope: 'screentime:read' },
  { method: 'POST', path: '/api/v1/screen-time/icons', tag: 'Screen time', summary: 'Upload app icons as base64 PNG by bundle id', scope: 'screentime:write', body: { type: 'object', additionalProperties: { type: 'string' } } },
  { method: 'POST', path: '/api/v1/screen-time/icons/get', tag: 'Screen time', summary: 'App icons as base64 PNG', scope: 'screentime:read',
    body: obj({ bundleIds: { type: 'array', items: { type: 'string' }, maxItems: 100 } }, ['bundleIds']) },
  // Morning brief
  { method: 'GET', path: '/api/v1/brief', tag: 'Morning brief', summary: 'One day\'s brief (null when none), the address of its page, and the newest day that has one', scope: 'brief:read', query: [day()] },
  { method: 'POST', path: '/api/v1/brief', tag: 'Morning brief', summary: 'Save a day\'s brief, replacing that day\'s: the one-line summary and today\'s weather are required, `page` is the published brief\'s address', scope: 'brief:write', body: schema(curatedSchema.extend({ date: z.string(), page: z.string().optional() })),
    response: 'The stored brief' },
  { method: 'GET', path: '/api/v1/brief/days', tag: 'Morning brief', summary: 'Weather and mood line per day; the two days after the newest brief are forecasts', scope: 'brief:read', query: [day('from'), day('to')] },
  // Pages
  { method: 'POST', path: '/api/v1/pages', tag: 'Pages', summary: 'Link a day to a page published for it (the Daily Brief or the screen time report), replacing that day\'s page of the same kind; a null url removes it', scope: 'pages:write',
    body: obj({ date: str('YYYY-MM-DD'), kind: { enum: ['brief', 'screen-report'] }, url: { type: ['string', 'null'], description: 'An https address on the owner\'s pages site' } }, ['date', 'kind', 'url']) },
  // Calendar
  { method: 'GET', path: '/api/v1/search', tag: 'Search', summary: 'One search over btd\'s work items (tasks:read) and cached calendar events (calendar:read): kind, ref, title, snippet and day; title matches first, then nearest to today. Needs tasks:read or calendar:read; results follow the token\'s scopes', scope: 'tasks:read',
    query: [{ name: 'q', description: 'What to look for', required: true }, { name: 'kinds', description: 'Comma list of work_item, event', example: 'work_item,event' }, { name: 'limit', description: '1 to 100, default 20', example: '20' }] },
  { method: 'GET', path: '/api/v1/calendar/days', tag: 'Calendar', summary: 'Per day: tasks due and done, events, weather, mood, screen time, score and the addresses of the day\'s brief and report pages (up to 62 days); sections follow the token\'s scopes', scope: 'calendar:read',
    query: [day('from'), day('to'), { name: 'timeZone', description: 'IANA zone for local days; defaults to the brief time zone', example: 'America/New_York' }] },
  { method: 'GET', path: '/api/v1/calendar/events', tag: 'Calendar', summary: 'Google Calendar events from enabled calendars, overlapping a range of local days', scope: 'calendar:read', query: [day('from'), day('to')] },
  { method: 'POST', path: '/api/v1/calendar/events', tag: 'Calendar', summary: 'Create a Google Calendar event. All day: start and end are days, end the day after the last; else ISO times', scope: 'calendar:write',
    body: obj({ calendarId: str('Calendar id'), title: str('Title'), allDay: { type: 'boolean' }, start: str('YYYY-MM-DD or an ISO time'), end: str('YYYY-MM-DD or an ISO time'),
      location: { type: 'string', nullable: true }, description: { type: 'string', nullable: true },
      kind: { enum: ['event', 'focusTime', 'outOfOffice', 'workingLocation'], description: 'On create only; focus time and out of office are timed' },
      attendees: { type: 'array', items: obj({ email: str('Address'), optional: { type: 'boolean' }, resource: { type: 'boolean', description: 'A room' } }, ['email']), description: 'The whole guest list' },
      addMeet: { type: 'boolean', description: 'Add a Google Meet link' }, timeZone: str('IANA zone the times were chosen in'),
      autoDecline: obj({ mode: { enum: ['all', 'new', 'none'] }, message: { type: 'string', nullable: true } }, ['mode']),
      workingLocation: obj({ type: { enum: ['home', 'office', 'custom'] }, label: { type: 'string', nullable: true } }, ['type']),
      notify: { type: 'boolean', description: 'Email the guests; on when there are guests' } }, ['calendarId', 'allDay', 'start', 'end']), response: 'The event' },
  { method: 'PATCH', path: '/api/v1/calendar/events/{calendarId}/{eventId}', tag: 'Calendar', summary: 'Change an event: only the fields sent. allDay, start and end go together; a new calendarId moves it', scope: 'calendar:write',
    body: obj({ calendarId: str('Move to this calendar'), title: str('Title'), allDay: { type: 'boolean' }, start: str('YYYY-MM-DD or an ISO time'), end: str('YYYY-MM-DD or an ISO time'),
      location: { type: 'string', nullable: true }, description: { type: 'string', nullable: true },
      attendees: { type: 'array', items: obj({ email: str('Address'), optional: { type: 'boolean' }, resource: { type: 'boolean', description: 'A room' } }, ['email']), description: 'The whole guest list' },
      addMeet: { type: 'boolean', description: 'Add a Google Meet link' }, timeZone: str('IANA zone the times were chosen in'),
      autoDecline: obj({ mode: { enum: ['all', 'new', 'none'] }, message: { type: 'string', nullable: true } }, ['mode']),
      workingLocation: obj({ type: { enum: ['home', 'office', 'custom'] }, label: { type: 'string', nullable: true } }, ['type']),
      notify: { type: 'boolean', description: 'Email the guests; on when there are guests' } }), response: 'The event' },
  { method: 'DELETE', path: '/api/v1/calendar/events/{calendarId}/{eventId}', tag: 'Calendar', summary: 'Delete an event from Google Calendar', scope: 'calendar:write',
    query: [{ name: 'scope', description: 'For a repeating event: one (default), following or all' }] },
  { method: 'POST', path: '/api/v1/calendar/calendars', tag: 'Calendar', summary: 'Create a Google calendar the owner owns, shown in btd at once', scope: 'calendar:write',
    body: obj({ name: str('Name'), timeZone: str('IANA zone'), color: str('#rrggbb, also set in Google') }, ['name']), response: 'The new calendar id and the Google status' },
  { method: 'GET', path: '/api/v1/calendar/search', tag: 'Calendar', summary: 'Search Google Calendar itself, two years either side of today: titles, descriptions, places and guests', scope: 'calendar:read',
    query: [{ name: 'q', description: 'What to look for', required: true }] },
  { method: 'GET', path: '/api/v1/calendar/freebusy', tag: 'Calendar', summary: 'When guests and rooms are busy between two instants (Google free/busy), per address', scope: 'calendar:read',
    query: [{ name: 'from', description: 'ISO time', required: true }, { name: 'to', description: 'ISO time, at most 62 days later', required: true }, { name: 'emails', description: 'Comma-separated addresses, up to 50', required: true }] },
  { method: 'GET', path: '/api/v1/calendar/rooms', tag: 'Calendar', summary: "The Workspace's bookable rooms; available is false without the rooms permission or a Workspace account", scope: 'calendar:read' },
  { method: 'GET', path: '/api/v1/calendar/tasks', tag: 'Calendar', summary: 'Google Tasks, open and done, with their lists; available is false until Google grants Tasks', scope: 'calendar:read' },
  { method: 'POST', path: '/api/v1/calendar/tasks', tag: 'Calendar', summary: 'Add a Google Task, due on a day or undated, to a list (the first when none is named)', scope: 'calendar:write',
    body: obj({ listId: str('Task list id'), title: str('Title'), notes: { type: 'string', nullable: true }, due: { type: 'string', nullable: true, description: 'YYYY-MM-DD' } }, ['title']), response: 'The task' },
  { method: 'PATCH', path: '/api/v1/calendar/tasks/{listId}/{taskId}', tag: 'Calendar', summary: 'Change a Google Task: only the fields sent. done completes or reopens it; a new listId moves it', scope: 'calendar:write',
    body: obj({ listId: str('Move to this list'), title: str('Title'), notes: { type: 'string', nullable: true }, due: { type: 'string', nullable: true }, done: { type: 'boolean' } }, []), response: 'The task' },
  { method: 'DELETE', path: '/api/v1/calendar/tasks/{listId}/{taskId}', tag: 'Calendar', summary: 'Delete a Google Task', scope: 'calendar:write' },
  { method: 'GET', path: '/api/v1/calendar/booking-links', tag: 'Calendar', summary: 'Booking links, and bookings made through them from a week ago on', scope: 'calendar:read' },
  { method: 'POST', path: '/api/v1/calendar/booking-links', tag: 'Calendar', summary: 'Make a booking link: lengths, weekly hours (seven lists of ["09:00","17:00"] windows, Sunday first), buffer, notice and how many days ahead', scope: 'calendar:write',
    body: obj({ slug: str('3 to 60 letters, numbers and dashes; random when left out'), title: str('Title'), description: { type: 'string', nullable: true }, host: { type: 'string', nullable: true },
      durations: { type: 'array', items: { type: 'integer' } }, timeZone: str('IANA zone'), hours: { type: 'array' }, buffer: { type: 'integer' }, notice: { type: 'integer', description: 'Minutes' },
      horizon: { type: 'integer', description: 'Days ahead' }, dailyLimit: { type: 'integer', nullable: true }, calendarId: str('Where bookings go'), addMeet: { type: 'boolean' }, enabled: { type: 'boolean' },
      approve: { type: 'boolean', description: 'Requests wait for approval before they reach the calendar' } }, ['title', 'timeZone', 'calendarId']), response: 'The link' },
  { method: 'PATCH', path: '/api/v1/calendar/booking-links/{linkId}', tag: 'Calendar', summary: 'Change a booking link: only the fields sent', scope: 'calendar:write', response: 'The link' },
  { method: 'DELETE', path: '/api/v1/calendar/booking-links/{linkId}', tag: 'Calendar', summary: 'Delete a booking link; its address stops working', scope: 'calendar:write' },
  { method: 'POST', path: '/api/v1/calendar/bookings/{bookingId}/approve', tag: 'Calendar', summary: 'Approve a booking request on a link that asks for approval: the event goes on the calendar and Google invites the guest', scope: 'calendar:write' },
  { method: 'POST', path: '/api/v1/calendar/bookings/{bookingId}/decline', tag: 'Calendar', summary: 'Decline a booking request; its time is open again. No email is sent', scope: 'calendar:write' },
  { method: 'GET', path: '/api/v1/calendar/openings', tag: 'Calendar', summary: "The owner's open times, to share: a link's rules, or nine to five on weekdays", scope: 'calendar:read',
    query: [{ name: 'link', description: 'Booking link id' }, { name: 'minutes', description: 'Length' }, { name: 'from', description: 'YYYY-MM-DD' }, { name: 'to', description: 'YYYY-MM-DD' }, { name: 'timeZone', description: 'Without a link' }] },
  { method: 'GET', path: '/api/public/book/{slug}', tag: 'Calendar', summary: "A booking link's title, lengths and open times; nothing about the owner's events", scope: null,
    query: [{ name: 'minutes', description: 'One of the offered lengths' }, { name: 'from', description: 'YYYY-MM-DD' }, { name: 'to', description: 'YYYY-MM-DD' }] },
  { method: 'POST', path: '/api/public/book/{slug}', tag: 'Calendar', summary: 'Book an open time; the event goes on the owner\'s calendar with the visitor as guest', scope: null,
    body: obj({ start: str('ISO time, one of the open times'), minutes: { type: 'integer' }, name: str('Name'), email: str('Email'), note: { type: 'string', nullable: true } }, ['start', 'minutes', 'name', 'email']) },
  { method: 'GET', path: '/api/public/booking/{token}', tag: 'Calendar', summary: "A guest's booking, by the secret in its address: when, its status and whether it can still change", scope: null },
  { method: 'POST', path: '/api/public/booking/{token}', tag: 'Calendar', summary: 'The guest cancels the booking, or moves it to another open time; Google emails the change', scope: null,
    body: obj({ action: str('cancel or reschedule'), start: str('ISO time, for reschedule'), reason: { type: 'string', nullable: true } }, ['action']) },
  { method: 'GET', path: '/api/v1/google/status', tag: 'Calendar', summary: 'Whether Google Calendar is set up and connected, and its calendars', scope: 'settings:read' },
  { method: 'POST', path: '/api/v1/google/reminders', tag: 'Calendar', summary: "How btd notifies before timed events: minutes before every event (null turns reminders off), or google: true for each event's own Google reminders", scope: 'settings:write',
    body: obj({ minutes: { type: 'integer', nullable: true }, google: { type: 'boolean' } }, []) },
  { method: 'POST', path: '/api/v1/google/connect', tag: 'Calendar', summary: 'A Google consent URL to open in a browser', scope: 'settings:write' },
  { method: 'POST', path: '/api/v1/google/calendars', tag: 'Calendar', summary: 'Show or hide one calendar, or set the colour btd shows it in (null goes back to Google\'s)', scope: 'settings:write',
    body: obj({ id: str('Calendar id'), enabled: { type: 'boolean' }, color: { type: 'string', nullable: true, description: 'A #rrggbb colour; null uses Google\'s' } }, ['id']) },
  { method: 'POST', path: '/api/v1/google/sync', tag: 'Calendar', summary: 'Refresh calendars and events now', scope: 'settings:write' },
  { method: 'POST', path: '/api/v1/google/disconnect', tag: 'Calendar', summary: 'Revoke Google access and remove cached events', scope: 'settings:write' },
  // Agents: the owner's rakazo, framed by the Agents tab (server/src/rakazo). Rakazo's own API is not btd's.
  { method: 'GET', path: '/api/v1/agents/rakazo', tag: 'Agents', summary: 'The rakazo instance the Agents tab frames: the front\'s address, whether the instance answers, its web build and the release btd\'s skin was checked against', scope: 'agents:read' },
];

export function openApiDocument(build: BuildInfo, server = '/') {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of ROUTES) {
    const security = route.scope === null ? [] : [{ bearer: [] }];
    const scopeNote = route.scope === null ? 'Public.' : route.scope === 'any' ? 'Any valid token.' : `Needs \`${route.scope}\`.`;
    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = {
      tags: [route.tag], summary: route.summary, description: scopeNote, security, 'x-btd-scope': route.scope,
      parameters: [
        ...(route.path.includes('{id}') ? [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }] : []),
        ...(route.path.includes('{listId}') ? [{ name: 'listId', in: 'path', required: true, schema: { type: 'string' } }, { name: 'taskId', in: 'path', required: true, schema: { type: 'string' } }] : []),
        ...(route.path.includes('{linkId}') ? [{ name: 'linkId', in: 'path', required: true, schema: { type: 'string' } }] : []),
        ...(route.path.includes('{bookingId}') ? [{ name: 'bookingId', in: 'path', required: true, schema: { type: 'string' } }] : []),
        ...(route.path.includes('{token}') ? [{ name: 'token', in: 'path', required: true, schema: { type: 'string' } }] : []),
        ...(route.path.includes('{slug}') ? [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }] : []),
        ...(route.path.includes('{calendarId}') ? [{ name: 'calendarId', in: 'path', required: true, schema: { type: 'string' } }, { name: 'eventId', in: 'path', required: true, schema: { type: 'string' } }] : []),
        ...(route.query ?? []).map((p) => ({ name: p.name, in: 'query', required: !!p.required, description: p.description, schema: { type: 'string' }, ...(p.example ? { example: p.example } : {}) })),
      ],
      ...(route.body || route.bodyType ? { requestBody: { required: true, content: { [route.bodyType ?? 'application/json']: { schema: route.body ?? { type: 'string', format: 'binary' } } } } } : {}),
      responses: {
        200: { description: route.response ?? 'JSON', content: { [route.response?.includes('/') ? route.response : 'application/json']: {} } },
        ...(route.scope === null ? {} : { 401: { description: 'Missing, expired or revoked token' }, 403: { description: 'The token lacks this scope' } }),
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'btd API', version: build.version, description: 'Tasks and screen time. Authenticate with `Authorization: Bearer <token>` using an access token created in Settings → Security & API.' },
    servers: [{ url: server }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'An access token from Settings → Security & API' } },
      'x-btd-scopes': Object.entries(TOKEN_SCOPE_INFO).map(([name, description]) => ({ name, description })),
    },
    paths,
  };
}
