import { z } from 'zod';
import { join, resolve } from 'node:path';
import { HttpError } from './contract';
import { ScreenTimeDatabase } from './screenTime';
import { ScreenReports } from './screenReport';
import { ProjectsDatabase } from './projects';
import { NEVER, TaskDatabase, TOKEN_SCOPES, TOKEN_SCOPE_INFO, type TokenVia } from './store';

/**
 * Everything the Mac recorder calls. The recorder ships rarely (docs/adr/0004), so this
 * list is its contract: keep these routes and their shapes stable.
 */
export const RECORDER_ROUTES = new Set(['POST /api/v1/screen-time/days', 'POST /api/v1/screen-time/icons',
  'GET /api/v1/screen-time/icons/known', 'GET /api/v1/screen-time/settings']);
import { openApiDocument, ROUTES } from './openapi';
import { GoogleCalendar } from './google';
import { Bookings } from './booking';
import { Notifications } from './notifications';
import { McpServer } from './mcp';
import { calendarDays } from './calendarDays';
import { search, searchQuery } from './search';
import { ServerConfig } from './serverConfig';
import { DEVELOPMENT_BUILD, type BuildInfo } from '../../shared/lib/buildInfo';
import { exportZip } from './exportData';
import { dataSummary } from './dataSummary';
import { googleMailSource, MailService } from './mail/mail';
import { Goals } from './goals';
import { Notes } from './notes';
import { decide, ImportanceMarks, markInput, mailRule, taskRule } from './importance';
import { HomeSummary } from './home';

const page = z.coerce.number().int().min(0).default(0);
const limitOf = z.coerce.number().int().min(1).max(500).default(500);
/** Bun's content-hashed build output: `chunk-hew6wwk4.js`, `icon-12rkg50b.svg`. */
const HASHED = /(^|\/)[\w.]+-[a-z0-9]{8}\.[a-z0-9]+$/;
/** Card 40 (audit 11): the app shell runs only its own scripts. Inline styles stay (React style props, and the mail srcdoc frame,
 * which inherits this policy under its own stricter meta CSP). Images: btd, its image proxy, data and blob. */
export const APP_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
  + "connect-src 'self'; frame-src 'self' blob:; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";
/** Card 40: JSON over 1 KB goes out gzipped when the client accepts gzip (the inbox is about 0.9 MB of JSON). */
async function gzipped(request: Request, response: Response) {
  const accepts = /(^|,)\s*gzip\s*(;\s*q=(?!0(\.0*)?\s*(,|$))[\d.]+\s*)?(,|$)/i.test(request.headers.get('accept-encoding') ?? '');
  if (!accepts || !response.body || response.headers.has('content-encoding') || !response.headers.get('content-type')?.startsWith('application/json')) return response;
  const bytes = new Uint8Array(await response.arrayBuffer()), headers = new Headers(response.headers);
  if (bytes.byteLength <= 1024) return new Response(bytes, { status: response.status, headers });
  headers.set('Content-Encoding', 'gzip'); headers.append('Vary', 'Accept-Encoding'); headers.delete('Content-Length');
  return new Response(Bun.gzipSync(bytes, { level: 4 }), { status: response.status, headers });
}

/** The origin clients reach: the server binds loopback only, so X-Forwarded-Proto can come only from the local TLS proxy. */
export function publicOrigin(request: Request, url: URL): string {
  return request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() === 'https' ? `https://${request.headers.get('host') ?? url.host}` : url.origin;
}

