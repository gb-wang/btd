import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { TaskDatabase } from './store';
import { anthropicWriter, openRouterWriter, type ReportWriter } from './screenReport';
import { HttpError } from './contract';

/**
 * The key for daily AI reports, set from Settings: an Anthropic key, or an
 * OpenRouter key that reaches the same Claude Haiku 5.5. It is stored in the
 * server database (mode 600 data directory, inside the backups) and never
 * returned to a client: reads say only the provider and the last four
 * characters. ANTHROPIC_API_KEY or OPENROUTER_API_KEY in the environment
 * still work as a fallback.
 */
export type AiProvider = 'anthropic' | 'openrouter';
export const AI_PROVIDERS: Record<AiProvider, { label: string; prefix: string; format: RegExp }> = {
  anthropic: { label: 'Anthropic', prefix: 'sk-ant-', format: /^sk-ant-[A-Za-z0-9_-]{20,200}$/ },
  openrouter: { label: 'OpenRouter', prefix: 'sk-or-', format: /^sk-or-[A-Za-z0-9_-]{20,200}$/ },
};
const input = z.object({ apiKey: z.string().trim().min(1).max(300), provider: z.enum(['anthropic', 'openrouter']).optional() }).strict();
type Stored = { provider: AiProvider; apiKey: string };

const providerOf = (key: string): AiProvider | null =>
  (Object.keys(AI_PROVIDERS) as AiProvider[]).find((p) => key.startsWith(AI_PROVIDERS[p].prefix)) ?? null;

export class AiKeys {
  private writers = new Map<string, ReportWriter>();
  private readonly environment: Stored | null;
  constructor(readonly store: TaskDatabase, environmentKey: string | null = process.env.ANTHROPIC_API_KEY || process.env.OPENROUTER_API_KEY || null,
    readonly makeWriter: (key: Stored) => ReportWriter = ({ provider, apiKey }) =>
      provider === 'openrouter' ? openRouterWriter(apiKey) : anthropicWriter(new Anthropic({ apiKey }))) {
    const provider = environmentKey ? providerOf(environmentKey) : null;
    this.environment = environmentKey && provider ? { provider, apiKey: environmentKey } : null;
  }

  private stored(account: number): Stored | null {
    const row = this.store.db.query('SELECT value FROM settings WHERE account=? AND key=?').get(account, 'ai-key') as { value: string } | null;
    if (!row) return null;
    const value = JSON.parse(row.value) as Partial<Stored>;
    // Keys saved before providers existed were Anthropic keys.
    return value.apiKey ? { provider: value.provider ?? providerOf(value.apiKey) ?? 'anthropic', apiKey: value.apiKey } : null;
  }
  key(account: number) { return this.stored(account) ?? this.environment; }

  status(account: number) {
    const stored = this.stored(account), key = stored ?? this.environment;
    return { configured: !!key, provider: key?.provider ?? null, source: stored ? 'settings' : key ? 'server' : null, preview: key ? '…' + key.apiKey.slice(-4) : null };
  }
  /** `provider` is the owner's choice in Settings; the key must look like that provider's keys. */
  set(account: number, value: unknown) {
    const { apiKey, provider: chosen } = input.parse(value);
    const provider = chosen ?? providerOf(apiKey);
    if (!provider) throw new HttpError(400, 'Expected an Anthropic (sk-ant-…) or OpenRouter (sk-or-…) API key');
    if (!AI_PROVIDERS[provider].format.test(apiKey)) {
      throw new HttpError(400, `That does not look like an ${AI_PROVIDERS[provider].label} key (${AI_PROVIDERS[provider].prefix}…)`);
    }
    this.store.db.query('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value')
      .run(account, 'ai-key', JSON.stringify({ provider, apiKey } satisfies Stored));
    return this.status(account);
  }
  clear(account: number) {
    this.store.db.query('DELETE FROM settings WHERE account=? AND key=?').run(account, 'ai-key');
    return this.status(account);
  }
  /** One writer per provider and key, so a changed key takes effect on the next report. */
  writer(account: number): ReportWriter | null {
    const key = this.key(account);
    if (!key) return null;
    const id = `${key.provider}|${key.apiKey}`;
    let writer = this.writers.get(id);
    if (!writer) { writer = this.makeWriter(key); this.writers.set(id, writer); }
    return writer;
  }
}
