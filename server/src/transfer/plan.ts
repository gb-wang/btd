import { createHash } from 'node:crypto';
import { buildManifest, type LegacyNote } from '../../../shared/lib/btdClassifier';
import { parseLineTasks } from '../../../shared/lib/lineTasks';
import { sha256 } from './archive';

export function planTransfer(data: any, backupHash: string, transferAt: string, timezone: string) {
  if (process.env.TZ !== timezone) throw new Error('Set TZ to the migration timezone before starting.');
  const owner = data.accounts.find((account: any) => account.role === 'superadmin');
  if (!owner || data.accounts.filter((account: any) => account.role === 'superadmin').length !== 1) throw new Error('Expected exactly one primary owner');
  const foreignData = data.notes.some((note: any) => note.accountPortableId !== owner.portableId)
    || Object.values(data.screenTime ?? {}).some((rows: any) => rows.some((row: any) => row.accountPortableId !== owner.portableId));
  if (foreignData) throw new Error('Another account owns records; migration needs an explicit account mapping');
  if (data.exportWarnings?.length) throw new Error('The source export has unresolved warnings');
  const notes: LegacyNote[] = data.notes.map((note: any) => {
    const doneTransitions: Record<string, string> = {};
    for (const task of parseLineTasks(note.content, new Date(note.updatedAt))) {
      const key = note.metadata?.lineTaskIds?.[task.key] ?? createHash('sha1').update(task.key).digest('hex').slice(0, 16);
      const events = (data.taskEvents ?? []).filter((event: any) => event.notePortableId === note.portableId && event.taskKey === key && event.to === 'done' && !event.estimated).sort((a: any, b: any) => b.at.localeCompare(a.at));
      if (events[0]) doneTransitions[task.key] = events[0].at;
    }
    return { ...note, id: note.sourceId, accountId: 1,
      tags: data.tagsToNote.filter((tag: any) => tag.notePortableId === note.portableId).map((tag: any) => data.tags.find((value: any) => value.portableId === tag.tagPortableId)?.name).filter(Boolean),
      attachmentCount: data.attachments.filter((file: any) => file.notePortableId === note.portableId).length,
      childCount: data.notes.filter((child: any) => child.parentPortableId === note.portableId).length,
      referenceCount: data.references.filter((link: any) => link.fromPortableId === note.portableId || link.toPortableId === note.portableId).length,
      doneTransitions };
  });
  const manifest = buildManifest(notes, { transferAt, timezone, source: `encrypted backup SHA256 ${backupHash}`, generatedAt: transferAt });
  const planHash = sha256(JSON.stringify({ backupHash, manifest }));
  return { owner, notes, manifest, planHash, backupHash, transferAt, timezone };
}
