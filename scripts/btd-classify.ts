#!/usr/bin/env bun
/**
 * btd conversion dry run (docs/plans/BTD.md, T5). Read-only by construction:
 * it reads legacy notes, classifies each with shared/lib/btdClassifier.ts and
 * writes a manifest + report for the owner. It never writes to a database.
 *
 *   bun scripts/btd-classify.ts --input notes.json [--out dir]
 *   bun scripts/btd-classify.ts --database-url postgres://…@localhost/db [--out dir]
 *
 *   --timezone <IANA>      account timezone for legacy dueDate (default: system)
 *   --transfer-at <ISO>    when unknown archive/deletion clocks start (default: now)
 *   --out <dir>            default .btd-evidence/<timestamp> (git-ignored)
 *
 * Only local databases are accepted (a restored dump, never production). The
 * report holds first lines of real notes: keep it out of Git and logs.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    input: { type: 'string' },
    'database-url': { type: 'string' },
    timezone: { type: 'string' },
    'transfer-at': { type: 'string' },
    out: { type: 'string' },
  },
});

// Set before anything formats a date: legacy dueDate instants are read here.
if (args.timezone) process.env.TZ = args.timezone;
const { buildManifest, renderManifest } = await import('../shared/lib/btdClassifier');
const { parseLineTasks } = await import('../shared/lib/lineTasks');
type LegacyNote = import('../shared/lib/btdClassifier').LegacyNote;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '']);

/** Refuses anything but a local server or socket. */
export function assertLocalDatabase(url: string): void {
  const parsed = new URL(url);
  const host = parsed.hostname || parsed.searchParams.get('host') || '';
  if (!LOCAL_HOSTS.has(host) && !host.startsWith('/')) {
    throw new Error(`Refusing ${parsed.hostname}: the dry run only reads a local database (a restored dump).`);
  }
}

const hashTaskKey = (lineKey: string) => createHash('sha1').update(lineKey).digest('hex').slice(0, 16);

async function fromDatabase(url: string): Promise<LegacyNote[]> {
  assertLocalDatabase(url);
  const { SQL } = await import('bun');
  const sql = new SQL(url);
  try {
    return await sql.begin('read only', async (tx) => {
      const notes = await tx`
        select n.id, n."portableId"::text as "portableId", n."accountId", n.type, n.content, n."isArchived", n."isRecycle",
               n."isImportant", n."dueDate", n."completedAt", n."createdAt", n."updatedAt", n.metadata,
               coalesce((select array_agg(t.name order by t.name) from "tagsToNote" tn join tag t on t.id = tn."tagId" where tn."noteId" = n.id), '{}') as tags,
               (select count(*)::int from attachments a where a."noteId" = n.id) as "attachmentCount",
               (select count(*)::int from notes c where c."parentNoteId" = n.id) as "childCount",
               (select count(*)::int from "noteReference" r where r."fromNoteId" = n.id or r."toNoteId" = n.id) as "referenceCount"
        from notes n order by n.id`;
      const events = await tx`
        select distinct on ("noteId", "taskKey") "noteId", "taskKey", at
        from "taskEvent" where "to" = 'done' and not estimated
        order by "noteId", "taskKey", at desc`;
      const doneAt = new Map<string, string>(events.map((e: { noteId: number; taskKey: string; at: Date }) => [`${e.noteId}:${e.taskKey}`, e.at.toISOString()]));
      return notes.map((n: Record<string, any>): LegacyNote => {
        const ids: Record<string, string> = n.metadata?.lineTaskIds ?? {};
        const doneTransitions: Record<string, string> = {};
        for (const task of parseLineTasks(n.content, new Date(n.updatedAt))) {
          const at = doneAt.get(`${n.id}:${ids[task.key] ?? hashTaskKey(task.key)}`);
          if (at) doneTransitions[task.key] = at;
        }
        const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
        return {
          id: n.id, portableId: n.portableId, accountId: n.accountId, type: n.type, content: n.content,
          isArchived: n.isArchived, isRecycle: n.isRecycle, isImportant: n.isImportant,
          dueDate: iso(n.dueDate), completedAt: iso(n.completedAt), createdAt: iso(n.createdAt)!, updatedAt: iso(n.updatedAt)!,
          tags: n.tags, attachmentCount: n.attachmentCount, childCount: n.childCount, referenceCount: n.referenceCount, doneTransitions,
        };
      });
    });
  } finally {
    await sql.close();
  }
}

async function main() {
  const url = args['database-url'];
  if (!args.input && !url) throw new Error('Pass --input <notes.json> or --database-url <local url>.');
  const notes: LegacyNote[] = args.input ? JSON.parse(readFileSync(args.input, 'utf8')) : await fromDatabase(url!);
  const transferAt = args['transfer-at'] ?? new Date().toISOString();
  const manifest = buildManifest(notes, {
    transferAt,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    source: args.input ? `file ${args.input}` : `local database ${new URL(url!).pathname.slice(1)}`,
  });
  const out = args.out ?? join('.btd-evidence', manifest.generatedAt.replace(/[:.]/g, '-'));
  mkdirSync(out, { recursive: true, mode: 0o700 });
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  writeFileSync(join(out, 'report.md'), renderManifest(manifest), { mode: 0o600 });
  const t = manifest.totals;
  console.log(`${t.total} notes: ${t.convert} convert, ${t['convert-archived']} convert archived, ${t.purge} purge, ${t.blocking} blocking`);
  console.log(`Wrote ${join(out, 'manifest.json')} and report.md. Nothing was changed.`);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
