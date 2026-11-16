import { z } from 'zod';
import { statfs } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { TaskDatabase } from '../store';

/**
 * The morning brief. btd no longer writes it: the owner's rakazo bot redar publishes the
 * Daily Brief as a page on p.hax429.me each morning and then posts that day's weather and
 * a one-line summary here (POST /api/v1/brief), with the page's address. The calendar shows
 * the weather beside each day and links to the page (pages.ts). Briefs from before the
 * handoff keep their sections. The brief is server wide: btd has one owner.
 */
export const GLYPHS = ['sun', 'partly', 'cloud', 'rain', 'storm', 'snow', 'fog'] as const;
export type BriefConfig = { timeZone: string };
export function briefConfig(env: Record<string, string | undefined> = process.env): BriefConfig {
  return { timeZone: env.BRIEF_TZ || 'America/New_York' };
}
/** The local calendar day and hour of an instant. */
export function localDay(now: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'long' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday!, hour: Number(parts.hour) };
}

const text = z.string().max(4000);
const link = z.string().max(2000);
const forecast = z.object({ label: text.optional(), brief: text.optional(), headline: text.optional(), detail: text.optional(),
  high: z.number(), low: z.number(), wind: text.optional(), precip_chance: z.number().optional(), glyph: text.optional() });
/** What a posted brief holds. Only the mood line and today's weather are required; unknown fields are refused. */
export const curatedSchema = z.object({
  mood_line: text.min(1),
  weather: z.object({ today: forecast, tomorrow: forecast.optional(), day_after: forecast.optional(),
    alerts: z.array(z.object({ event: text, severity: text, summary: text, expires: text.optional() })).max(20).default([]) }),
  news: z.array(z.object({ title: text, source: text, category: text.optional(), why_it_matters: text, url: link })).max(10).default([]),
  github: z.array(z.object({ name: text, description: text, language: text.nullable().optional(), stars_today: z.number().optional(), url: link, note: text.optional() })).max(10).default([]),
  hackernews: z.array(z.object({ title: text, url: link, hn_url: link, points: z.number().optional(), comments: z.number().optional(), takeaway: text.optional() })).max(10).default([]),
  indie: z.array(z.object({ name: text, category: text.optional(), pitch: text, url: link, why_you: text.optional() })).max(5).default([]),
  feeds: z.array(z.object({ title: text, feed: text, summary: text.optional(), url: link })).max(10).default([]),
});
export type Curated = z.infer<typeof curatedSchema>;
/** A stored brief: the posted sections plus the day's names. */
export type Brief = Curated & {
  date: string; weekday: string; pretty_date: string; generated_at: string; city: string | null
  hourly: { startTime: string; temperature: number; shortForecast: string; probabilityOfPrecipitation: number }[]
  spotify: { track_id: string; mood: string } | null
};

const glyph = (value: string | undefined, words = '') => {
  if (value && (GLYPHS as readonly string[]).includes(value)) return value;
  const w = words.toLowerCase();
  return /thunder|storm/.test(w) ? 'storm' : /snow|sleet|ice/.test(w) ? 'snow' : /rain|shower|drizzle/.test(w) ? 'rain'
    : /fog|haze|mist/.test(w) ? 'fog' : /partly|mostly sunny/.test(w) ? 'partly' : /cloud|overcast/.test(w) ? 'cloud' : 'sun';
};
const nextDay = (date: string, days: number) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);

type Component = { status: 'ok' | 'degraded' | 'down' | 'skipped' | 'pending'; tier: 'required' | 'optional'; detail: string; latency_ms?: number; [key: string]: unknown };

export class Briefs {
  private healthCache: { at: number; value: unknown } | null = null;
  /** The config may be a function, so a time zone saved in the browser applies at once. */
  constructor(readonly store: TaskDatabase, private readonly configSource: BriefConfig | (() => BriefConfig) = briefConfig({}),
    readonly databasePath: string | null = null) {
    store.db.exec('CREATE TABLE IF NOT EXISTS briefs(date TEXT PRIMARY KEY,payload TEXT NOT NULL,builtAt TEXT NOT NULL,source TEXT NOT NULL)');
  }
  get config(): BriefConfig { return typeof this.configSource === 'function' ? this.configSource() : this.configSource; }
  private now() { return this.store.now(); }

  get(date: string): Brief | null {
    const row = this.store.db.query('SELECT payload FROM briefs WHERE date=?').get(date) as { payload: string } | null;
    return row ? JSON.parse(row.payload) : null;
  }
  save(brief: Brief, source: 'import' | 'api') {
    this.store.db.query('INSERT INTO briefs VALUES (?,?,?,?) ON CONFLICT(date) DO UPDATE SET payload=excluded.payload,builtAt=excluded.builtAt,source=excluded.source')
      .run(brief.date, JSON.stringify(brief), this.now().toISOString(), source);
  }
  /** A brief posted by redar (or another tool) for any day; it replaces what that day had. */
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

  /** The newest day with a brief, and when it arrived. */
  latest(): { date: string; receivedAt: string } | null {
    const row = this.store.db.query('SELECT date,builtAt FROM briefs ORDER BY date DESC LIMIT 1').get() as { date: string; builtAt: string } | null;
    return row ? { date: row.date, receivedAt: row.builtAt } : null;
  }
  /** `enabled` stays for clients built before the handoff, which read it. */
  status() { return { enabled: true, timeZone: this.config.timeZone, latest: this.latest() }; }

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
   * Component status for a status tracker. Always 200; `status` carries the signal.
   * Today's brief is expected by 11:00 in the brief's time zone (redar publishes at 09:00).
   */
  async health() {
    if (this.healthCache && Date.now() - this.healthCache.at < 5 * 60 * 1000) return this.healthCache.value;
    const now = this.now(), day = localDay(now, this.config.timeZone);
    const today: Component = this.get(day.date) ? { status: 'ok', tier: 'required', detail: 'received', date: day.date }
      : day.hour < 11 ? { status: 'pending', tier: 'required', detail: "before 11:00; redar posts the day's brief after 09:00", date: day.date }
      : { status: 'down', tier: 'required', detail: `no brief received for ${day.date}`, date: day.date };
    let disk: Component = { status: 'skipped', tier: 'required', detail: 'not configured' };
    if (this.databasePath) {
      try {
        const stats = await statfs(dirname(this.databasePath)), used = Math.round(100 * (1 - stats.bavail / stats.blocks));
        disk = { status: used >= 95 ? 'down' : used >= 85 ? 'degraded' : 'ok', tier: 'required', detail: used >= 85 ? `${used}% used` : '', used_pct: used };
      } catch { disk = { status: 'down', tier: 'required', detail: 'could not read disk usage' }; }
    }
    const components: Record<string, Component> = { today, disk };
    const values = Object.values(components);
    const status = values.some((c) => c.status === 'down') ? 'down' : values.some((c) => c.status === 'degraded') ? 'degraded' : 'ok';
    const count = (this.store.db.query('SELECT COUNT(*) n FROM briefs').get() as { n: number }).n;
    const value = { schema: 2, service: 'btd-brief', status, checked_at: now.toISOString(), components, latest: this.latest(), archive_count: count };
    this.healthCache = { at: Date.now(), value };
    return value;
  }
}