export function application(store: TaskDatabase, options: { webRoot?: string; build?: BuildInfo; reports?: ScreenReports; google?: GoogleCalendar; serverConfig?: ServerConfig; mail?: MailService; demoClock?: (ms: number) => void } = {}) {
  const serverConfig = options.serverConfig ?? new ServerConfig(store, {});
  // The owner's time zone: which day an instant belongs to (Settings › Server, BRIEF_TZ as the fallback).
  const ownerTimeZone = () => serverConfig.get('owner', 'timeZone') ?? 'America/New_York';
  const google = options.google ?? new GoogleCalendar(store, null);
  // Mail: btd's copy of Gmail through the Google connection (mail/mail.ts); index.ts runs its timer.
  const mail = options.mail ?? new MailService(store, googleMailSource(google));
  google.gmailStatus = (account) => mail.gmailStatus(account);
  google.gmailConnected = (account) => { void mail.sync(account).then(() => mail.backfill(account)).catch(() => {}); };
  // Booking links: open times anyone with the link can book (booking.ts).
  // The guest's own address is under btd's public one, which Google's redirect address carries.
  const bookings = new Bookings(store, google, (account) => { try { const uri = google.status(account).redirectUri; return uri ? new URL(uri).origin : null; } catch { return null; } });
  const work = store.workItems;
  const notifications = new Notifications(store);
  const build = options.build ?? DEVELOPMENT_BUILD;
  const reports = options.reports ?? new ScreenReports(new ScreenTimeDatabase(store));
  const screen = reports.screen;
  const mcp = new McpServer(work, build, { events: (account, from, to) => google.events(account, from, to), timer: (account) => store.timer.state(account),
    days: (account, scopes, query) => calendarDays({ store, google, work, screen, timeZone: ownerTimeZone }, account, scopes, query), timeZone: ownerTimeZone,
    search: (account, scopes, input) => search({ store, work, google, mail }, account, scopes, input),
    calendars: (account) => google.calendars(account), createEvent: (account, value) => google.createEvent(account, value),
    updateEvent: (account, calendarId, id, value) => google.updateEvent(account, calendarId, id, value),
    deleteEvent: (account, calendarId, id, scope, notify) => google.deleteEvent(account, calendarId, id, scope, notify) },
    // projects is made just below; these run only on a request.
    { list: (account) => projects.list(account), promote: (account, value) => projects.promote(account, value),
      update: (account, value) => projects.update(account, value), rename: (account, value) => projects.rename(account, value) },
    { day: (account, date) => screen.day(account, date), overview: (account, from, to) => screen.overview(account, from, to), spans: (account, date) => screen.spans(account, date),
      projects: (account, date) => screen.spans(account, date) ? projects.day(account, new URLSearchParams({ date })).projects : [] },
    { list: (account, input) => mail.list(account, input), thread: (account, id) => mail.openThread(account, id), search: (account, q, limit) => mail.search(account, q, limit),
      archive: (account, value, archived) => archived ? mail.archive(account, value) : mail.unarchive(account, value), read: (account, value) => mail.read(account, value),
      star: (account, value) => mail.star(account, value), label: (account, value) => mail.setLabels(account, value), snooze: (account, value) => mail.snooze(account, value),
      // Card 34: drafts an agent writes are listed under "to review".
      draft: async (account, value) => { const d = await mail.agentDraft(account, value as Parameters<MailService['agentDraft']>[1]); marks.agentDraft(account, d.id); return d; },
      aside: (account, value) => mail.aside(account, value), deadline: async (account, value) => mail.deadline(account, value), remind: (account, value) => mail.remind(account, value), sender: (account, value) => mail.setSender(account, value) },
    // Card 33: goals and notes; made just below, called only on a request.
    { goals: (account, archived) => goals.list(account, archived), saveNote: (account, value) => notes.create(account, value), bundle: (account, date, scopes) => notes.bundle(account, date ?? notes.today(), scopes),
      mark: (account, value) => markImportance(account, value) });
  const goals = new Goals(store);
  const notes = new Notes(store, ownerTimeZone, { createTask: (account, fields) => work.create(account, fields),
    createDraft: (account, fields) => mail.saveDraft(account, fields), important: (account, scopes) => homeSummary.important(account, scopes) });
  // Card 34: importance (importance.ts) and the home summary (home.ts).
  const marks = new ImportanceMarks(store);
  const homeSummary: HomeSummary = new HomeSummary({ today: (): string => notes.today(), timeZone: ownerTimeZone, marks, work: (account) => work.feed(account, new URLSearchParams()),
    mail: (account) => { const i = mail.inbox(account); return { open: [...i.pinned, ...i.people, ...i.newsletters, ...i.notifications],
      waiting: mail.list(account, { section: 'waiting', limit: 500 }) as typeof i.people, drafts: mail.drafts(account) }; },
    notesToday: (account) => notes.list(account).notes.length, pinnedGoals: (account) => goals.list(account).goals.filter((g) => g.pinned),
    screen: (account, date) => screen.day(account, date).summary });
  /** Resolves the thread or item (a task by id or key), stores or clears the mark, answers the importance now in force. */
  const markImportance = (account: number, value: unknown) => {
    const input = markInput.parse(value);
    let id = input.id, rule: string | null;
    if (input.kind === 'task') {
      const item = work.feed(account, new URLSearchParams()).items.find((i) => i.id === input.id || i.key.toLowerCase() === input.id.toLowerCase());
      if (!item) throw new HttpError(404, 'No such work item');
      id = item.id; rule = taskRule(item, notes.today());
    } else {
      const t = mail.thread(account, input.id);
      rule = mailRule({ ...t, unread: t.messages.some((m) => m.unread) });
    }
    marks.set(account, { ...input, id });
    return { kind: input.kind, id, ...decide(marks.get(account, input.kind, id), rule) };
  };
  const projects = new ProjectsDatabase(store, screen);
  reports.projectTotals = (account, date) => projects.reportTotals(account, date);
  reports.tasksDone = (account, from, to) => work.finishedBetween(account, from, to);
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
  const body = async (request: Request) => {
    const path = new URL(request.url).pathname;
    const maximum = path === '/api/v1/screen-time/days' ? 26 * 1024 * 1024 : 2_000_000;
    if (Number(request.headers.get('content-length') ?? 0) > maximum) throw new HttpError(413, 'Request too large');
    const reader = request.body?.getReader();
    if (!reader) throw new HttpError(400, 'Expected JSON');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maximum) {
          await reader.cancel();
          throw new HttpError(413, 'Request too large');
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')); }
    catch { throw new HttpError(400, 'Expected JSON'); }
  };
  const tokenInput = { name: z.string().trim().min(1).max(80), scopes: z.array(z.enum(TOKEN_SCOPES)).min(1),
    expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365), z.null()]) };
  // Activity: what a token did, filled in once the request is authenticated (see the end of this function).
  type Seen = { token?: string; via?: TokenVia };
  // Card 40 (audit 10): the server listens on loopback only, behind nginx, which sets X-Real-IP from the socket.
  // Client headers (CF-Connecting-IP, X-Forwarded-For) are never trusted for rate limits.
  const clientKey = (request: Request) => request.headers.get('x-real-ip')?.trim() || 'direct';
  const serve = async (request: Request, seen: Seen): Promise<Response> => {
    try {
      const url = new URL(request.url), path = url.pathname;
      if (path === '/api/version' && request.method === 'GET') return json(build);
      if (path === '/healthz' && request.method === 'GET') {
        store.db.query('SELECT 1').get();
        return json({ ok: true, protocol: 1, epoch: store.epoch, build });
      }
      if (path === '/api/openapi.json' && request.method === 'GET') return json(openApiDocument(build, publicOrigin(request, url)));
      if (path === '/privacy' && request.method === 'GET') {
        return new Response(Bun.file(new URL('./pages/privacy.html', import.meta.url)), { headers: { 'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } });
      }
      if (path === '/api/google/callback' && request.method === 'GET') return await google.callback(url);
      // A booking link's page and its API need no sign-in: they show open times only (booking.ts).
      const bookPage = path.match(/^\/book\/([a-z0-9-]{3,60})\/?$/i);
      if (bookPage && request.method === 'GET') {
        const nonce = crypto.randomUUID().replace(/-/g, '');
        const html = (await Bun.file(new URL('./pages/book.html', import.meta.url)).text()).replaceAll('{{nonce}}', nonce);
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
          'X-Robots-Tag': 'noindex', 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` } });
      }
      const bookApi = path.match(/^\/api\/public\/book\/([a-z0-9-]{3,60})$/i);
      if (bookApi) {
        const client = clientKey(request);
        if (request.method === 'GET') return json(bookings.publicLink(bookApi[1]!, url.searchParams, client));
        if (request.method === 'POST') return json(await bookings.book(bookApi[1]!, await body(request), client), 201);
      }
      // A guest's own booking, by its secret: see it, move it or cancel it.
      const bookingApi = path.match(/^\/api\/public\/booking\/([A-Za-z0-9_-]{24,64})$/);
      if (bookingApi) {
        const client = clientKey(request);
        if (request.method === 'GET') return json(bookings.publicBooking(bookingApi[1]!, client));
        if (request.method === 'POST') return json(await bookings.changeBooking(bookingApi[1]!, await body(request), client));
      }
      if (path === '/api/auth/status' && request.method === 'GET') return json({ registrationOpen: store.accountCount() === 0, passwordSignIn: 'web' });
      // Passwords are for the browser only: apps and scripts sign in with an access token created on the web.
      const fromWeb = (request.headers.get('x-btd-platform') ?? '').toLowerCase() === 'web';
      if ((path === '/api/auth/login' || path === '/api/v1/user/login' || path === '/api/auth/register') && request.method === 'POST' && !fromWeb) {
        throw new HttpError(403, 'Sign in on the web, then create an access token in Settings › Connections › Access tokens for this app');
      }
      if (path === '/api/auth/register' && request.method === 'POST') {
        const input = z.object({ name: z.string().trim().min(1).max(100), password: z.string().min(10).max(500) }).strict().parse(await body(request));
        return json(await store.register(input.name, input.password));
      }
      if ((path === '/api/auth/login' || path === '/api/v1/user/login') && request.method === 'POST') {
        const input = z.object({ name: z.string().optional(), username: z.string().optional(), password: z.string().min(1) }).parse(await body(request));
        return json(await store.login(input.username ?? input.name ?? '', input.password));
      }
      if (!path.startsWith('/api/')) {
        if (options.webRoot && request.method === 'GET') {
          if ((path + '/').startsWith('/raw/')) return new Response(null, { status: 308, headers: { Location: '/' + url.search } });
          const relative = path === '/' ? 'index.html' : path.slice(1);
          const filename = resolve(options.webRoot, relative);
          if (!filename.startsWith(resolve(options.webRoot) + '/')) throw new HttpError(404, 'Not found');
          const file = Bun.file(filename);
          if (relative.split('/').some((part) => part.startsWith('.'))) throw new HttpError(404, 'Not found');
          // A file named for its content (name-<hash>.ext, as the build writes them) never changes.
          // The fonts keep fixed names and change only with the geist package, so a week is safe.
          const cache = HASHED.test(relative) ? 'public, max-age=31536000, immutable' : relative.startsWith('fonts/') ? 'public, max-age=604800' : 'no-store';
          const shell: Record<string, string> = relative === 'index.html' ? { 'Content-Security-Policy': APP_CSP } : {};
          if (await file.exists()) return new Response(file, { headers: { 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff', ...shell } });
          if (!path.includes('.')) return new Response(Bun.file(join(options.webRoot, 'index.html')), { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': APP_CSP } });
        }
        throw new HttpError(404, 'Not found');
      }
      // Card 24: mail images load in the browser with no token (btd has no session cookie); only URLs btd signed are fetched (mail/imageProxy.ts).
      if (path === '/api/v1/mail/image' && request.method === 'GET') return await mail.image(url.searchParams);
      // Card 26: the same for attachment links and cid images; a URL with ?s= is gated by its signature only (mail/mail.ts signedAttachment).
      const signedFile = url.searchParams.has('s') && request.method === 'GET' ? path.match(/^\/api\/v1\/mail\/messages\/([^/]{1,200})\/attachments\/([^/]{1,200})$/) : null;
      if (signedFile) return await mail.signedAttachment(decodeURIComponent(signedFile[1]!), decodeURIComponent(signedFile[2]!), url.searchParams.get('s') ?? '', url.searchParams.get('e') ?? '', url.searchParams.get('inline') === '1');
      const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
      const via = (kind: string, scopes: string[]): TokenVia => kind === 'session' ? 'web' : path === '/api/mcp' ? 'mcp'
        : RECORDER_ROUTES.has(request.method + ' ' + path) && scopes.includes('recorder') ? 'recorder' : 'api';
      const account = store.authenticate(token, via), owner = account.id;
      seen.token = token; seen.via = via(account.kind, account.scopes);
      // A token never makes or extends a token past its own expiry; a browser session has no cap.
      const capExpiry = (days: number | null | undefined) => {
        if (account.kind === 'session' || account.expires === NEVER || days === undefined) return;
        if (Date.parse(store.expiryIn(days)) > Date.parse(account.expires)) throw new HttpError(403, 'A token cannot outlive the token that makes it');
      };
      // Card 40 (audit 12): only a browser session signs browsers out; a token manages only tokens whose scopes it holds itself.
      const mayManage = (target: { kind: string; scopes: string[] }) => {
        if (account.kind === 'session') return;
        if (target.kind === 'session') throw new HttpError(403, 'Only a browser session can sign out a browser');
        if (target.scopes.some((s) => !account.scopes.includes(s))) throw new HttpError(403, 'A token can change only tokens whose scopes it holds itself');
      };
      let scope: string | null = null;
      if (path === '/api/v1/btd/tokens/scopes' || path === '/api/v1/mcp/tools') scope = null;
      else if (path === '/api/v1/data/summary') scope = 'settings:read';
      else if (path.startsWith('/api/v1/btd/tokens') || path.startsWith('/api/v1/settings/')) scope = request.method === 'GET' ? 'settings:read' : 'settings:write';
      else if (path.startsWith('/api/v1/btd/')) scope = request.method === 'GET' ? 'tasks:read' : 'tasks:write';
      // MCP (mcp.ts): connecting needs tasks:read or calendar:read; each tool also checks its own scope.
      else if (path === '/api/mcp') scope = (['calendar:read', 'calendar:write', 'screentime:read', 'mail:read', 'goals:read', 'notes:read', 'notes:write', 'importance:write'] as const).find((s) => account.scopes.includes(s)) ?? 'tasks:read';
      else if (path === '/api/v1/search') scope = (['calendar:read', 'mail:read'] as const).find((s) => account.scopes.includes(s)) ?? 'tasks:read';
      // Sending mail as the owner (card 19): its own scope, in no preset; agents draft instead.
      else if (path === '/api/v1/mail/send' || path === '/api/v1/mail/send/cancel') scope = 'mail:send';
      else if (path.startsWith('/api/v1/mail/')) scope = request.method === 'GET' ? 'mail:read' : 'mail:write';
      else if (path === '/api/v1/goals' || path.startsWith('/api/v1/goals/')) scope = request.method === 'GET' ? 'goals:read' : 'goals:write';
      else if (path === '/api/v1/notes' || path.startsWith('/api/v1/notes/')) scope = request.method === 'GET' ? 'notes:read' : 'notes:write';
      else if (path === '/api/v1/importance') scope = 'importance:write';
      else if (path === '/api/v1/home') scope = account.scopes.includes('tasks:read') ? 'mail:read' : 'tasks:read';
      else if (path.startsWith('/api/v1/work-items') || path.startsWith('/api/v1/plane/')) scope = request.method === 'GET' ? 'tasks:read' : 'tasks:write';
      else if (path.startsWith('/api/v1/google/')) scope = request.method === 'GET' ? 'settings:read' : 'settings:write';
      else if (path.startsWith('/api/v1/calendar/')) scope = request.method === 'GET' ? 'calendar:read' : 'calendar:write';
      else if (path.startsWith('/api/v1/screen-time/settings')) scope = request.method === 'GET' ? 'settings:read' : 'settings:write';
      else if (path.startsWith('/api/v1/screen-time/')) scope = request.method === 'GET' || path.endsWith('/icons/get') ? 'screentime:read' : 'screentime:write';
      const recorderRoute = RECORDER_ROUTES.has(request.method + ' ' + path) && account.scopes.includes('recorder');
      if (scope && !account.scopes.includes(scope) && !recorderRoute) throw new HttpError(403,'This token lacks ' + scope);
      // The export holds everything, so it needs full access, as a web sign-in has.
      if (path === '/api/v1/export' && !TOKEN_SCOPES.every((s) => account.scopes.includes(s))) throw new HttpError(403, 'Export needs a full access session');
      // Every timer POST (including heartbeat) returns account state, not just a write acknowledgement.
      if (path.startsWith('/api/v1/btd/timer/') && request.method === 'POST' && !account.scopes.includes('tasks:read')) {
        throw new HttpError(403, 'This token lacks tasks:read');
      }
      // Attribution reads recorded screen time as well as tasks.
      if (['/api/v1/btd/projects/day', '/api/v1/btd/projects/totals', '/api/v1/btd/projects/suggestions'].includes(path) && !account.scopes.includes('screentime:read')) {
        throw new HttpError(403, 'This token lacks screentime:read');
      }

      if (path === '/api/mcp') return await mcp.handle(request, { id: owner, scopes: account.scopes,
        record: (action, status) => store.recordActivity(token, 'mcp', action, status) }, () => body(request));
      if (path === '/api/v1/mcp/tools' && request.method === 'GET') return json({ url: publicOrigin(request, url) + '/api/mcp', tools: mcp.catalog() });
      if (path === '/api/v1/data/summary' && request.method === 'GET') {
        let google_ = { shown: 0, syncedAt: null as string | null };
        try { const status = google.status(owner); google_ = { shown: status.calendars.filter((c) => c.enabled).length, syncedAt: status.syncedAt }; } catch {}
        return json(dataSummary(store, owner, { routes: new Set(ROUTES.map((r) => r.path)), tools: new Set(mcp.catalog().map((t) => t.name)), google: google_,
          mail: mail.summary(owner) }));
      }
      if (path === '/api/auth/profile' && request.method === 'GET') return json({ user: { id: owner, name: account.name }, expires: account.expires });
      if (path === '/api/auth/logout' && request.method === 'POST') { store.logout(token); return json({ ok: true }); }
      if (path === '/api/v1/user/detail' && request.method === 'GET') return json({ id: owner, name: account.name });
      if (path === '/api/v1/export' && request.method === 'GET') {
        const out = exportZip(store, owner, account.name);
        return new Response(out.bytes, { headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${out.filename}"`, 'Cache-Control': 'no-store' } });
      }
      if (path === '/api/v1/btd/tokens' && request.method === 'GET') return json(store.tokens(owner,token));
      if (path === '/api/v1/btd/tokens/scopes' && request.method === 'GET') return json(TOKEN_SCOPES.map((name) => ({ name, description: TOKEN_SCOPE_INFO[name] })));
      if (path === '/api/v1/btd/tokens/create' && request.method === 'POST') {
        const input = z.object({ name: tokenInput.name.optional(), scopes: tokenInput.scopes.optional(), expiresInDays: tokenInput.expiresInDays.optional() }).strict().parse(await body(request));
        const scopes = [...new Set(input.scopes ?? account.scopes)];
        if (scopes.some((s) => !account.scopes.includes(s))) throw new HttpError(403,'Cannot grant a scope this token does not hold');
        capExpiry(input.expiresInDays === undefined ? 90 : input.expiresInDays);
        return json(store.createToken(owner, scopes, { name: input.name, days: input.expiresInDays }));
      }
      if (path === '/api/v1/btd/tokens/update' && request.method === 'POST') {
        const input = z.object({ id: z.string().regex(/^[0-9a-f]{64}$/), name: tokenInput.name.optional(), scopes: tokenInput.scopes.optional(),
          expiresInDays: tokenInput.expiresInDays.optional() }).strict().parse(await body(request));
        const target = store.tokens(owner, token).find((t) => t.id === input.id);
        if (!target) throw new HttpError(404, 'Token not found');
        if (target.kind === 'session') throw new HttpError(400, 'Browser sessions cannot be edited');
        mayManage(target);
        if (input.scopes?.some((s) => !account.scopes.includes(s))) throw new HttpError(403, 'Cannot grant a scope this token does not hold');
        capExpiry(input.expiresInDays);
        return json(store.updateToken(owner, input.id, { name: input.name, scopes: input.scopes, days: input.expiresInDays }, token));
      }
      if (path === '/api/v1/btd/tokens/revoke-sessions' && request.method === 'POST') {
        z.object({}).strict().parse(await body(request));
        if (account.kind !== 'session') throw new HttpError(403, 'Only a browser session can sign out other browsers');
        return json(store.revokeSessions(owner, token));
      }
      if (path === '/api/v1/btd/tokens/activity' && request.method === 'GET') {
        const input = z.object({ id: z.string().regex(/^[0-9a-f]{64}$/), limit: z.coerce.number().int().min(1).max(200).default(50) })
          .parse({ id: url.searchParams.get('id') ?? '', limit: url.searchParams.get('limit') ?? undefined });
        return json(store.activity(owner, input.id, input.limit));
      }
      if (path === '/api/v1/settings/server' && request.method === 'GET') return json(serverConfig.status(url.searchParams.get('group') ?? ''));
      if (path === '/api/v1/settings/server' && request.method === 'POST') return json(serverConfig.set(await body(request)));
      if (path === '/api/v1/settings/notifications' && request.method === 'GET') return json(notifications.get(owner));
      if (path === '/api/v1/settings/notifications' && request.method === 'POST') return json(notifications.set(owner, await body(request)));
      if (path === '/api/v1/btd/tokens/revoke' && request.method === 'POST') {
        const input = z.object({id:z.string().regex(/^[0-9a-f]{64}$/)}).parse(await body(request));
        const target = store.tokens(owner, token).find((t) => t.id === input.id);
        if (target) mayManage(target);
        return json(store.revoke(owner,input.id));
      }
      // Any valid token may listen: the signal says only that something changed.
      if (path === '/api/v1/events' && request.method === 'GET') {
        let unsubscribe = () => {}, timer: ReturnType<typeof setInterval>;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const encoder = new TextEncoder();
            const send = (text: string) => { try { controller.enqueue(encoder.encode(text)); } catch { cleanup(); } };
            const cleanup = () => { unsubscribe(); clearInterval(timer); };
            send('event: ready\ndata: {}\n\n');
            unsubscribe = store.subscribe(owner, () => {
              try { store.authenticate(token); send('event: dirty\ndata: {}\n\n'); }
              catch { cleanup(); try { controller.close(); } catch {} }
            });
            timer = setInterval(() => {
              try { store.authenticate(token); send(': keepalive\n\n'); }
              catch { cleanup(); try { controller.close(); } catch {} }
            }, 15000);
            request.signal.addEventListener('abort', cleanup, { once: true });
          },
          cancel() { unsubscribe(); clearInterval(timer); },
        });
        return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' } });
      }
      if (path === '/api/v1/btd/timer/state' && request.method === 'GET') return json(store.timer.state(owner));
      if (path === '/api/v1/btd/timer/history' && request.method === 'GET') return json(store.timer.history(owner, url.searchParams.get('cursor') ?? undefined));
      if (path === '/api/v1/btd/timer/session' && request.method === 'GET') return json({ session: store.timer.session(owner, url.searchParams.get('id')) });
      if (path === '/api/v1/btd/projects' && request.method === 'GET') return json(projects.list(owner));
      if (path === '/api/v1/btd/projects/day' && request.method === 'GET') return json(projects.day(owner, url.searchParams));
      if (path === '/api/v1/btd/projects/totals' && request.method === 'GET') return json(projects.totals(owner, url.searchParams));
      if (path === '/api/v1/btd/projects/periods' && request.method === 'GET') return json(projects.listPeriods(owner, url.searchParams));
      if (path === '/api/v1/btd/projects/suggestions' && request.method === 'GET') return json(projects.suggestions(owner, url.searchParams.get('today') ?? ''));
      if (request.method === 'POST') {
        if (path === '/api/v1/btd/projects/promote') return json(projects.promote(owner, await body(request)));
        if (path === '/api/v1/btd/projects/update') return json(projects.update(owner, await body(request)));
        if (path === '/api/v1/btd/projects/demote') return json(projects.demote(owner, await body(request)));
        if (path === '/api/v1/btd/projects/rename') return json(projects.rename(owner, await body(request)));
        if (path === '/api/v1/btd/projects/suggestions/dismiss') return json(projects.dismissSuggestion(owner, await body(request)));
        if (path === '/api/v1/btd/projects/rules/create') return json(projects.createRule(owner, await body(request)));
        if (path === '/api/v1/btd/projects/rules/update') return json(projects.updateRule(owner, await body(request)));
        if (path === '/api/v1/btd/projects/rules/delete') return json(projects.deleteRule(owner, await body(request)));
        if (path === '/api/v1/btd/projects/rules/copy') return json(projects.copyRules(owner, await body(request)));
        if (path === '/api/v1/btd/projects/periods/create') return json(projects.createPeriod(owner, await body(request)));
        if (path === '/api/v1/btd/projects/periods/delete') return json(projects.deletePeriod(owner, await body(request)));
        if (path === '/api/v1/btd/timer/log') return json(store.timer.log(owner, await body(request)));
        if (path === '/api/v1/btd/timer/start') return json(store.timer.start(owner, await body(request)));
        if (path === '/api/v1/btd/timer/heartbeat') return json(store.timer.heartbeat(owner, await body(request)));
        for (const action of ['pause', 'resume', 'stop'] as const) {
          if (path === '/api/v1/btd/timer/' + action) return json(store.timer.action(owner, action, await body(request)));
        }
        if (path === '/api/v1/btd/timer/edit') return json(store.timer.edit(owner, await body(request)));
        if (path === '/api/v1/btd/timer/split') return json(store.timer.split(owner, await body(request)));
        if (path === '/api/v1/btd/timer/delete') return json(store.timer.delete(owner, await body(request)));
      }
      if (path === '/api/v1/screen-time/devices' && request.method === 'GET') return json(screen.devices(owner));
      if (path === '/api/v1/screen-time/day' && request.method === 'GET') return json(screen.day(owner, url.searchParams.get('date') ?? ''));
      if (path === '/api/v1/screen-time/settings' && request.method === 'GET') return json(screen.settings(owner));
      if (path === '/api/v1/screen-time/settings' && request.method === 'POST') { screen.updateSettings(owner, await body(request)); return json(screen.settings(owner)); }
      if (path === '/api/v1/screen-time/report' && request.method === 'GET') {
        const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(url.searchParams.get('date') ?? '');
        return json(reports.report(owner, date));
      }
      if (path === '/api/v1/screen-time/days' && request.method === 'POST') return json(screen.upload(owner, await body(request)));
      if (path === '/api/v1/screen-time/overview' && request.method === 'GET') return json(screen.overview(owner, url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''));
      if (path === '/api/v1/screen-time/reports' && request.method === 'GET') return json(screen.reports(owner, url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''));
      if (path === '/api/v1/screen-time/icons/known' && request.method === 'GET') return json(screen.knownIcons(owner));
      if (path === '/api/v1/screen-time/icons' && request.method === 'POST') return json(screen.putIcons(owner, await body(request)));
      if (path === '/api/v1/screen-time/icons/get' && request.method === 'POST') {
        const input = z.object({ bundleIds: z.array(z.string()).max(100) }).parse(await body(request));
        return json(Object.fromEntries(input.bundleIds.flatMap((id) => { const bytes = screen.icon(owner,id); return bytes ? [[id,Buffer.from(bytes).toString('base64')]] : []; })));
      }
      if (path === '/api/v1/search' && request.method === 'GET') return json(search({ store, work, google, mail }, owner, account.scopes, searchQuery(url.searchParams)));
      // Mail (mail/mail.ts): btd's copy of Gmail. With gmail.modify, changes go to Gmail (done is archive); pin is btd's own.
      if (path === '/api/v1/mail/backfill' && request.method === 'POST') {
        if (!mail.connected(owner)) throw new HttpError(409,'Connect Gmail first');
        void mail.backfill(owner).catch(() => {});
        return json(mail.status(owner).backfill);
      }
      if (path === '/api/v1/mail/folders' && request.method === 'GET') return json(mail.folders(owner));
      if (path === '/api/v1/mail/rules' && request.method === 'GET') return json(mail.rules(owner));
      if (path === '/api/v1/mail/rules' && request.method === 'PUT') return json(mail.setRules(owner, await body(request)));
      if (path === '/api/v1/mail/rules/import' && request.method === 'POST') return json(mail.importRules(owner, await body(request)));
      if (path === '/api/v1/mail/status' && request.method === 'GET') return json(mail.status(owner));
      if (path === '/api/v1/mail/inbox' && request.method === 'GET') return json(mail.inbox(owner, url.searchParams.get('q') ?? undefined));
      if (path === '/api/v1/mail/thread' && request.method === 'GET') return json(await mail.openThread(owner, url.searchParams.get('id') ?? ''));
      if (path === '/api/v1/mail/done' && request.method === 'GET') return json(mail.doneList(owner));
      if (path === '/api/v1/mail/changes' && request.method === 'GET') return json(mail.changes(owner, url.searchParams.get('since')));
      if (path === '/api/v1/mail/done' && request.method === 'POST') return json(await mail.markDone(owner, await body(request)));
      if (path === '/api/v1/mail/undone' && request.method === 'POST') return json(await mail.markUndone(owner, await body(request)));
      if (path === '/api/v1/mail/labels' && request.method === 'GET') return json(mail.labels(owner));
      if (path === '/api/v1/mail/folder' && request.method === 'GET') return json(mail.folder(owner, url.searchParams.get('name')));
      if (path === '/api/v1/mail/drafts' && request.method === 'GET') return json(mail.drafts(owner));
      if (path === '/api/v1/mail/outbox' && request.method === 'GET') return json(mail.outbox(owner));
      if (path === '/api/v1/mail/archive' && request.method === 'POST') return json(await mail.archive(owner, await body(request)));
      if (path === '/api/v1/mail/unarchive' && request.method === 'POST') return json(await mail.unarchive(owner, await body(request)));
      if (path === '/api/v1/mail/read' && request.method === 'POST') return json(await mail.read(owner, await body(request)));
      if (path === '/api/v1/mail/star' && request.method === 'POST') return json(await mail.star(owner, await body(request)));
      if (path === '/api/v1/mail/labels' && request.method === 'POST') return json(await mail.setLabels(owner, await body(request)));
      if (path === '/api/v1/mail/trash' && request.method === 'POST') return json(await mail.trash(owner, await body(request), true));
      if (path === '/api/v1/mail/untrash' && request.method === 'POST') return json(await mail.trash(owner, await body(request), false));
      if (path === '/api/v1/mail/snooze' && request.method === 'POST') return json(await mail.snooze(owner, await body(request)));
      if (path === '/api/v1/mail/unsnooze' && request.method === 'POST') return json(await mail.unsnooze(owner, await body(request)));
      if (path === '/api/v1/mail/drafts' && request.method === 'POST') return json(await mail.saveDraft(owner, await body(request)));
      if (path === '/api/v1/mail/drafts/delete' && request.method === 'POST') return json(await mail.deleteDraft(owner, await body(request)));
      if (path === '/api/v1/mail/send' && request.method === 'POST') return json(await mail.send(owner, await body(request)));
      if (path === '/api/v1/mail/send/cancel' && request.method === 'POST') return json(mail.cancelSend(owner, await body(request)));
      // BTD_LOCAL_DEMO only: moves the demo clock so snooze and send later can be tried without waiting.
      if (path === '/api/v1/mail/demo/advance' && request.method === 'POST' && options.demoClock) {
        const { minutes } = z.object({ minutes: z.number().int().min(1).max(60 * 24 * 60) }).strict().parse(await body(request));
        options.demoClock(minutes * 60_000);
        await mail.sendDue(); await mail.wakeSnoozed(); await mail.checkReminders();
        return json({ now: store.now().toISOString() });
      }
      const mailHtmlPath = path.match(/^\/api\/v1\/mail\/messages\/([^/]{1,200})\/html$/);
      if (mailHtmlPath && request.method === 'GET') return json(await mail.html(owner, decodeURIComponent(mailHtmlPath[1]!), url.searchParams.get('images') !== '0'));
      // Card 26: attachments both ways, the signature and recipient suggestions (mail/attachments.ts, mime.ts, contacts.ts).
      const mailAttachmentPath = path.match(/^\/api\/v1\/mail\/messages\/([^/]{1,200})\/attachments\/([^/]{1,200})$/);
      if (mailAttachmentPath && request.method === 'GET') return await mail.attachment(owner, decodeURIComponent(mailAttachmentPath[1]!), decodeURIComponent(mailAttachmentPath[2]!), url.searchParams.get('inline') === '1');
      if (path === '/api/v1/mail/uploads' && request.method === 'POST') return json(await mail.upload(owner, request));
      if (path === '/api/v1/mail/uploads/delete' && request.method === 'POST') return json(mail.deleteUpload(owner, await body(request)));
      if (path === '/api/v1/mail/signature' && request.method === 'GET') return json(mail.signature(owner));
      if (path === '/api/v1/mail/signature' && request.method === 'PUT') return json(mail.setSignature(owner, await body(request)));
      if (path === '/api/v1/mail/contacts' && request.method === 'GET') return json(mail.contacts(owner, url.searchParams.get('q') ?? ''));
      if (path === '/api/v1/mail/pin' && request.method === 'POST') return json(mail.pin(owner, await body(request)));
      // Card 28: triage (mail/triage.ts) and bulk with undo.
      if (path === '/api/v1/mail/aside' && request.method === 'POST') return json(await mail.aside(owner, await body(request)));
      if (path === '/api/v1/mail/senders' && request.method === 'GET') return json(mail.senders(owner, url.searchParams.get('status')));
      if (path === '/api/v1/mail/senders' && request.method === 'POST') return json(await mail.setSender(owner, await body(request)));
      if (path === '/api/v1/mail/remind' && request.method === 'POST') return json(mail.remind(owner, await body(request)));
      if (path === '/api/v1/mail/due' && request.method === 'POST') return json(mail.setDue(owner, await body(request)));
      if (path === '/api/v1/mail/steps' && request.method === 'POST') return json(mail.setSteps(owner, await body(request)));
      if (path === '/api/v1/mail/bulk' && request.method === 'POST') return json(await mail.bulk(owner, await body(request)));
      if (path === '/api/v1/mail/bulk/undo' && request.method === 'POST') return json(await mail.bulkUndo(owner, await body(request)));
      if (path === '/api/v1/mail/settings' && request.method === 'GET') return json(mail.settings(owner));
      if (path === '/api/v1/mail/settings' && request.method === 'PUT') return json(mail.setSettings(owner, await body(request)));
      if (path === '/api/v1/mail/sync' && request.method === 'POST') {
        z.object({}).strict().parse(await body(request));
        await mail.sync(owner).catch((error) => { if (error instanceof HttpError && error.status === 409 && !mail.connected(owner)) throw error; });
        return json(mail.status(owner));
      }
      if (path === '/api/v1/calendar/days' && request.method === 'GET') return json(calendarDays({ store, google, work, screen, timeZone: ownerTimeZone }, owner, account.scopes, url.searchParams));
      if (path === '/api/v1/calendar/events' && request.method === 'GET') return json(google.events(owner, url.searchParams.get('from') ?? '', url.searchParams.get('to') ?? ''));
      if (path === '/api/v1/calendar/events' && request.method === 'POST') return json(await google.createEvent(owner, await body(request)), 201);
      if (path === '/api/v1/calendar/calendars' && request.method === 'POST') return json(await google.createCalendar(owner, await body(request)), 201);
      if (path === '/api/v1/calendar/search' && request.method === 'GET') return json(await google.search(owner, url.searchParams.get('q') ?? ''));
      if (path === '/api/v1/calendar/freebusy' && request.method === 'GET') return json(await google.freeBusy(owner, url.searchParams));
      if (path === '/api/v1/calendar/rooms' && request.method === 'GET') return json(await google.rooms(owner));
      if (path === '/api/v1/calendar/booking-links' && request.method === 'GET') return json({ links: bookings.links(owner), bookings: bookings.bookings(owner) });
      if (path === '/api/v1/calendar/booking-links' && request.method === 'POST') return json(bookings.createLink(owner, await body(request)), 201);
      const linkPath = path.match(/^\/api\/v1\/calendar\/booking-links\/([^/]+)$/);
      if (linkPath && request.method === 'PATCH') return json(bookings.updateLink(owner, decodeURIComponent(linkPath[1]!), await body(request)));
      if (linkPath && request.method === 'DELETE') return json(bookings.deleteLink(owner, decodeURIComponent(linkPath[1]!)));
      // A request waiting on a link that asks for approval: approve adds the event, decline frees the time.
      const bookingPath = path.match(/^\/api\/v1\/calendar\/bookings\/([^/]+)\/(approve|decline)$/);
      if (bookingPath && request.method === 'POST') {
        const id = decodeURIComponent(bookingPath[1]!);
        return json(bookingPath[2] === 'approve' ? await bookings.approve(owner, id) : bookings.decline(owner, id));
      }
      if (path === '/api/v1/calendar/openings' && request.method === 'GET') return json(bookings.ownerOpenings(owner, url.searchParams));
      if (path === '/api/v1/calendar/tasks' && request.method === 'GET') return json(google.tasks(owner));
      if (path === '/api/v1/calendar/tasks' && request.method === 'POST') return json(await google.createTask(owner, await body(request)), 201);
      const taskPath = path.match(/^\/api\/v1\/calendar\/tasks\/([^/]+)\/([^/]+)$/);
      if (taskPath && request.method === 'PATCH') return json(await google.updateTask(owner, decodeURIComponent(taskPath[1]!), decodeURIComponent(taskPath[2]!), await body(request)));
      if (taskPath && request.method === 'DELETE') return json(await google.deleteTask(owner, decodeURIComponent(taskPath[1]!), decodeURIComponent(taskPath[2]!)));
      const eventPath = path.match(/^\/api\/v1\/calendar\/events\/([^/]+)\/([^/]+)$/);
      if (eventPath && request.method === 'PATCH') return json(await google.updateEvent(owner, decodeURIComponent(eventPath[1]!), decodeURIComponent(eventPath[2]!), await body(request)));
      if (eventPath && request.method === 'DELETE') {
        const scope = url.searchParams.get('scope') ?? 'one';
        if (scope !== 'one' && scope !== 'following' && scope !== 'all') throw new HttpError(400, 'scope is one, following or all');
        return json(await google.deleteEvent(owner, decodeURIComponent(eventPath[1]!), decodeURIComponent(eventPath[2]!), scope));
      }
      if (path === '/api/v1/google/status' && request.method === 'GET') return json(google.status(owner));
      if (path === '/api/v1/google/connect' && request.method === 'POST') return json(google.connect(owner, await body(request)));
      if (path === '/api/v1/google/calendars' && request.method === 'POST') return json(google.setCalendar(owner, await body(request)));
      if (path === '/api/v1/google/reminders' && request.method === 'POST') return json(google.setReminder(owner, await body(request)));
      if (path === '/api/v1/google/sync' && request.method === 'POST') {
        await google.sync(owner, true).catch(() => {});
        return json(google.status(owner));
      }
      if (path === '/api/v1/google/disconnect' && request.method === 'POST') return json(await google.disconnect(owner));
      // Card 33: goals (goals.ts) and notes (notes.ts). Turning a note into a task or a draft also needs that write scope.
      if (path === '/api/v1/goals' && request.method === 'GET') return json(goals.list(owner, url.searchParams.get('archived') === '1'));
      if (path === '/api/v1/goals/create' && request.method === 'POST') return json(goals.create(owner, await body(request)));
      if (path === '/api/v1/goals/update' && request.method === 'POST') return json(goals.update(owner, await body(request)));
      if (path === '/api/v1/goals/pin' && request.method === 'POST') return json(goals.pin(owner, await body(request)));
      if (path === '/api/v1/goals/reorder' && request.method === 'POST') return json(goals.reorder(owner, await body(request)));
      if (path === '/api/v1/goals/archive' && request.method === 'POST') return json(goals.archive(owner, await body(request)));
      if (path === '/api/v1/notes' && request.method === 'GET') return json(notes.list(owner, url.searchParams.get('date'), url.searchParams.get('archived') === '1'));
      if (path === '/api/v1/notes/bundle' && request.method === 'GET') return json(notes.bundle(owner, url.searchParams.get('date'), account.scopes));
      if (path === '/api/v1/home' && request.method === 'GET') return json(homeSummary.home(owner, account.scopes));
      if (path === '/api/v1/importance' && request.method === 'PUT') return json(markImportance(owner, await body(request)));
      if (path === '/api/v1/notes/create' && request.method === 'POST') return json(notes.create(owner, await body(request)));
      if (path === '/api/v1/notes/update' && request.method === 'POST') return json(notes.update(owner, await body(request)));
      if (path === '/api/v1/notes/archive' && request.method === 'POST') return json(notes.archive(owner, await body(request)));
      if (path === '/api/v1/notes/convert' && request.method === 'POST') {
        const input = await body(request), needs = input?.to === 'task' ? 'tasks:write' : input?.to === 'draft' ? 'mail:write' : null;
        if (needs && !account.scopes.includes(needs)) throw new HttpError(403, 'This token lacks ' + needs);
        return json(await notes.convert(owner, input));
      }
      if (path === '/api/v1/work-items' && request.method === 'GET') return json(work.feed(owner, url.searchParams));
      if (path === '/api/v1/work-items/item' && request.method === 'GET') return json(work.detail(owner, url.searchParams.get('id')));
      if (request.method === 'POST') {
        if (path === '/api/v1/work-items/create') return json(work.create(owner, await body(request)));
        if (path === '/api/v1/work-items/update') return json(work.update(owner, await body(request)));
        if (path === '/api/v1/work-items/archive') return json(work.archive(owner, await body(request)));
        if (path === '/api/v1/work-items/restore') return json(work.restore(owner, await body(request)));
        if (path === '/api/v1/work-items/delete') return json(work.delete(owner, await body(request)));
        if (path === '/api/v1/work-items/states/create') return json(work.createState(owner, await body(request)));
        if (path === '/api/v1/work-items/states/update') return json(work.updateState(owner, await body(request)));
        if (path === '/api/v1/work-items/states/delete') return json(work.deleteState(owner, await body(request)));
        if (path === '/api/v1/work-items/labels/create') return json(work.createLabel(owner, await body(request)));
        if (path === '/api/v1/work-items/labels/update') return json(work.updateLabel(owner, await body(request)));
        if (path === '/api/v1/work-items/labels/delete') return json(work.deleteLabel(owner, await body(request)));
      }
      // The Plane-mirror routes the SwiftUI apps and the old web client still call, now served from work items.
      if (path === '/api/v1/plane/items' && request.method === 'GET') return json(work.legacyFeed(owner, url.searchParams));
      if (path === '/api/v1/plane/item/create' && request.method === 'POST') return json(work.legacyCreate(owner, await body(request)));
      if (path === '/api/v1/plane/item/update' && request.method === 'POST') return json(work.legacyUpdate(owner, await body(request)));
      throw new HttpError(404, 'Route not found');
    } catch (error) {
      if (error instanceof z.ZodError) return json({ error: 'Invalid request', issues: error.issues.map((i) => ({ path: i.path, message: i.message })) }, 400);
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      // Never log credentials, request bodies or task contents.
      console.error('btd request failed');
      return json({ error: 'Internal server error' }, 500);
    }
  };
  return async (request: Request): Promise<Response> => {
    const seen: Seen = {};
    const response = await gzipped(request, await serve(request, seen));
    // One activity row per write request made with a token: method and path only, never the query or body.
    // MCP records its own tool calls (mcp.ts); reads, the SSE listen route and MCP protocol messages make none.
    const path = new URL(request.url).pathname;
    if (seen.token && seen.via && request.method !== 'GET' && request.method !== 'HEAD' && path !== '/api/mcp') {
      store.recordActivity(seen.token, seen.via, `${request.method} ${path}`, response.status);
    }
    return response;
  };
}
