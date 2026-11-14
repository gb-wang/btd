import { z } from 'zod';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';

/**
 * Server settings the owner edits in the browser instead of config/server.env:
 * the Google OAuth client and everything the morning brief needs. A value saved
 * here wins; the environment variable of the same field is the fallback, so an
 * existing server.env keeps working. Secrets are write only: reads say whether
 * one is set and its last four characters.
 *
 * Infrastructure stays in the environment: the database path, port, public URL
 * and production mode.
 */
type Field = { key: string; env: string; label: string; help: string; type: 'text' | 'secret' | 'number' | 'toggle' | 'textarea' | 'zone'; placeholder?: string; max?: number };
export const CONFIG_GROUPS = {
  google: [
    { key: 'clientId', env: 'GOOGLE_CLIENT_ID', label: 'Client ID', help: 'From Google Cloud › Google Auth Platform › Clients, a Web application client.', type: 'text', placeholder: '…apps.googleusercontent.com' },
    { key: 'clientSecret', env: 'GOOGLE_CLIENT_SECRET', label: 'Client secret', help: 'Shown once when the client is created. Stored on the server, never sent to apps.', type: 'secret', placeholder: 'GOCSPX-…' },
  ],
  brief: [
    { key: 'enabled', env: 'BRIEF_ENABLED', label: 'Write a brief every morning', help: 'Runs claude -p from the build hour, with one retry every 30 minutes, up to three tries.', type: 'toggle' },
    { key: 'claudeToken', env: 'CLAUDE_CODE_OAUTH_TOKEN', label: 'Claude subscription token', help: 'From `claude setup-token`. Billed to the subscription; API keys are removed from the run.', type: 'secret', placeholder: 'sk-ant-oat01-…' },
    { key: 'model', env: 'BRIEF_MODEL', label: 'Model', help: 'The claude -p model alias.', type: 'text', placeholder: 'sonnet', max: 60 },
    { key: 'claudeBin', env: 'BRIEF_CLAUDE_BIN', label: 'Claude binary', help: 'Path to the claude CLI on the server.', type: 'text', placeholder: '/home/ubuntu/.local/bin/claude', max: 300 },
    { key: 'buildHour', env: 'BRIEF_BUILD_HOUR', label: 'Build hour', help: 'Local hour, 0 to 23, when the day\'s brief is written.', type: 'number', placeholder: '8' },
    { key: 'timeZone', env: 'BRIEF_TZ', label: 'Time zone', help: 'Decides which day a brief belongs to.', type: 'zone', placeholder: 'America/New_York' },
    { key: 'reader', env: 'BRIEF_READER', label: 'About the reader', help: 'One or two sentences the brief is written for: who you are and what you follow.', type: 'textarea', max: 1000 },
    { key: 'lat', env: 'BRIEF_LAT', label: 'Latitude', help: 'Weather comes from the US National Weather Service; leave empty to skip it.', type: 'text', placeholder: '39.33', max: 20 },
    { key: 'lon', env: 'BRIEF_LON', label: 'Longitude', help: '', type: 'text', placeholder: '-76.62', max: 20 },
    { key: 'userAgent', env: 'NWS_USER_AGENT', label: 'Weather contact', help: 'The National Weather Service asks for a contact in the User-Agent.', type: 'text', placeholder: '(btd, you@example.com)', max: 200 },
    { key: 'freshRssUrl', env: 'FRESHRSS_URL', label: 'FreshRSS address', help: 'Unread items join the brief. Leave empty to skip feeds.', type: 'text', placeholder: 'https://rss.example.com', max: 300 },
    { key: 'freshRssUser', env: 'FRESHRSS_USER', label: 'FreshRSS user', help: '', type: 'text', max: 100 },
    { key: 'freshRssPassword', env: 'FRESHRSS_API_PASS', label: 'FreshRSS API password', help: 'The API password from FreshRSS › Profile, not the sign in password.', type: 'secret' },
    { key: 'spotifyClientId', env: 'SPOTIFY_CLIENT_ID', label: 'Spotify client ID', help: 'A track chosen by the weather. Leave empty to skip music.', type: 'text', max: 100 },
    { key: 'spotifyClientSecret', env: 'SPOTIFY_CLIENT_SECRET', label: 'Spotify client secret', help: '', type: 'secret' },
    { key: 'spotifyFallbackTrack', env: 'SPOTIFY_FALLBACK_TRACK', label: 'Fallback track', help: 'A Spotify track id used when search finds nothing.', type: 'text', max: 40 },
    { key: 'ntfyUrl', env: 'NTFY_URL', label: 'Failure alerts (ntfy topic URL)', help: 'A push when a build fails. Leave empty for no alerts.', type: 'text', placeholder: 'https://ntfy.sh/your-topic', max: 300 },
    { key: 'ntfyToken', env: 'NTFY_TOKEN', label: 'ntfy token', help: '', type: 'secret' },
  ],
  // The Agents tab (server/src/rakazo, docs/RAKAZO.md). Only the instance is needed.
  rakazo: [
    { key: 'url', env: 'RAKAZO_URL', label: 'Rakazo address', help: 'Your self-hosted rakazo, the address you open it at.', type: 'text', placeholder: 'https://a.hax429.me', max: 300 },
    { key: 'publicUrl', env: 'RAKAZO_PUBLIC_URL', label: 'Shown at address', help: 'Where btd re-serves rakazo in its skin. Leave empty: btd uses agents. under its own domain, which keeps rakazo signed in inside btd. Set it only to use another name under btd\'s domain.', type: 'text', placeholder: 'Automatic', max: 300 },
  ],
} satisfies Record<string, Field[]>;
export type ConfigGroup = keyof typeof CONFIG_GROUPS;

