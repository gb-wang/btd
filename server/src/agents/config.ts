/**
 * Where Hermes is and how to speak to it: the API server address, the dashboard address
 * and its session token, the directories media may be served from, and one API key per
 * profile. Saved in the browser under Settings › Agents; the environment is the fallback
 * (HERMES_API_URL, HERMES_DASHBOARD_URL, HERMES_DASHBOARD_SESSION_TOKEN, HERMES_MEDIA_ROOTS,
 * HERMES_API_KEY for the default profile and HERMES_API_KEY_<PROFILE> for the others).
 * Secrets are write only: reads say whether one is set and how it ends.
 */
import { z } from 'zod';
import { HttpError } from '../contract';
import type { TaskDatabase } from '../store';
import { AGENT_COLORS, type AgentProfile, type AgentsSettings } from '../../../shared/lib/agents';

const META_KEY = 'config:agents';
const profileName = z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'A profile name is lowercase letters, digits, - and _');
const httpUrl = z.string().trim().max(300).regex(/^https?:\/\/[^\s/]+(?::\d+)?(?:\/[^\s]*)?$/, 'Must be an http(s) address');
const stored = z.object({
  apiUrl: z.string().optional(), dashboardUrl: z.string().optional(), dashboardToken: z.string().optional(), mediaRoots: z.array(z.string()).optional(),
  profiles: z.array(z.object({ name: z.string(), label: z.string().optional(), description: z.string().optional(), color: z.string().optional(), key: z.string().optional() })).optional(),
});
type Stored = z.infer<typeof stored>;

export type ResolvedProfile = AgentProfile & { key: string | null };
export type ResolvedConfig = { apiUrl: string | null; dashboardUrl: string | null; dashboardToken: string | null; mediaRoots: string[]; profiles: ResolvedProfile[] };

const DEFAULT_API = 'http://127.0.0.1:8642';
const DEFAULT_DASHBOARD = 'http://127.0.0.1:9119';
const titleCase = (name: string) => name === 'default' ? 'Chief' : name.charAt(0).toUpperCase() + name.slice(1);
const trimSlash = (url: string) => url.replace(/\/+$/, '');

export class AgentsConfig {
  constructor(readonly store: TaskDatabase, readonly env: Record<string, string | undefined> = process.env) {}

