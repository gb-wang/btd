import { z } from 'zod';
import { statfs } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { TaskDatabase } from '../store';
import { bundle as fetchBundle, localDay, type BriefConfig, type Bundle, type Fetch } from './sources';

/**
 * The morning brief, ported from the former daily service (daily.gbwang.me).
 * Each morning the server gathers weather, Hacker News, GitHub trending, RSS and
 * a track, hands the bundle to `claude -p` to research news and write the prose,
 * validates the result and stores one brief per local day. Clients read briefs
 * beside their calendar; there is no public page. The brief is server wide:
 * btd has one owner.
 */
export const PROMPT = await Bun.file(new URL('./prompt.md', import.meta.url)).text();
export const SCHEMA = await Bun.file(new URL('./schema.json', import.meta.url)).text();
export const GLYPHS = ['sun', 'partly', 'cloud', 'rain', 'storm', 'snow', 'fog'] as const;

const text = z.string().max(4000);
const link = z.string().max(2000);
const forecast = z.object({ label: text.optional(), brief: text.optional(), headline: text.optional(), detail: text.optional(),
  high: z.number(), low: z.number(), wind: text.optional(), precip_chance: z.number().optional(), glyph: text.optional() });
/** What `claude -p` must return. Lists are bounded; unknown fields are dropped. */
export const curatedSchema = z.object({
  mood_line: text.min(1),
  weather: z.object({ today: forecast, tomorrow: forecast, day_after: forecast,
    alerts: z.array(z.object({ event: text, severity: text, summary: text, expires: text.optional() })).max(20) }),
  news: z.array(z.object({ title: text, source: text, category: text.optional(), why_it_matters: text, url: link })).max(10),
  github: z.array(z.object({ name: text, description: text, language: text.nullable().optional(), stars_today: z.number().optional(), url: link, note: text.optional() })).max(10),
  hackernews: z.array(z.object({ title: text, url: link, hn_url: link, points: z.number().optional(), comments: z.number().optional(), takeaway: text.optional() })).max(10),
  indie: z.array(z.object({ name: text, category: text.optional(), pitch: text, url: link, why_you: text.optional() })).max(5),
  feeds: z.array(z.object({ title: text, feed: text, summary: text.optional(), url: link })).max(10),
});
export type Curated = z.infer<typeof curatedSchema>;
/** A stored brief: the curated sections plus what comes straight from the bundle. */
export type Brief = Curated & {
  date: string; weekday: string; pretty_date: string; generated_at: string; city: string | null
  hourly: { startTime: string; temperature: number; shortForecast: string; probabilityOfPrecipitation: number }[]
  spotify: { track_id: string; mood: string } | null
};
export type Curator = (prompt: string, bundle: Bundle) => Promise<unknown>;
export type BuildState = { date: string; status: 'running' | 'ok' | 'failed'; stage: string; detail: string; startedAt: string; finishedAt: string | null; attempts: number };

/** Runs the Claude Code CLI against the owner's subscription, as the daily service did. */
export function claudeCurator(config: BriefConfig): Curator {
  return async (prompt, input) => {
    // In -p mode an API key in the environment would be used and billed per token; the
    // subscription token (CLAUDE_CODE_OAUTH_TOKEN) must be the only credential.
    const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, OPENROUTER_API_KEY: _router, ...rest } = process.env;
    const env = config.claudeToken ? { ...rest, CLAUDE_CODE_OAUTH_TOKEN: config.claudeToken } : rest;
    const child = Bun.spawn([config.claudeBin, '-p', prompt, '--output-format', 'json', '--json-schema', SCHEMA,
      '--allowedTools', 'WebSearch,WebFetch', '--permission-mode', 'auto', '--permission-prompts', 'none', '--model', config.model],
    { stdin: new Blob([JSON.stringify(input)]), stdout: 'pipe', stderr: 'pipe', env });
    const timeout = setTimeout(() => child.kill(), 15 * 60 * 1000);
    try {
      const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
      if (code !== 0) throw new Error(`claude -p exited with ${code}`);
      const reply = JSON.parse(output) as { structured_output?: unknown };
      if (!reply.structured_output) throw new Error('claude -p returned no structured output');
      return reply.structured_output;
    } finally { clearTimeout(timeout); }
  };
}

