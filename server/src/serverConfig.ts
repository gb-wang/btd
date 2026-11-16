import { z } from 'zod';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';

/**
 * Server settings the owner edits in the browser instead of config/server.env:
 * the Google OAuth client, the brief's time zone, redar's webhook and the rakazo address. A value saved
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
  // redar (rakazo) writes the brief and posts its weather; btd only needs to know which day an instant belongs to.
  brief: [
    { key: 'timeZone', env: 'BRIEF_TZ', label: 'Time zone', help: 'Decides which day is today for the brief and the calendar.', type: 'zone', placeholder: 'America/New_York' },
  ],
  // Asking redar to write now (redar.ts): the webhook rakazo gives the bot, from a routine's Webhook trigger.
  redar: [
    { key: 'webhook', env: 'REDAR_WEBHOOK_URL', label: 'Webhook address', help: 'From a Webhook trigger on redar\'s routines in rakazo. btd posts here when you choose Generate both.', type: 'text', placeholder: 'https://a.hax429.me/api/v1/bots/…/webhook', max: 300 },
    { key: 'webhookKey', env: 'REDAR_WEBHOOK_KEY', label: 'Webhook key', help: 'Shown beside the address in rakazo. Stored on the server, never sent to apps.', type: 'secret' },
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
      if (text) next[key] = text; else delete next[key];
    }
    this.store.db.query('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('config:' + input.group, JSON.stringify(next));
    return this.status(input.group);
  }
}
