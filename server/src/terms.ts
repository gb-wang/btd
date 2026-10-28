import { z } from 'zod';
import { termStats, suggestAliases, type TermLine, type TermSettings } from '@btd/shared/terms';
import { TaskDatabase } from './store';

export class Words {
  constructor(readonly store: TaskDatabase) {}
  settings(account: number): Required<TermSettings> {
    const row = this.store.db.query('SELECT value FROM settings WHERE account=? AND key=?').get(account,'words') as { value: string } | null;
    return { stopWords: [], aliases: {}, distinct: [], includeTags: false, ...(row ? JSON.parse(row.value) : {}) };
  }
  update(account: number, value: unknown) {
    const word = z.string().trim().toLowerCase().min(1).max(100);
    const input = z.discriminatedUnion('action',[
      z.object({ action: z.literal('hide'), from: word }), z.object({ action: z.literal('unhide'), from: word }),
      z.object({ action: z.literal('merge'), from: word, to: word }), z.object({ action: z.literal('distinct'), from: word, to: word }),
      z.object({ action: z.literal('includeTags'), includeTags: z.boolean() }),
    ]).parse(value);
    const next = this.settings(account);
    if (input.action === 'hide') next.stopWords = [...new Set([...next.stopWords,input.from])].slice(-500);
    if (input.action === 'unhide') next.stopWords = next.stopWords.filter((s) => s !== input.from);
    if (input.action === 'merge') next.aliases = { ...next.aliases, [input.from]: input.to };
    if (input.action === 'distinct') next.distinct = [...new Set([...next.distinct,[input.from,input.to].sort().join('|')])].slice(-500);
    if (input.action === 'includeTags') next.includeTags = input.includeTags;
    this.store.db.query('INSERT INTO settings VALUES (?,?,?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value').run(account,'words',JSON.stringify(next));
    return next;
  }
  get(account: number, query: URLSearchParams) {
    const input = z.object({ range: z.enum(['30d','90d','1y','all']).default('30d'), scope: z.enum(['open','done','all']).default('all'), utcOffsetMinutes: z.coerce.number().int().min(-840).max(840).default(0), tag: z.string().optional() }).parse(Object.fromEntries(query));
    const now = this.store.now(), offset = input.utcOffsetMinutes * 60000;
    const day = (date: string) => new Date(Date.parse(date)+offset).toISOString().slice(0,10);
    const today = day(now.toISOString()), days = { '30d':30,'90d':90,'1y':365,all:0 }[input.range];
    const from = days ? new Date(Date.parse(today+'T00:00:00Z')-(days-1)*86400000).toISOString().slice(0,10) : null;
    const lines: TermLine[] = this.store.tasks(account).filter((t) => !t.deletedAt && (!from || day(t.recordedAt)>=from)
      && (input.scope==='all' || (input.scope==='done')===(t.stage==='done')) && (!input.tag || t.tags.includes(input.tag))).map((t) => ({
        text:t.title+' '+t.notes, status:t.stage==='todo'?'open':t.stage,createdAt:day(t.recordedAt),doneAt:t.finishedAt?day(t.finishedAt):null,due:t.due,tags:t.tags,
      }));
    const settings = this.settings(account), stats = termStats(lines,{settings,today});
    return { ...stats, suggestions:suggestAliases(stats.terms,settings),settings,today,generatedAt:now.toISOString() };
  }
}
