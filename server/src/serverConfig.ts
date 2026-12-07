import { z } from 'zod';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';

/**
 * Server settings the owner edits in the browser instead of config/server.env:
 * the Google OAuth client and the owner's time zone. A value saved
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
  // The owner's time zone: which day an instant belongs to, for the calendar, MCP and archiving.
  owner: [
    { key: 'timeZone', env: 'BRIEF_TZ', label: 'Time zone', help: 'Decides which day is today for the calendar and agents.', type: 'zone', placeholder: 'America/New_York' },
  ],
} satisfies Record<string, Field[]>;
export type ConfigGroup = keyof typeof CONFIG_GROUPS;
/** Where a group is stored: the owner's time zone keeps the key it had as the brief's (ADR 0006). */
const STORED_AS: Partial<Record<ConfigGroup, string>> = { owner: 'brief' };

const groupSchema = z.enum(Object.keys(CONFIG_GROUPS) as [ConfigGroup, ...ConfigGroup[]]);
const validZone = (value: string) => { try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; } };

export class ServerConfig {
  constructor(readonly store: TaskDatabase, readonly env: Record<string, string | undefined> = process.env) {}
  private saved(group: ConfigGroup): Record<string, string> {
    const row = this.store.db.query('SELECT value FROM meta WHERE key=?').get('config:' + (STORED_AS[group] ?? group)) as { value: string } | null;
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
      if (text) next[key] = text; else delete next[key];
    }
    this.store.db.query('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('config:' + (STORED_AS[input.group] ?? input.group), JSON.stringify(next));
    return this.status(input.group);
  }
}