const glyph = (value: string | undefined, words = '') => {
  if (value && (GLYPHS as readonly string[]).includes(value)) return value;
  const w = words.toLowerCase();
  return /thunder|storm/.test(w) ? 'storm' : /snow|sleet|ice/.test(w) ? 'snow' : /rain|shower|drizzle/.test(w) ? 'rain'
    : /fog|haze|mist/.test(w) ? 'fog' : /partly|mostly sunny/.test(w) ? 'partly' : /cloud|overcast/.test(w) ? 'cloud' : 'sun';
};
const nextDay = (date: string, days: number) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);

type Component = { status: 'ok' | 'degraded' | 'down' | 'skipped' | 'pending'; tier: 'required' | 'optional'; detail: string; latency_ms?: number; [key: string]: unknown };

export class Briefs {
  private running: Promise<BuildState> | null = null;
  private healthCache: { at: number; value: unknown } | null = null;
  /** Config and curator may be functions, so settings saved in the browser apply to the next run. */
  constructor(readonly store: TaskDatabase, private readonly configSource: BriefConfig | (() => BriefConfig),
    private readonly curatorSource: Curator | null | { resolve: () => Curator | null },
    readonly fetcher: Fetch = fetch, readonly databasePath: string | null = null) {
    store.db.exec('CREATE TABLE IF NOT EXISTS briefs(date TEXT PRIMARY KEY,payload TEXT NOT NULL,builtAt TEXT NOT NULL,source TEXT NOT NULL)');
  }
  get config(): BriefConfig { return typeof this.configSource === 'function' ? this.configSource() : this.configSource; }
  get curator(): Curator | null {
    const source = this.curatorSource;
    return source && typeof source === 'object' ? source.resolve() : source;
  }
  get enabled() { return this.curator !== null; }
  private now() { return this.store.now(); }

