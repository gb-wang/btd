import { z } from 'zod';
import { HttpError } from './contract';
import type { TaskDatabase } from './store';

/**
 * Where a day's pages are. The owner's rakazo bot redar publishes the Daily Brief and the
 * screen time report as pages on p.hax429.me and tells btd each page's address; btd shows a
 * link beside that day and opens it in its viewer (shell/src-tauri/src/browser.rs). btd never
 * fetches the pages: they sit behind the site's own sign-in. Server wide: btd has one owner.
 */
export const PAGE_KINDS = ['brief', 'screen-report'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];
export type DayPages = { brief?: string; screenReport?: string };
const field = (kind: PageKind): keyof DayPages => kind === 'brief' ? 'brief' : 'screenReport';
const input = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s + 'T12:00:00Z')), 'Invalid date'),
  kind: z.enum(PAGE_KINDS), url: z.string().max(500).nullable(),
}).strict();

export class Pages {
  /** `site` is the origin pages must be on (P_GATE_SITE); with none, any https address is taken. */
  constructor(readonly store: TaskDatabase, private readonly site: () => string | null = () => null) {
    store.db.exec('CREATE TABLE IF NOT EXISTS pages(date TEXT NOT NULL,kind TEXT NOT NULL,url TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(date,kind))');
  }
  /** The address as stored, or a 400 saying why it is refused. */
  check(value: string): string {
    let url: URL;
    try { url = new URL(value); } catch { throw new HttpError(400, 'The page address is not a URL'); }
    if (url.protocol !== 'https:' || url.username || url.password) throw new HttpError(400, 'The page address must be a plain https address');
    const site = this.site();
    if (site && url.origin !== new URL(site).origin) throw new HttpError(400, `Pages must be on ${new URL(site).origin}`);
    return url.toString();
  }
  /** Links a page to a day, replacing that day's page of the same kind; a null address removes it. */
  set(value: unknown) {
    const { date, kind, url } = input.parse(value);
    if (url === null) {
      this.store.db.query('DELETE FROM pages WHERE date=? AND kind=?').run(date, kind);
      return { date, kind, url: null };
    }
    const checked = this.check(url);
    this.store.db.query('INSERT INTO pages VALUES (?,?,?,?) ON CONFLICT(date,kind) DO UPDATE SET url=excluded.url,at=excluded.at')
      .run(date, kind, checked, this.store.now().toISOString());
    return { date, kind, url: checked };
  }
  get(date: string, kind: PageKind): string | null {
    return (this.store.db.query('SELECT url FROM pages WHERE date=? AND kind=?').get(date, kind) as { url: string } | null)?.url ?? null;
  }
  range(from: string, to: string): Map<string, DayPages> {
    const days = new Map<string, DayPages>();
    for (const row of this.store.db.query('SELECT date,kind,url FROM pages WHERE date>=? AND date<=?').all(from, to) as { date: string; kind: PageKind; url: string }[]) {
      days.set(row.date, { ...days.get(row.date), [field(row.kind)]: row.url });
    }
    return days;
  }
}
