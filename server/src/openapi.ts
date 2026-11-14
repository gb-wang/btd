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
  // Work items
  { method: 'GET', path: '/api/v1/work-items', tag: 'Work items', summary: 'Work items that are not archived, with the projects, states and labels to draw them', scope: 'tasks:read',
    query: [{ name: 'project_id', description: 'Only this project' }, { name: 'archived', description: '1 lists archived items instead' },
      { name: 'from', description: 'First local day, YYYY-MM-DD: keeps items due, starting or completed around the range' }, { name: 'to', description: 'Last local day, YYYY-MM-DD' }] },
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
  { method: 'GET', path: '/api/v1/screen-time/settings', tag: 'Screen time', summary: 'Recorder settings, AI report settings and this month\'s AI spend (also readable with the recorder scope)', scope: 'settings:read' },
  { method: 'POST', path: '/api/v1/screen-time/settings', tag: 'Screen time', summary: 'Change recorder and AI report settings', scope: 'settings:write',
    body: obj({ idleMinutes: { type: 'integer' }, recordTitles: { type: 'boolean' }, recordWebsites: { type: 'boolean' }, excludedApps: { type: 'array', items: { type: 'string' } },
      dailyGoalMinutes: { type: ['integer', 'null'] }, focusGoalMinutes: { type: ['integer', 'null'] }, syncIntervalMinutes: { type: 'integer' },
      aiReports: { type: 'boolean' }, aiMonthlyCapCents: { type: 'integer', minimum: 0, maximum: 10000 },
      recording: { type: ['boolean', 'null'] }, recordPagePaths: { type: 'boolean' }, recordObsidianNotes: { type: 'boolean' }, findOpenDocuments: { type: 'boolean' },
      matchGitRepos: { type: 'boolean' }, recordFullURLs: { type: 'boolean' }, recordFocusedElement: { type: 'boolean' } }) },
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
  // Agents (Hermes). Every read goes to Hermes on demand and comes back cleaned; btd stores nothing about the chats.
  { method: 'GET', path: '/api/v1/settings/agents', tag: 'Settings', summary: 'Hermes connection: API and dashboard addresses, media roots and the bots, with secrets only as their last four characters', scope: 'settings:read' },
  { method: 'POST', path: '/api/v1/settings/agents', tag: 'Settings', summary: 'Change the Hermes connection; null clears a saved value back to the server environment', scope: 'settings:write',
    body: obj({ apiUrl: str('Hermes API server, e.g. http://127.0.0.1:8642'), dashboardUrl: str('Hermes dashboard, e.g. http://127.0.0.1:9119'), dashboardToken: str('The dashboard session token (write only)'),
      mediaRoots: { type: 'array', items: { type: 'string' }, description: 'Directories on the Hermes host that MEDIA: files may be served from' } }) },
  { method: 'POST', path: '/api/v1/settings/agents/profile', tag: 'Settings', summary: 'Add or edit a bot: a Hermes profile, its label, description, colour and API key (write only)', scope: 'settings:write',
    body: obj({ name: str('Profile name, as Hermes knows it'), label: str('What to call it'), description: str('Its role'), color: str('A Geist 700 colour'), key: str('The profile\'s API server key; null removes it') }, ['name']) },
  { method: 'POST', path: '/api/v1/settings/agents/profile/remove', tag: 'Settings', summary: 'Forget a bot and its key', scope: 'settings:write', body: obj({ name: str('Profile name') }, ['name']) },
  { method: 'GET', path: '/api/v1/agents/rakazo', tag: 'Agents', summary: 'The rakazo instance the Agents tab frames: the front\'s address, whether the instance answers, its web build and the release btd\'s skin was checked against', scope: 'agents:read' },
  { method: 'GET', path: '/api/v1/agents/status', tag: 'Agents', summary: 'Whether Hermes is set up and answers for each bot, and whether the dashboard accepts the token', scope: 'agents:read' },
  { method: 'GET', path: '/api/v1/agents/profiles', tag: 'Agents', summary: 'The bots: one per Hermes profile, with label, role and colour', scope: 'agents:read' },
  { method: 'GET', path: '/api/v1/agents/sessions', tag: 'Agents', summary: 'Chats, newest activity first; across every bot unless `profile` is given. Hides internal child sessions', scope: 'agents:read',
    query: [{ name: 'profile', description: 'One bot; every bot with a key when omitted' }, { name: 'limit', description: '1 to 200, default 50' }, { name: 'offset', description: 'Page offset per bot' },
      { name: 'sources', description: 'Comma list, default telegram,api_server,tui; `all` for everything' }] },
  { method: 'GET', path: '/api/v1/agents/session', tag: 'Agents', summary: 'One chat\'s metadata', scope: 'agents:read', query: [{ name: 'profile', required: true, description: 'Bot' }, { name: 'id', required: true, description: 'Session id' }] },
  { method: 'POST', path: '/api/v1/agents/sessions/create', tag: 'Agents', summary: 'Start an empty chat with a bot', scope: 'agents:write', body: obj({ profile: str('Bot'), title: str('Title') }, ['profile']) },
  { method: 'POST', path: '/api/v1/agents/sessions/update', tag: 'Agents', summary: 'Rename a chat or set its end reason', scope: 'agents:write', body: obj({ profile: str('Bot'), id: str('Session id'), title: str('New title'), endReason: str('End reason') }, ['profile', 'id']) },
  { method: 'POST', path: '/api/v1/agents/sessions/delete', tag: 'Agents', summary: 'Delete a chat on the Hermes host', scope: 'agents:write', body: obj({ profile: str('Bot'), id: str('Session id') }, ['profile', 'id']) },
  { method: 'GET', path: '/api/v1/agents/messages', tag: 'Agents', summary: 'Stored messages, oldest first, cleaned: context stripped, credentials redacted, tool output cut at 20 KB. Page older with `offset`, or poll with `after`', scope: 'agents:read',
    query: [{ name: 'profile', required: true, description: 'Bot' }, { name: 'id', required: true, description: 'Session id' }, { name: 'limit', description: '1 to 500, default 120' }, { name: 'offset', description: 'Older page offset' },
      { name: 'after', description: 'Only rows with an id above this cursor' }, { name: 'includeCompacted', description: '1 to include turns archived by context compaction' }] },
  { method: 'POST', path: '/api/v1/agents/chat', tag: 'Agents', summary: 'Run one turn and stream Hermes\'s events (run.started, assistant.delta, tool.started, approval.request, clarify.request, run.completed, …) as server-sent events', scope: 'agents:write',
    body: obj({ profile: str('Bot'), id: str('Session id'), message: str('What to send'), images: { type: 'array', items: { type: 'string' }, description: 'Up to four data:image/… URLs' }, idempotencyKey: str('Makes a retry safe') }, ['profile', 'id', 'message']), response: 'text/event-stream' },
  { method: 'GET', path: '/api/v1/agents/run', tag: 'Agents', summary: 'A run\'s status, for reconciling after a dropped stream', scope: 'agents:read', query: [{ name: 'profile', required: true, description: 'Bot' }, { name: 'runId', required: true, description: 'Run id' }] },
  { method: 'POST', path: '/api/v1/agents/run/stop', tag: 'Agents', summary: 'Stop a running turn', scope: 'agents:write', body: obj({ profile: str('Bot'), runId: str('Run id') }, ['profile', 'runId']) },
  { method: 'POST', path: '/api/v1/agents/run/steer', tag: 'Agents', summary: 'Send a message into a running turn', scope: 'agents:write', body: obj({ profile: str('Bot'), runId: str('Run id'), message: str('Text') }, ['profile', 'runId', 'message']) },
  { method: 'POST', path: '/api/v1/agents/run/approval', tag: 'Agents', summary: 'Answer a tool approval: once, session, always or deny', scope: 'agents:write', body: obj({ profile: str('Bot'), runId: str('Run id'), requestId: str('Approval request id'), choice: str('once | session | always | deny') }, ['profile', 'runId', 'choice']) },
  { method: 'POST', path: '/api/v1/agents/run/clarify', tag: 'Agents', summary: 'Answer a clarify question; does not start a new turn', scope: 'agents:write', body: obj({ profile: str('Bot'), runId: str('Run id'), requestId: str('Clarify request id'), executionGeneration: { type: 'integer' }, answer: str('The answer') }, ['profile', 'runId', 'requestId', 'answer']) },
  { method: 'GET', path: '/api/v1/agents/activity', tag: 'Agents', summary: 'What a bot is doing now: live chats, running turns, kanban workers and its schedule', scope: 'agents:read', query: [{ name: 'profile', required: true, description: 'Bot' }] },
  { method: 'GET', path: '/api/v1/agents/kanban', tag: 'Agents', summary: 'A bot\'s kanban boards and the chosen board\'s columns', scope: 'agents:read', query: [{ name: 'profile', required: true, description: 'Bot' }, { name: 'board', description: 'Board slug; the current board when omitted' }] },
  { method: 'GET', path: '/api/v1/agents/kanban/task', tag: 'Agents', summary: 'One kanban task with comments, runs and links', scope: 'agents:read', query: [{ name: 'profile', required: true, description: 'Bot' }, { name: 'id', required: true, description: 'Task id' }, { name: 'board', description: 'Board slug' }] },
  { method: 'POST', path: '/api/v1/agents/kanban/create', tag: 'Agents', summary: 'Add a kanban task', scope: 'agents:write', body: obj({ profile: str('Bot'), board: str('Board slug'), title: str('Title'), body: str('Details'), priority: { type: 'integer' }, assignee: str('A profile'), triage: { type: 'boolean' } }, ['profile', 'title']) },
  { method: 'POST', path: '/api/v1/agents/kanban/update', tag: 'Agents', summary: 'Move, edit or finish a kanban task', scope: 'agents:write', body: obj({ profile: str('Bot'), board: str('Board slug'), id: str('Task id'), status: str('Column'), title: str('Title'), body: str('Details'), priority: { type: 'integer' }, assignee: str('A profile'), result: str('Result'), blockReason: str('Why it is blocked') }, ['profile', 'id']) },
  { method: 'POST', path: '/api/v1/agents/kanban/comment', tag: 'Agents', summary: 'Comment on a kanban task', scope: 'agents:write', body: obj({ profile: str('Bot'), board: str('Board slug'), id: str('Task id'), body: str('Comment') }, ['profile', 'id', 'body']) },
  { method: 'POST', path: '/api/v1/agents/kanban/delete', tag: 'Agents', summary: 'Delete a kanban task', scope: 'agents:write', body: obj({ profile: str('Bot'), board: str('Board slug'), id: str('Task id') }, ['profile', 'id']) },
  { method: 'GET', path: '/api/v1/agents/memory', tag: 'Agents', summary: 'A bot\'s memory: provider, MEMORY.md entries, USER.md and SOUL.md', scope: 'agents:read', query: [{ name: 'profile', required: true, description: 'Bot' }] },
  { method: 'POST', path: '/api/v1/agents/memory/soul', tag: 'Agents', summary: 'Replace a bot\'s SOUL.md', scope: 'agents:write', body: obj({ profile: str('Bot'), content: str('The whole file') }, ['profile', 'content']) },
  { method: 'GET', path: '/api/v1/agents/skills', tag: 'Agents', summary: 'The skills a bot has', scope: 'agents:read', query: [{ name: 'profile', required: true, description: 'Bot' }] },
  { method: 'POST', path: '/api/v1/agents/upload', tag: 'Agents', summary: 'Keep a file to attach to a turn (the raw body, up to 1 GiB); the answer carries the link to put in the message as `[Attached file: <url>]`', scope: 'agents:write',
    query: [{ name: 'profile', required: true, description: 'Bot' }, { name: 'name', required: true, description: 'File name' }], bodyType: 'application/octet-stream', response: 'The stored file: id, name, type, size, url' },
  { method: 'GET', path: '/api/v1/agents/file', tag: 'Agents', summary: 'A kept attachment by its 64-hex id, which is the whole secret; no token needed, so a bot can fetch it', scope: null,
    query: [{ name: 'id', required: true, description: 'File id' }, { name: 'name', description: 'Ignored; keeps the name in the link' }], response: 'The file' },
  { method: 'GET', path: '/api/v1/agents/media', tag: 'Agents', summary: 'A file a reply pointed at (MEDIA:/path), streamed from the Hermes host when the path is under an allowed root', scope: 'agents:read',
    query: [{ name: 'profile', required: true, description: 'Bot' }, { name: 'path', required: true, description: 'Absolute path on the Hermes host' }], response: 'The file' },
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
