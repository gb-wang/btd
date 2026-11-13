/**
 * The morning brief's deterministic sources, ported from the former daily
 * service's fetch-sources.sh. Every source is optional: a dead source becomes
 * null or an empty list and the brief still builds.
 */
export type BriefConfig = {
  /** Briefs are written only when the owner turns them on. */
  enabled: boolean
  claudeBin: string
  /** The subscription token for claude -p; null uses the CLI's own login. */
  claudeToken: string | null
  timeZone: string
  /** Weather is skipped without a location. */
  lat: string | null
  lon: string | null
  buildHour: number
  userAgent: string
  reader: string
  model: string
  freshRss: { url: string; user: string; password: string } | null
  spotify: { clientId: string; clientSecret: string; fallbackTrack: string } | null
  ntfy: { url: string; token: string | null } | null
}

export function briefConfig(env: Record<string, string | undefined> = process.env): BriefConfig {
  const hour = Number(env.BRIEF_BUILD_HOUR ?? 8);
  return {
    enabled: env.BRIEF_ENABLED === '1' || env.BRIEF_ENABLED === 'true',
    claudeBin: env.BRIEF_CLAUDE_BIN || 'claude',
    claudeToken: env.CLAUDE_CODE_OAUTH_TOKEN || null,
    timeZone: env.BRIEF_TZ || 'America/New_York',
    lat: env.BRIEF_LAT || null, lon: env.BRIEF_LON || null,
    buildHour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 8,
    userAgent: env.NWS_USER_AGENT || '(btd morning brief)',
    reader: env.BRIEF_READER || 'The owner of this btd server, interested in AI, software and science.',
    model: env.BRIEF_MODEL || 'sonnet',
    freshRss: env.FRESHRSS_URL && env.FRESHRSS_USER && env.FRESHRSS_API_PASS
      ? { url: env.FRESHRSS_URL.replace(/\/$/, ''), user: env.FRESHRSS_USER, password: env.FRESHRSS_API_PASS } : null,
    spotify: env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET
      ? { clientId: env.SPOTIFY_CLIENT_ID, clientSecret: env.SPOTIFY_CLIENT_SECRET, fallbackTrack: env.SPOTIFY_FALLBACK_TRACK || '4NHQUGzhtTLFvgF5SZesLK' } : null,
    ntfy: env.NTFY_URL ? { url: env.NTFY_URL, token: env.NTFY_TOKEN || null } : null,
  };
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** One attempt plus two retries on network or server errors, 25 seconds each, like the shell version's curl. */
async function attempt(fetcher: Fetch, url: string, init: RequestInit = {}): Promise<Response | null> {
  for (let i = 0; i < 3; i++) {
    try {
      const response = await fetcher(url, { ...init, signal: AbortSignal.timeout(25_000) });
      if (response.ok) return response;
      if (response.status < 500) return null;
    } catch {}
    if (i < 2) await Bun.sleep(3000);
  }
  return null;
}
const json = async (fetcher: Fetch, url: string, init?: RequestInit) => {
  const response = await attempt(fetcher, url, init);
  try { return response ? await response.json() as any : null; } catch { return null; }
};
const text = async (fetcher: Fetch, url: string, init?: RequestInit) => {
  const response = await attempt(fetcher, url, init);
  try { return response ? await response.text() : ''; } catch { return ''; }
};

export async function weather(config: BriefConfig, fetcher: Fetch) {
  if (!config.lat || !config.lon) return null;
  const headers = { 'User-Agent': config.userAgent };
  const points = await json(fetcher, `https://api.weather.gov/points/${config.lat},${config.lon}`, { headers });
  if (!points?.properties) return null;
  const [forecast, hourly, alerts] = await Promise.all([
    points.properties.forecast ? json(fetcher, points.properties.forecast, { headers }) : null,
    points.properties.forecastHourly ? json(fetcher, points.properties.forecastHourly, { headers }) : null,
    json(fetcher, `https://api.weather.gov/alerts/active?point=${config.lat},${config.lon}`, { headers }),
  ]);
  return {
    city: points.properties.relativeLocation?.properties?.city ?? null,
    zone: String(points.properties.forecastZone ?? '').split('/').at(-1) ?? '',
    // First six periods: today and tonight, then the next two days, day and night.
    periods: (forecast?.properties?.periods ?? []).slice(0, 6).map((p: any) => ({
      name: p.name, isDaytime: p.isDaytime, temperature: p.temperature, temperatureUnit: p.temperatureUnit,
      windSpeed: p.windSpeed, windDirection: p.windDirection, probabilityOfPrecipitation: p.probabilityOfPrecipitation?.value ?? 0,
      shortForecast: p.shortForecast, detailedForecast: p.detailedForecast,
    })),
    hourly: (hourly?.properties?.periods ?? []).slice(0, 12).map((p: any) => ({
      startTime: p.startTime, temperature: p.temperature, shortForecast: p.shortForecast, probabilityOfPrecipitation: p.probabilityOfPrecipitation?.value ?? 0,
    })),
    alerts: (alerts?.features ?? []).map((f: any) => ({
      event: f.properties?.event, severity: f.properties?.severity, urgency: f.properties?.urgency,
      headline: f.properties?.headline, desc: String(f.properties?.description ?? '').slice(0, 600), expires: f.properties?.expires,
    })),
  };
}

/** Algolia, windowed to the last 24 hours and ranked by points. */
export async function hackerNews(fetcher: Fetch, now: Date) {
  const since = Math.floor(now.valueOf() / 1000) - 86400;
  const value = await json(fetcher, `https://hn.algolia.com/api/v1/search?tags=story&numericFilters=created_at_i%3E${since}&hitsPerPage=30`);
  return ((value?.hits ?? []) as any[]).sort((a, b) => (b.points ?? 0) - (a.points ?? 0)).slice(0, 10).map((h) => ({
    title: h.title, points: h.points ?? 0, comments: h.num_comments ?? 0,
    url: h.url ?? `https://news.ycombinator.com/item?id=${h.objectID}`, hn_url: `https://news.ycombinator.com/item?id=${h.objectID}`, author: h.author,
  }));
}

const unescape = (value: string) => value.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** GitHub has no trending API; this reads the HTML and is the most fragile source. */
export function parseTrending(html: string) {
  return html.split('<article class="Box-row"').slice(1, 11).flatMap((row) => {
    const heading = /<h2[^>]*>([\s\S]*?)<\/h2>/.exec(row)?.[1];
    const repo = heading && /href="\/([^"]+)"/.exec(heading)?.[1]?.trim();
    if (!repo) return [];
    const description = /<p class="col-9[^"]*"[^>]*>\s*([\s\S]*?)\s*<\/p>/.exec(row)?.[1];
    const stars = /([\d,]+)\s+stars? today/.exec(row)?.[1];
    return [{
      name: repo, description: description ? unescape(description.replace(/<[^>]+>/g, '')).trim().slice(0, 300) : '',
      language: /itemprop="programmingLanguage">([^<]+)</.exec(row)?.[1]?.trim() ?? null,
      stars_today: stars ? Number(stars.replace(/,/g, '')) : 0, url: `https://github.com/${repo}`,
    }];
  });
}
export async function githubTrending(fetcher: Fetch) {
  return parseTrending(await text(fetcher, 'https://github.com/trending?since=daily', { headers: { 'User-Agent': 'Mozilla/5.0 (btd morning brief)' } }));
}

