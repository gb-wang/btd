import { HttpError } from './contract';
import { localDay } from './brief/brief';
import type { TaskDatabase } from './store';

/**
 * Asking redar to write now. btd runs no AI: the owner's rakazo bot redar writes the screen time
 * report and the Daily Brief (docs/REDAR.md). Rakazo gives a bot one webhook address and key; a
 * POST there starts the bot's routines that have a Webhook trigger. btd sends that POST and
 * nothing else: redar publishes the pages and links them through its own token, as on a schedule.
 */
export type RedarConfig = { url: string | null; key: string | null; timeZone: string };
export type RedarAsked = { at: string; briefDate: string; reportDate: string };
type Transport = (input: Request) => Promise<Response>;

/** A second request this soon after the last is refused, so a double click starts one run. */
const PAUSE_MS = 60_000;
const META = 'redar:asked';
const before = (date: string) => new Date(Date.parse(date + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 10);

export class Redar {
  constructor(readonly store: TaskDatabase, private readonly config: () => RedarConfig, private readonly transport: Transport = (r) => fetch(r)) {}

  /** The days a request covers: today's brief and the report of the day that just finished. */
  days() {
    const briefDate = localDay(this.store.now(), this.config().timeZone).date;
    return { briefDate, reportDate: before(briefDate) };
  }
  asked(): RedarAsked | null {
    const row = this.store.db.query('SELECT value FROM meta WHERE key=?').get(META) as { value: string } | null;
    return row ? JSON.parse(row.value) : null;
  }
  status() {
    const { url, key } = this.config();
    return { configured: !!url && !!key, asked: this.asked(), ...this.days() };
  }

  async ask() {
    const { url, key } = this.config();
    if (!url || !key) throw new HttpError(409, 'Add redar\'s webhook address and key first');
    let address: URL;
    try { address = new URL(url); } catch { throw new HttpError(409, 'Redar\'s webhook address is not a URL'); }
    if (address.protocol !== 'https:' || address.username || address.password) throw new HttpError(409, 'Redar\'s webhook address must be a plain https address');
    const now = this.store.now(), last = this.asked();
    if (last && now.getTime() - Date.parse(last.at) < PAUSE_MS) throw new HttpError(429, 'Redar was asked a moment ago. Give it a minute.');
    const days = this.days();
    let response: Response;
    try {
      response = await this.transport(new Request(address, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ event: 'btd.generate', brief_date: days.briefDate, report_date: days.reportDate }) }));
    } catch {
      throw new HttpError(502, 'Could not reach rakazo');
    }
    if (response.status === 401 || response.status === 403) throw new HttpError(502, 'Rakazo refused the webhook key');
    if (!response.ok) throw new HttpError(502, `Rakazo answered ${response.status}`);
    const answer = await response.json().catch(() => null) as { ignored?: unknown } | null;
    // Rakazo accepts a delivery that starts nothing when no active routine of the bot has a Webhook trigger.
    if (answer?.ignored) throw new HttpError(409, 'Redar has no active routine with a Webhook trigger');
    const asked: RedarAsked = { at: now.toISOString(), ...days };
    this.store.db.query('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(META, JSON.stringify(asked));
    return { configured: true, asked, ...days };
  }
}