  private saved(): Stored {
    const row = this.store.db.query('SELECT value FROM meta WHERE key=?').get(META_KEY) as { value: string } | null;
    if (!row) return {};
    try { return stored.parse(JSON.parse(row.value)); } catch { return {}; }
  }
  private write(next: Stored) {
    this.store.db.query('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(META_KEY, JSON.stringify(next));
  }
  private envKeys(): Record<string, string> {
    const keys: Record<string, string> = {};
    if (this.env.HERMES_API_KEY) keys.default = this.env.HERMES_API_KEY;
    for (const [name, value] of Object.entries(this.env)) {
      const match = /^HERMES_API_KEY_([A-Z0-9_]+)$/.exec(name);
      if (match && value) keys[match[1]!.toLowerCase()] = value;
    }
    return keys;
  }

  /** Everything in effect: saved values first, then the environment. */
  resolve(): ResolvedConfig {
    const saved = this.saved(), envKeys = this.envKeys();
    const names = new Set<string>([...(saved.profiles ?? []).map((p) => p.name), ...Object.keys(envKeys)]);
    const profiles = [...names].map((name, index) => {
      const own = saved.profiles?.find((p) => p.name === name);
      const key = own?.key || envKeys[name] || null;
      return { name, label: own?.label?.trim() || titleCase(name), description: own?.description ?? '', color: own?.color || AGENT_COLORS[index % AGENT_COLORS.length]!, hasKey: !!key, key };
    });
    // The default profile comes first; the rest keep the order they were added in.
    profiles.sort((a, b) => (a.name === 'default' ? -1 : 0) - (b.name === 'default' ? -1 : 0));
    const roots = saved.mediaRoots?.length ? saved.mediaRoots : (this.env.HERMES_MEDIA_ROOTS ?? '').split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
    return {
      apiUrl: trimSlash(saved.apiUrl || this.env.HERMES_API_URL || ''), dashboardUrl: trimSlash(saved.dashboardUrl || this.env.HERMES_DASHBOARD_URL || '') || null,
      dashboardToken: saved.dashboardToken || this.env.HERMES_DASHBOARD_SESSION_TOKEN || null, mediaRoots: roots, profiles,
    };
  }
  /** The configured profile, or 404. */
  profile(name: string): ResolvedProfile {
    const found = this.resolve().profiles.find((p) => p.name === name);
    if (!found) throw new HttpError(404, `No profile named ${name}`);
    return found;
  }
  /** Every secret this server holds for Hermes, so message text never echoes one. */
  knownSecrets(): string[] {
    const config = this.resolve();
    return [...config.profiles.map((p) => p.key), config.dashboardToken].filter((v): v is string => !!v);
  }

  /** The settings page's view; every secret is a preview. */
  settings(): AgentsSettings {
    const saved = this.saved(), config = this.resolve(), envKeys = this.envKeys();
    const source = (own: string | undefined, env: string | undefined) => own ? 'settings' as const : env ? 'server' as const : null;
    return {
      apiUrl: { value: config.apiUrl || DEFAULT_API, source: source(saved.apiUrl, this.env.HERMES_API_URL) },
      dashboardUrl: { value: config.dashboardUrl ?? DEFAULT_DASHBOARD, source: source(saved.dashboardUrl, this.env.HERMES_DASHBOARD_URL) },
      dashboardToken: { set: !!config.dashboardToken, preview: config.dashboardToken ? '…' + config.dashboardToken.slice(-4) : null, source: source(saved.dashboardToken, this.env.HERMES_DASHBOARD_SESSION_TOKEN) },
      mediaRoots: { value: config.mediaRoots, source: source(saved.mediaRoots?.length ? 'x' : undefined, this.env.HERMES_MEDIA_ROOTS) },
      profiles: config.profiles.map(({ key, ...profile }) => ({ ...profile, keyPreview: key ? '…' + key.slice(-4) : null,
        keySource: saved.profiles?.find((p) => p.name === profile.name)?.key ? 'settings' : envKeys[profile.name] ? 'server' : null })),
    };
  }

  /** Patches the connection; null or '' clears a saved value so the environment applies again. */
  setConnection(value: unknown): AgentsSettings {
    const input = z.object({ apiUrl: z.union([httpUrl, z.literal(''), z.null()]).optional(), dashboardUrl: z.union([httpUrl, z.literal(''), z.null()]).optional(),
      dashboardToken: z.union([z.string().max(1000), z.null()]).optional(), mediaRoots: z.union([z.array(z.string().trim().min(1).max(500)).max(20), z.null()]).optional() }).strict().parse(value);
    const next = { ...this.saved() };
    const apply = <K extends 'apiUrl' | 'dashboardUrl' | 'dashboardToken'>(key: K) => {
      if (input[key] === undefined) return;
      const text = (input[key] ?? '').toString().trim();
      if (text) next[key] = text; else delete next[key];
    };
    apply('apiUrl'); apply('dashboardUrl'); apply('dashboardToken');
    if (input.mediaRoots !== undefined) {
      const roots = (input.mediaRoots ?? []).filter((r) => r.startsWith('/'));
      if (roots.length) next.mediaRoots = roots; else delete next.mediaRoots;
    }
    this.write(next);
    return this.settings();
  }

  /** Adds or edits one bot. A key is kept when none is sent; null removes the saved key. */
  setProfile(value: unknown): AgentsSettings {
    const input = z.object({ name: profileName, label: z.string().trim().max(60).optional(), description: z.string().trim().max(1000).optional(),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), key: z.union([z.string().max(1000), z.null()]).optional() }).strict().parse(value);
    const next = { ...this.saved() };
    const profiles = [...(next.profiles ?? [])];
    const index = profiles.findIndex((p) => p.name === input.name);
    const own = index >= 0 ? { ...profiles[index]! } : { name: input.name };
    if (input.label !== undefined) { if (input.label) own.label = input.label; else delete own.label; }
    if (input.description !== undefined) own.description = input.description;
    if (input.color) own.color = input.color.toLowerCase();
    if (input.key !== undefined) { const key = (input.key ?? '').trim(); if (key) own.key = key; else delete own.key; }
    if (index >= 0) profiles[index] = own; else profiles.push(own);
    next.profiles = profiles;
    this.write(next);
    return this.settings();
  }

  removeProfile(value: unknown): AgentsSettings {
    const input = z.object({ name: profileName }).strict().parse(value);
    const next = { ...this.saved() };
    next.profiles = (next.profiles ?? []).filter((p) => p.name !== input.name);
    if (!next.profiles.length) delete next.profiles;
    this.write(next);
    return this.settings();
  }
}