const groupSchema = z.enum(Object.keys(CONFIG_GROUPS) as [ConfigGroup, ...ConfigGroup[]]);
const validZone = (value: string) => { try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; } };

export class ServerConfig {
  constructor(readonly store: TaskDatabase, readonly env: Record<string, string | undefined> = process.env) {}
  private saved(group: ConfigGroup): Record<string, string> {
    const row = this.store.db.query('SELECT value FROM meta WHERE key=?').get('config:' + group) as { value: string } | null;
    return row ? JSON.parse(row.value) : {};
  }
  private field(group: ConfigGroup, key: string): Field {
    const field = (CONFIG_GROUPS[group] as Field[]).find((f) => f.key === key);
    if (!field) throw new HttpError(400, `Unknown setting ${key}`);
    return field;
  }
  /** The value in effect: saved, then the environment, then null. */
  get(group: ConfigGroup, key: string): string | null {
    const saved = this.saved(group)[key];
    if (saved !== undefined && saved !== '') return saved;
    const env = this.env[this.field(group, key).env];
    return env !== undefined && env !== '' ? env : null;
  }
  /** Every value in effect, keyed by its environment name, for code that reads env-shaped config. */
  environment(group: ConfigGroup): Record<string, string | undefined> {
    return Object.fromEntries((CONFIG_GROUPS[group] as Field[]).map((f) => [f.env, this.get(group, f.key) ?? undefined]));
  }

  status(group: string) {
    const name = groupSchema.parse(group), saved = this.saved(name);
    return {
      group: name,
      fields: (CONFIG_GROUPS[name] as Field[]).map((f) => {
        const value = this.get(name, f.key);
        const source = saved[f.key] ? 'settings' : value !== null ? 'server' : null;
        return { key: f.key, label: f.label, help: f.help, type: f.type, placeholder: f.placeholder ?? null, source,
          // Secrets never leave the server; only whether one is set and its end.
          value: f.type === 'secret' ? null : value, preview: f.type === 'secret' && value ? '…' + value.slice(-4) : null };
      }),
    };
  }

  /** `values` patches fields; null or an empty string clears the saved value, falling back to the environment. */
  set(value: unknown) {
    const input = z.object({ group: groupSchema, values: z.record(z.string(), z.union([z.string().max(4000), z.boolean(), z.number(), z.null()])) }).strict().parse(value);
    const next = { ...this.saved(input.group) };
    for (const [key, raw] of Object.entries(input.values)) {
      const field = this.field(input.group, key);
      const text = raw === null ? '' : typeof raw === 'boolean' ? (raw ? '1' : '0') : String(raw).trim();
      if (text.length > (field.max ?? 500)) throw new HttpError(400, `${field.label} is too long`);
      if (text && field.type === 'number' && !(Number.isInteger(Number(text)) && Number(text) >= 0 && Number(text) <= 23)) throw new HttpError(400, `${field.label} must be 0 to 23`);
      if (text && field.type === 'zone' && !validZone(text)) throw new HttpError(400, `${text} is not a time zone`);
      if (text && /URL|address/i.test(field.label) && !/^https?:\/\/[^\s]+$/.test(text)) throw new HttpError(400, `${field.label} must be an http(s) address`);
      if (text && input.group === 'rakazo' && (() => { try { const u = new URL(text); return !!u.username || !!u.password; } catch { return true; } })()) throw new HttpError(400, `${field.label} must be a plain address`);
      if (text && (key === 'lat' || key === 'lon') && !/^-?\d{1,3}(\.\d+)?$/.test(text)) throw new HttpError(400, `${field.label} must be a number`);
      if (text) next[key] = text; else delete next[key];
    }
    this.store.db.query('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('config:' + input.group, JSON.stringify(next));
    return this.status(input.group);
  }
}
