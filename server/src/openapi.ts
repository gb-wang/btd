import { z } from 'zod';
import { createInput, linkInput, taskInput, updateInput } from './contract';
import { TOKEN_SCOPE_INFO, TOKEN_SCOPES } from './store';
import { curatedSchema } from './brief/brief';
import { actionInput, deleteInput, editInput, heartbeatInput, logInput, splitInput, startInput } from './timer';
import type { BuildInfo } from '../../shared/lib/buildInfo';

/**
 * The btd REST API as OpenAPI 3.1, served at /api/openapi.json and rendered
 * by the web API Docs page. `ROUTES` lists every route app.ts serves; a test
 * reads app.ts and fails when a route is missing here.
 */
type Param = { name: string; description: string; required?: boolean; example?: string };
export type RouteDoc = {
  method: 'GET' | 'POST'; path: string; tag: string; summary: string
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
  { method: 'GET', path: '/api/brief/health', tag: 'Morning brief', summary: 'Brief component status for a status tracker; always 200, `status` carries the signal', scope: null },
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
  // Access tokens
  { method: 'GET', path: '/api/v1/btd/tokens', tag: 'Access tokens', summary: 'List sessions and access tokens', scope: 'settings:read' },
  { method: 'GET', path: '/api/v1/btd/tokens/scopes', tag: 'Access tokens', summary: 'List token scopes and what each allows', scope: 'any' },
  { method: 'POST', path: '/api/v1/btd/tokens/create', tag: 'Access tokens', summary: 'Create a named access token; the secret is returned once', scope: 'settings:write',
    body: obj({ name: str('Shown in the token list, e.g. "MacBook" or "Raycast"'), scopes: { type: 'array', items: { enum: [...TOKEN_SCOPES] } },
      expiresInDays: { type: ['integer', 'null'], enum: [30, 90, 365, null], description: 'null never expires' } }, ['name', 'scopes']) },
  { method: 'POST', path: '/api/v1/btd/tokens/revoke', tag: 'Access tokens', summary: 'Revoke a session or access token by id', scope: 'settings:write',
    body: obj({ id: str('Token id from the list (64 hex characters)') }, ['id']) },
  // Settings
  { method: 'GET', path: '/api/v1/settings/ai-key', tag: 'Settings', summary: 'Whether an AI key is set and for which provider; the key itself is never returned', scope: 'settings:read' },
  { method: 'POST', path: '/api/v1/settings/ai-key', tag: 'Settings', summary: 'Set the Anthropic or OpenRouter key for daily AI reports (Claude Haiku 5.5 either way)', scope: 'settings:write',
    body: obj({ provider: { enum: ['anthropic', 'openrouter'], description: 'Optional; read from the key prefix when left out' }, apiKey: str('sk-ant-… or sk-or-…') }, ['apiKey']) },
  { method: 'GET', path: '/api/v1/settings/server', tag: 'Settings', summary: 'Google Calendar or morning brief settings: values, where each comes from, and secrets only as their last four characters', scope: 'settings:read',
    query: [{ name: 'group', description: 'google or brief', required: true }] },
  { method: 'POST', path: '/api/v1/settings/server', tag: 'Settings', summary: 'Change Google Calendar or morning brief settings; null clears a saved value back to the server environment', scope: 'settings:write',
    body: obj({ group: { enum: ['google', 'brief'] }, values: { type: 'object', additionalProperties: { type: ['string', 'boolean', 'number', 'null'] } } }, ['group', 'values']) },
  { method: 'POST', path: '/api/v1/settings/ai-key/clear', tag: 'Settings', summary: 'Remove the stored AI key', scope: 'settings:write' },
  // Tasks
  { method: 'GET', path: '/api/v1/btd/tasks', tag: 'Tasks', summary: 'Bootstrap: every task, paged by id', scope: 'tasks:read',
    query: [{ name: 'afterId', description: 'Last task id from the previous page' }, { name: 'limit', description: '1 to 500, default 500' }] },
  { method: 'POST', path: '/api/v1/btd/changes', tag: 'Tasks', summary: 'Changes after a cursor', scope: 'tasks:read',
    body: obj({ cursor: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 500 } }) },
  { method: 'GET', path: '/api/v1/btd/task', tag: 'Tasks', summary: 'One task by portable id', scope: 'tasks:read',
    query: [{ name: 'portableId', description: 'Task UUID', required: true }] },
  { method: 'POST', path: '/api/v1/btd/task/create', tag: 'Tasks', summary: 'Create a task', scope: 'tasks:write', body: schema(createInput) },
  { method: 'POST', path: '/api/v1/btd/task/update', tag: 'Tasks', summary: 'Update a task at an expected revision', scope: 'tasks:write', body: schema(updateInput) },
  { method: 'POST', path: '/api/v1/btd/task/delete', tag: 'Tasks', summary: 'Move a task to the trash', scope: 'tasks:write', body: schema(taskInput) },
  { method: 'POST', path: '/api/v1/btd/task/restore', tag: 'Tasks', summary: 'Restore a task from the trash', scope: 'tasks:write', body: schema(taskInput) },
  { method: 'POST', path: '/api/v1/btd/task/link', tag: 'Tasks', summary: 'Make a task a subtask of another', scope: 'tasks:write', body: schema(linkInput) },
  { method: 'POST', path: '/api/v1/btd/task/unlink', tag: 'Tasks', summary: 'Remove a parent link', scope: 'tasks:write', body: schema(linkInput) },
  { method: 'GET', path: '/api/v1/btd/history', tag: 'Tasks', summary: 'Task events and revisions after a cursor', scope: 'tasks:read',
    query: [{ name: 'cursor', description: 'Last sequence number seen' }] },
  { method: 'POST', path: '/api/v1/btd/history', tag: 'Tasks', summary: 'Upload task events and revisions recorded offline', scope: 'tasks:write',
    body: obj({ events: { type: 'array' }, revisions: { type: 'array' } }) },
  { method: 'GET', path: '/api/v1/note/events', tag: 'Tasks', summary: 'Server-sent events: "dirty" whenever tasks change', scope: 'tasks:read', response: 'text/event-stream' },
  // Files
  { method: 'POST', path: '/api/v1/btd/files', tag: 'Files', summary: 'Upload an attachment (raw body)', scope: 'files:write', bodyType: 'application/octet-stream',
    query: [{ name: 'name', description: 'File name', required: true }, { name: 'operationId', description: 'Idempotency key' }] },
  { method: 'GET', path: '/api/v1/btd/files/{id}', tag: 'Files', summary: 'Download an attachment', scope: 'files:read', response: 'application/octet-stream' },
  // Project timer
  { method: 'GET', path: '/api/v1/btd/timer/state', tag: 'Project timer', summary: 'The running timer, if any', scope: 'tasks:read' },
  { method: 'GET', path: '/api/v1/btd/timer/history', tag: 'Project timer', summary: 'Past sessions, newest first', scope: 'tasks:read', query: [{ name: 'cursor', description: 'Page cursor' }] },
  { method: 'GET', path: '/api/v1/btd/timer/session', tag: 'Project timer', summary: 'One session', scope: 'tasks:read', query: [{ name: 'id', description: 'Session id', required: true }] },
  { method: 'POST', path: '/api/v1/btd/timer/start', tag: 'Project timer', summary: 'Start a timer on a task, or on a new task', scope: 'tasks:write',
    body: schema(startInput) },
  { method: 'POST', path: '/api/v1/btd/timer/heartbeat', tag: 'Project timer', summary: 'Keep the running timer leased to this device', scope: 'tasks:write', body: schema(heartbeatInput) },
  { method: 'POST', path: '/api/v1/btd/timer/pause', tag: 'Project timer', summary: 'Pause', scope: 'tasks:write', body: schema(actionInput) },
  { method: 'POST', path: '/api/v1/btd/timer/resume', tag: 'Project timer', summary: 'Resume', scope: 'tasks:write', body: schema(actionInput) },
  { method: 'POST', path: '/api/v1/btd/timer/stop', tag: 'Project timer', summary: 'Stop and record the session', scope: 'tasks:write', body: schema(actionInput) },
  { method: 'POST', path: '/api/v1/btd/timer/edit', tag: 'Project timer', summary: 'Edit a recorded session', scope: 'tasks:write', body: schema(editInput) },
  { method: 'POST', path: '/api/v1/btd/timer/split', tag: 'Project timer', summary: 'Split a recorded session', scope: 'tasks:write', body: schema(splitInput) },
  { method: 'POST', path: '/api/v1/btd/timer/delete', tag: 'Project timer', summary: 'Delete a recorded session', scope: 'tasks:write', body: schema(deleteInput) },
  { method: 'POST', path: '/api/v1/btd/timer/log', tag: 'Project timer', summary: 'Record finished work on a task as a stopped session; it may not overlap other sessions', scope: 'tasks:write', body: schema(logInput) },
  // Projects
  { method: 'GET', path: '/api/v1/btd/projects', tag: 'Projects', summary: 'Projects (promoted tags), their rules and per-task project choices; every project write returns this', scope: 'tasks:read' },
  { method: 'POST', path: '/api/v1/btd/projects/promote', tag: 'Projects', summary: 'Promote a tag to a project', scope: 'tasks:write',
    body: obj({ tag: str('Tag, with or without #'), color: str('#RRGGBB; a default is chosen when left out') }, ['tag']) },
  { method: 'POST', path: '/api/v1/btd/projects/update', tag: 'Projects', summary: 'Change a project\'s color, or archive it (its rules end on that day) or unarchive it', scope: 'tasks:write',
    body: obj({ tag: str('Project tag'), color: str('#RRGGBB'), archived: { type: 'boolean' }, date: str('Local day, YYYY-MM-DD; required to archive') }, ['tag']) },
  { method: 'POST', path: '/api/v1/btd/projects/demote', tag: 'Projects', summary: 'Make a project a plain tag again; deletes its rules', scope: 'tasks:write', body: obj({ tag: str('Project tag') }, ['tag']) },
  { method: 'POST', path: '/api/v1/btd/projects/rename', tag: 'Projects', summary: 'Rename a project and its tag on every task, rule, choice and period; onto a plain tag, the two merge', scope: 'tasks:write',
    body: obj({ tag: str('Current project tag'), to: str('New tag') }, ['tag', 'to']) },
  { method: 'GET', path: '/api/v1/btd/projects/suggestions', tag: 'Projects', summary: 'Rules proposed from three or more hand assignments of the same matcher in the last 60 days (also needs screentime:read)', scope: 'tasks:read',
    query: [day('today')] },
  { method: 'POST', path: '/api/v1/btd/projects/suggestions/dismiss', tag: 'Projects', summary: 'Stop proposing a suggestion', scope: 'tasks:write',
    body: obj({ kind: { enum: ['app', 'title', 'site', 'repo', 'path'] }, pattern: str('Pattern'), project: str('Project tag') }, ['kind', 'pattern', 'project']) },
  { method: 'POST', path: '/api/v1/btd/projects/task', tag: 'Projects', summary: 'Choose which project a task\'s time goes to; null returns to its first project tag', scope: 'tasks:write',
    body: obj({ taskId: str('Task UUID'), project: { type: ['string', 'null'] } }, ['taskId', 'project']) },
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
  { method: 'GET', path: '/api/v1/btd/projects/day', tag: 'Projects', summary: 'One day attributed: spans, periods, pieces with project, task, source and reason, and totals (also needs screentime:read)', scope: 'tasks:read',
    query: [day(), { name: 'timeZone', description: 'IANA zone; needed when nothing was recorded that day', example: 'America/New_York' }] },
  { method: 'GET', path: '/api/v1/btd/projects/totals', tag: 'Projects', summary: 'Project and task totals per day and for the range, each second once (also needs screentime:read)', scope: 'tasks:read',
    query: [day('from'), day('to'), { name: 'timeZone', description: 'IANA zone', required: true, example: 'America/New_York' }] },
  // Analytics
  { method: 'GET', path: '/api/v1/analytics/terms', tag: 'Analytics', summary: 'Word frequency in task titles', scope: 'analytics:read',
    query: [{ name: 'range', description: '30d, 90d, 1y or all', required: true }, { name: 'scope', description: 'open, done or all', required: true },
      { name: 'tag', description: 'Only tasks with this tag' }, { name: 'utcOffsetMinutes', description: 'Client time zone offset' }] },
  { method: 'POST', path: '/api/v1/analytics/term-settings', tag: 'Analytics', summary: 'Hide, merge or rename words', scope: 'settings:write', body: { type: 'object' } },
  // Screen time
  { method: 'GET', path: '/api/v1/screen-time/devices', tag: 'Screen time', summary: 'Macs that upload screen time', scope: 'screentime:read' },
  { method: 'GET', path: '/api/v1/screen-time/day', tag: 'Screen time', summary: 'One day: summary, spans, time blocks and insights', scope: 'screentime:read', query: [day()] },
  { method: 'GET', path: '/api/v1/screen-time/overview', tag: 'Screen time', summary: 'Daily summaries for a range', scope: 'screentime:read', query: [day('from'), day('to')] },
  { method: 'GET', path: '/api/v1/screen-time/report', tag: 'Screen time', summary: 'The day report: computed, with AI prose once written', scope: 'screentime:read', query: [day()] },
  { method: 'POST', path: '/api/v1/screen-time/report/rewrite', tag: 'Screen time', summary: 'Write the day report prose again (three a day)', scope: 'screentime:write',
    body: obj({ date: str('YYYY-MM-DD') }, ['date']) },
  { method: 'POST', path: '/api/v1/screen-time/report/backfill', tag: 'Screen time', summary: 'Write AI reports for past days in a range, in the background (skips days that have one)', scope: 'screentime:write',
    body: obj({ from: str('YYYY-MM-DD'), to: str('YYYY-MM-DD') }, ['from', 'to']), response: 'The job: total, written, skipped, failed, current day' },
  { method: 'GET', path: '/api/v1/screen-time/report/backfill', tag: 'Screen time', summary: 'Progress of the running or last past-reports job', scope: 'screentime:read' },
  { method: 'GET', path: '/api/v1/screen-time/reports', tag: 'Screen time', summary: 'Stored reports for a range, as saved', scope: 'screentime:read', query: [day('from'), day('to')] },
  { method: 'POST', path: '/api/v1/screen-time/days', tag: 'Screen time', summary: 'Upload one whole recorded day (replaces that device and day)', scope: 'screentime:write',
    body: obj({ deviceId: str('Stable device id'), deviceName: str('Device name'), trackerVersion: str('Recorder version'), date: str('YYYY-MM-DD'),
      timeZone: str('IANA zone'), dayStart: { type: 'integer' }, dayEnd: { type: 'integer' }, spans: { type: 'array', items: { type: 'object' } } },
      ['deviceId', 'deviceName', 'trackerVersion', 'date', 'timeZone', 'dayStart', 'dayEnd', 'spans']) },
  { method: 'GET', path: '/api/v1/screen-time/settings', tag: 'Screen time', summary: 'Recorder settings, AI report settings and this month\'s AI spend', scope: 'settings:read' },
  { method: 'POST', path: '/api/v1/screen-time/settings', tag: 'Screen time', summary: 'Change recorder and AI report settings', scope: 'settings:write',
    body: obj({ idleMinutes: { type: 'integer' }, recordTitles: { type: 'boolean' }, recordWebsites: { type: 'boolean' }, excludedApps: { type: 'array', items: { type: 'string' } },
      dailyGoalMinutes: { type: ['integer', 'null'] }, focusGoalMinutes: { type: ['integer', 'null'] }, syncIntervalMinutes: { type: 'integer' },
      aiReports: { type: 'boolean' }, aiMonthlyCapCents: { type: 'integer', minimum: 0, maximum: 10000 } }) },
  { method: 'GET', path: '/api/v1/screen-time/icons/known', tag: 'Screen time', summary: 'Bundle ids that already have an icon', scope: 'screentime:read' },
  { method: 'POST', path: '/api/v1/screen-time/icons', tag: 'Screen time', summary: 'Upload app icons as base64 PNG by bundle id', scope: 'screentime:write', body: { type: 'object', additionalProperties: { type: 'string' } } },
  { method: 'POST', path: '/api/v1/screen-time/icons/get', tag: 'Screen time', summary: 'App icons as base64 PNG', scope: 'screentime:read',
    body: obj({ bundleIds: { type: 'array', items: { type: 'string' }, maxItems: 100 } }, ['bundleIds']) },
  // Morning brief
  { method: 'GET', path: '/api/v1/brief', tag: 'Morning brief', summary: 'One day\'s brief (null when none) with build status', scope: 'brief:read', query: [day()] },
  { method: 'POST', path: '/api/v1/brief', tag: 'Morning brief', summary: 'Save a brief for a day, replacing that day\'s brief', scope: 'brief:write', body: schema(curatedSchema.extend({ date: z.string() })),
    response: 'The stored brief' },
  { method: 'GET', path: '/api/v1/brief/days', tag: 'Morning brief', summary: 'Weather and mood line per day; the two days after the newest brief are forecasts', scope: 'brief:read', query: [day('from'), day('to')] },
  { method: 'POST', path: '/api/v1/brief/build', tag: 'Morning brief', summary: 'Build today\'s brief now, in the background', scope: 'brief:write' },
  // Calendar
  { method: 'GET', path: '/api/v1/calendar/days', tag: 'Calendar', summary: 'Per day: tasks due and done, events, weather, mood, screen time and score (up to 62 days); sections follow the token\'s scopes', scope: 'calendar:read',
    query: [day('from'), day('to'), { name: 'timeZone', description: 'IANA zone for local days; defaults to the brief time zone', example: 'America/New_York' }] },
  { method: 'GET', path: '/api/v1/calendar/events', tag: 'Calendar', summary: 'Google Calendar events from enabled calendars, overlapping a range of local days', scope: 'calendar:read', query: [day('from'), day('to')] },
  { method: 'GET', path: '/api/v1/google/status', tag: 'Calendar', summary: 'Whether Google Calendar is set up and connected, and its calendars', scope: 'settings:read' },
  { method: 'POST', path: '/api/v1/google/connect', tag: 'Calendar', summary: 'A Google consent URL to open in a browser', scope: 'settings:write' },
  { method: 'POST', path: '/api/v1/google/calendars', tag: 'Calendar', summary: 'Show or hide one calendar', scope: 'settings:write',
    body: obj({ id: str('Calendar id'), enabled: { type: 'boolean' } }, ['id', 'enabled']) },
  { method: 'POST', path: '/api/v1/google/sync', tag: 'Calendar', summary: 'Refresh calendars and events now', scope: 'settings:write' },
  { method: 'POST', path: '/api/v1/google/disconnect', tag: 'Calendar', summary: 'Revoke Google access and remove cached events', scope: 'settings:write' },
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