  get(date: string): Brief | null {
    const row = this.store.db.query('SELECT payload FROM briefs WHERE date=?').get(date) as { payload: string } | null;
    return row ? JSON.parse(row.payload) : null;
  }
  save(brief: Brief, source: 'build' | 'import' | 'api') {
    this.store.db.query('INSERT INTO briefs VALUES (?,?,?,?) ON CONFLICT(date) DO UPDATE SET payload=excluded.payload,builtAt=excluded.builtAt,source=excluded.source')
      .run(brief.date, JSON.stringify(brief), this.now().toISOString(), source);
  }
  /** A brief written by another tool, for any day; it replaces what that day had. */
  put(value: unknown): Brief {
    const input = curatedSchema.extend({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s + 'T12:00:00Z')), 'Invalid date'),
      city: z.string().max(200).nullable().optional(),
      hourly: z.array(z.object({ startTime: z.string().max(40), temperature: z.number(), shortForecast: z.string().max(200), probabilityOfPrecipitation: z.number() })).max(48).optional(),
      spotify: z.object({ track_id: z.string().regex(/^[A-Za-z0-9]{1,40}$/), mood: z.string().max(200) }).nullable().optional(),
    }).strict().parse(value);
    const noon = new Date(input.date + 'T12:00:00Z');
    const brief: Brief = { ...input, city: input.city ?? null, hourly: input.hourly ?? [], spotify: input.spotify ?? null,
      weekday: new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(noon),
      pretty_date: new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }).format(noon),
      generated_at: this.now().toISOString() };
    this.save(brief, 'api');
    return brief;
  }
  /** One line per day for the calendar grid; the two forecast days after the newest brief are marked. */
  days(from: string, to: string) {
    const rows = (this.store.db.query('SELECT payload FROM briefs WHERE date>=? AND date<=? ORDER BY date').all(nextDay(from, -2), to) as { payload: string }[])
      .map((r) => JSON.parse(r.payload) as Brief);
    const days = new Map<string, unknown>();
    for (const brief of rows) {
      const today = brief.weather?.today;
      if (brief.date >= from && today) days.set(brief.date, { date: brief.date, forecast: false, mood: brief.mood_line,
        weather: { glyph: glyph(today.glyph, today.headline), high: today.high, low: today.low, headline: today.headline ?? '' }, alerts: brief.weather.alerts?.length ?? 0 });
    }
    const latest = rows.at(-1);
    if (latest?.weather) {
      for (const [offset, value] of [[1, latest.weather.tomorrow], [2, latest.weather.day_after]] as const) {
        const date = nextDay(latest.date, offset);
        if (value && date >= from && date <= to && !days.has(date)) {
          days.set(date, { date, forecast: true, mood: null, weather: { glyph: glyph(value.glyph, value.brief), high: value.high, low: value.low, headline: value.brief ?? '' }, alerts: 0 });
        }
      }
    }
    return [...days.values()];
  }

  state(): BuildState | null {
    const row = this.store.db.query('SELECT value FROM meta WHERE key=?').get('brief-build') as { value: string } | null;
    return row ? JSON.parse(row.value) : null;
  }
  private setState(state: BuildState) {
    this.store.db.query('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('brief-build', JSON.stringify(state));
    return state;
  }
  status() { return { enabled: this.enabled, timeZone: this.config.timeZone, buildHour: this.config.buildHour, lastBuild: this.state() }; }

  /** Builds today's brief; concurrent calls share one run. */
  build(): Promise<BuildState> {
    const curator = this.curator;
    if (!curator) return Promise.resolve(this.setState({ date: localDay(this.now(), this.config.timeZone).date, status: 'failed', stage: 'init',
      detail: 'Morning briefs are off. Turn them on in Settings › Morning brief.', startedAt: this.now().toISOString(), finishedAt: this.now().toISOString(), attempts: 0 }));
    this.running ??= this.run(curator).finally(() => { this.running = null; });
    return this.running;
  }
  get building() { return this.running !== null; }
  private async run(curator: Curator): Promise<BuildState> {
    const now = this.now(), day = localDay(now, this.config.timeZone), previous = this.state();
    const attempts = previous?.date === day.date ? previous.attempts + 1 : 1;
    let state = this.setState({ date: day.date, status: 'running', stage: 'fetch', detail: '', startedAt: now.toISOString(), finishedAt: null, attempts });
    try {
      const input = await fetchBundle(this.config, this.fetcher, now);
      if (!input.hackernews.length && !input.github.length && !input.feeds.length && !input.weather) throw new Error('every source was empty');
      state = this.setState({ ...state, stage: 'claude' });
      const prompt = PROMPT.replaceAll('{{DATE}}', day.date).replaceAll('{{WEEKDAY}}', day.weekday).replaceAll('{{READER}}', this.config.reader);
      const parsed = curatedSchema.safeParse(await curator(prompt, input));
      if (!parsed.success) throw new Error('curated JSON did not match the schema');
      const curated = parsed.data;
      if (!curated.news.length && !curated.github.length && !curated.hackernews.length && !curated.feeds.length) throw new Error('every content section is empty');
      state = this.setState({ ...state, stage: 'save' });
      this.save({ ...curated, date: day.date, weekday: day.weekday, pretty_date: day.pretty, generated_at: this.now().toISOString(),
        city: input.weather?.city ?? null, hourly: input.weather?.hourly ?? [], spotify: input.spotify }, 'build');
      return this.setState({ ...state, status: 'ok', detail: `saved ${day.date}`, finishedAt: this.now().toISOString() });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'build failed';
      const failed = this.setState({ ...state, status: 'failed', detail, finishedAt: this.now().toISOString() });
      await this.alert(`${day.date}: ${state.stage}: ${detail}`);
      return failed;
    }
  }
  private async alert(message: string) {
    if (!this.config.ntfy) return;
    try {
      await this.fetcher(this.config.ntfy.url, { method: 'POST', body: message, signal: AbortSignal.timeout(15_000),
        headers: { Title: 'Morning brief failed', Priority: 'high', Tags: 'warning', ...(this.config.ntfy.token ? { Authorization: `Bearer ${this.config.ntfy.token}` } : {}) } });
    } catch {}
  }

  /** From the build hour, builds today's brief once, retrying a failure twice, 30 minutes apart. */
  async tick() {
    if (!this.curator || this.running) return;
    const now = this.now(), day = localDay(now, this.config.timeZone);
    if (day.hour < this.config.buildHour || this.get(day.date)) return;
    const last = this.state();
    if (last?.date === day.date && (last.attempts >= 3 || now.valueOf() - Date.parse(last.finishedAt ?? last.startedAt) < 30 * 60 * 1000)) return;
    await this.build();
  }

  /** A page of the former archive: the brief is embedded as JSON in a script tag. */
  importHtml(html: string): string | null {
    const raw = /<script id="brief-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1];
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Brief> & { theme?: unknown; base_url?: unknown };
    if (!value.date || !/^\d{4}-\d{2}-\d{2}$/.test(value.date) || !value.weather) return null;
    // The daily palette and page URL belonged to the retired site.
    const { theme: _theme, base_url: _base, ...brief } = value;
    this.save({ news: [], github: [], hackernews: [], indie: [], feeds: [], hourly: [], spotify: null, city: null, weekday: '', pretty_date: value.date,
      generated_at: value.date, ...brief } as Brief, 'import');
    return value.date;
  }

  /**
   * Component status for a status tracker, as the daily service published it.
   * Always 200; `status` carries the signal. Probes run at most every five minutes.
   */
  async health() {
    if (this.healthCache && Date.now() - this.healthCache.at < 5 * 60 * 1000) return this.healthCache.value;
    const probe = async (tier: Component['tier'], url: string, init: RequestInit = {}): Promise<Component> => {
      const start = performance.now();
      try {
        const response = await this.fetcher(url, { ...init, signal: AbortSignal.timeout(12_000) });
        const latency_ms = Math.round(performance.now() - start);
        return response.ok ? { status: 'ok', tier, detail: '', latency_ms, http: String(response.status) } : { status: 'down', tier, detail: `HTTP ${response.status}`, latency_ms, http: String(response.status) };
      } catch { return { status: 'down', tier, detail: 'connection failed or timed out', latency_ms: Math.round(performance.now() - start) }; }
    };
    const skipped = (tier: Component['tier']): Component => ({ status: 'skipped', tier, detail: 'not configured' });
    const { config } = this, now = this.now(), day = localDay(now, config.timeZone);
    const [nws, hackernews, github, freshrss, spotify, ntfy, claude] = await Promise.all([
      config.lat && config.lon ? probe('required', `https://api.weather.gov/points/${config.lat},${config.lon}`, { headers: { 'User-Agent': config.userAgent } }) : skipped('required'),
      probe('required', 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=1'),
      probe('optional', 'https://github.com/trending?since=daily', { method: 'HEAD', headers: { 'User-Agent': 'Mozilla/5.0 (btd morning brief)' } }),
      config.freshRss ? probe('optional', `${config.freshRss.url}/api/greader.php`) : skipped('optional'),
      config.spotify ? probe('optional', 'https://accounts.spotify.com/api/token', { method: 'POST', body: 'grant_type=client_credentials',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + btoa(`${config.spotify.clientId}:${config.spotify.clientSecret}`) } }) : skipped('optional'),
      config.ntfy ? probe('optional', new URL('/v1/health', config.ntfy.url).toString()) : skipped('optional'),
      this.claudeVersion(),
    ]);
    const today: Component = this.get(day.date) ? { status: 'ok', tier: 'required', detail: 'saved', date: day.date }
      : !this.enabled ? { status: 'skipped', tier: 'required', detail: 'briefs are off', date: day.date }
      : day.hour < config.buildHour ? { status: 'pending', tier: 'required', detail: `before today's ${config.buildHour}:00 build`, date: day.date }
      : this.running ? { status: 'pending', tier: 'required', detail: 'building', date: day.date }
      : { status: 'down', tier: 'required', detail: `no brief for ${day.date}`, date: day.date };
    let disk: Component = skipped('required');
    if (this.databasePath) {
      try {
        const stats = await statfs(dirname(this.databasePath)), used = Math.round(100 * (1 - stats.bavail / stats.blocks));
        disk = { status: used >= 95 ? 'down' : used >= 85 ? 'degraded' : 'ok', tier: 'required', detail: used >= 85 ? `${used}% used` : '', used_pct: used };
      } catch { disk = { status: 'down', tier: 'required', detail: 'could not read disk usage' }; }
    }
    const components: Record<string, Component> = { nws, hackernews, github, freshrss, spotify, ntfy, claude_cli: claude, today, disk };
    const values = Object.values(components);
    const status = values.some((c) => c.tier === 'required' && c.status === 'down') ? 'down' : values.some((c) => c.status === 'down' || c.status === 'degraded') ? 'degraded' : 'ok';
    const count = (this.store.db.query('SELECT COUNT(*) n FROM briefs').get() as { n: number }).n;
    const value = { schema: 1, service: 'btd-brief', status, checked_at: now.toISOString(), components, last_build: this.state(), archive_count: count };
    this.healthCache = { at: Date.now(), value };
    return value;
  }
  private async claudeVersion(): Promise<Component> {
    if (!this.enabled) return { status: 'skipped', tier: 'required', detail: 'briefs are off' };
    try {
      const child = Bun.spawn([this.config.claudeBin, '--version'], { stdout: 'pipe', stderr: 'ignore' });
      const timeout = setTimeout(() => child.kill(), 10_000);
      const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
      clearTimeout(timeout);
      if (code !== 0) return { status: 'down', tier: 'required', detail: 'claude --version failed' };
      const auth = this.config.claudeToken ? 'oauth_token' : 'login';
      return { status: 'ok', tier: 'required', detail: output.trim().slice(0, 80), auth };
    } catch { return { status: 'down', tier: 'required', detail: 'claude not on PATH' }; }
  }
}