/** FreshRSS through its Google Reader API: unread items only. */
export async function freshRss(config: BriefConfig, fetcher: Fetch) {
  if (!config.freshRss) return [];
  const { url, user, password } = config.freshRss;
  const login = await text(fetcher, `${url}/api/greader.php/accounts/ClientLogin`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ Email: user, Passwd: password }),
  });
  const auth = /^Auth=(.+)$/m.exec(login)?.[1];
  if (!auth) return [];
  const value = await json(fetcher, `${url}/api/greader.php/reader/api/0/stream/contents/user/-/state/com.google/reading-list?output=json&n=40&xt=user/-/state/com.google/read`,
    { headers: { Authorization: `GoogleLogin auth=${auth}` } });
  return ((value?.items ?? []) as any[]).slice(0, 40).map((item) => ({
    title: item.title, feed: item.origin?.title ?? 'unknown', url: item.alternate?.[0]?.href ?? '', published: item.published,
    snippet: String(item.summary?.content ?? item.content?.content ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 400),
  }));
}

/** A track matched to the weather; the 2026 API has no recommendations, so the mood is mapped here. */
export async function spotify(config: BriefConfig, fetcher: Fetch, forecast: string, now: Date) {
  if (!config.spotify) return null;
  const condition = forecast.toLowerCase();
  const mood = /thunder|storm/.test(condition) ? 'moody ambient piano rain'
    : /rain|shower|drizzle/.test(condition) ? 'lo-fi rainy morning jazz'
    : /snow|ice|sleet/.test(condition) ? 'warm acoustic winter morning'
    : /cloud|overcast|fog/.test(condition) ? 'mellow indie morning coffee'
    : /sun|clear/.test(condition) ? 'bright uplifting morning instrumental' : 'calm focus morning';
  const { clientId, clientSecret, fallbackTrack } = config.spotify;
  const token = (await json(fetcher, 'https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + btoa(`${clientId}:${clientSecret}`) },
    body: 'grant_type=client_credentials',
  }))?.access_token as string | undefined;
  let track: string | null = null;
  if (token) {
    const found = await json(fetcher, `https://api.spotify.com/v1/search?q=${encodeURIComponent(mood)}&type=track&limit=10&market=US`, { headers: { Authorization: `Bearer ${token}` } });
    const items = (found?.tracks?.items ?? []) as { id: string }[];
    if (items.length) track = items[Math.floor(now.valueOf() / 1000) % items.length].id;
  }
  return { track_id: track ?? fallbackTrack, mood };
}

/** The local day and weekday the brief is for. */
export function localDay(now: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'long' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, weekday: parts.weekday as string, hour: Number(parts.hour),
    pretty: new Intl.DateTimeFormat('en-US', { timeZone, month: 'long', day: 'numeric', year: 'numeric' }).format(now) };
}

export async function bundle(config: BriefConfig, fetcher: Fetch, now: Date) {
  const day = localDay(now, config.timeZone);
  const [forecast, hn, github, feeds] = await Promise.all([weather(config, fetcher), hackerNews(fetcher, now), githubTrending(fetcher), freshRss(config, fetcher)]);
  return {
    date: day.date, weekday: day.weekday, pretty_date: day.pretty,
    weather: forecast, hackernews: hn, github, feeds,
    spotify: await spotify(config, fetcher, forecast?.periods?.[0]?.shortForecast ?? '', now),
  };
}
export type Bundle = Awaited<ReturnType<typeof bundle>>;
