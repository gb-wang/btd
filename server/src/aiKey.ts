import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import type { TaskDatabase } from './store';
import { anthropicWriter, type ReportWriter } from './screenReport';

/**
 * The owner's Anthropic API key, set from Settings. It is stored in the
 * server database (mode 600 data directory, inside the backups) and never
 * returned to a client: reads say only whether a key is set and its last four
 * characters. ANTHROPIC_API_KEY in the environment still works as a fallback.
 */
const keyFormat = z.string().trim().regex(/^sk-ant-[A-Za-z0-9_-]{20,200}$/, 'Expected an Anthropic API key (sk-ant-…)');

export class AiKeys {
  private writers = new Map<string, ReportWriter>();
  constructor(readonly store: TaskDatabase, readonly environmentKey: string | null = process.env.ANTHROPIC_API_KEY || null,
    readonly makeWriter: (key: string) => ReportWriter = (key) => anthropicWriter(new Anthropic({ apiKey: key }))) {}

  private stored(account: number): string | null {
    const row = this.store.db.query('SELECT value FROM settings WHERE account=? AND key=?').get(account, 'ai-key') as { value: string } | null;
    return row ? (JSON.parse(row.value) as { apiKey: string }).apiKey : null;
  }
  key(account: number) { return this.stored(account) ?? this.environmentKey; }

  status(account: number) {
    const stored = this.stored(account), key = stored ?? this.environmentKey;
    return { configured: !!key, source: stored ? 'settings' : key ? 'server' : null, preview: key ? '…' + key.slice(-4) : null };
  }
  set(account: number, value: unknown) {
    const apiKey = keyFormat.parse(z.object({ apiKey: z.string() }).strict().parse(value).apiKey);
    this.store.db.query('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value').run(account, 'ai-key', JSON.stringify({ apiKey }));
    return this.status(account);
  }
  clear(account: number) {
    this.store.db.query('DELETE FROM settings WHERE account=? AND key=?').run(account, 'ai-key');
    return this.status(account);
  }
  /** One writer per key, so a changed key takes effect on the next report. */
  writer(account: number): ReportWriter | null {
    const key = this.key(account);
    if (!key) return null;
    let writer = this.writers.get(key);
    if (!writer) { writer = this.makeWriter(key); this.writers.set(key, writer); }
    return writer;
  }
}
