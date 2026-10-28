import { btdTaskSchema, linkWouldCycle, type BtdTask } from '../../../shared/lib/btdTask';
import { TaskDatabase } from '../store';
import { ScreenTimeDatabase, screenDayInput } from '../screenTime';
import { summarizeScreenTimeDay, totalsBy } from '../../../shared/lib/screenTime';
import { eventSchema, historySchema } from '../contract';
import { sha256 } from './archive';
import { planTransfer } from './plan';

const uuid = (seed: string) => {
  const hex = sha256(seed);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/** Only applies an exact approved plan to an empty destination, in one transaction. */
export function importTransfer(store: TaskDatabase, archive: { data: any; files: Map<string, Buffer>; backupHash: string }, approvedPlan: string, transferAt: string, timezone: string) {
  const { data, files, backupHash } = archive;
  const plan = planTransfer(data, backupHash, transferAt, timezone);
  if (plan.planHash !== approvedPlan) throw new Error('The approved transfer plan does not match this archive');
  if (plan.manifest.totals.blocking) throw new Error('The transfer plan has unresolved blockers');
  const screen = new ScreenTimeDatabase(store);
  const marker = store.db.query("SELECT value FROM meta WHERE key='bkemo-transfer'").get() as { value: string } | null;
  if (marker) {
    const receipt = JSON.parse(marker.value);
    if (receipt.planHash !== plan.planHash) throw new Error('A different migration has already been applied');
    return { ...receipt, replayed: true };
  }
  if ((store.db.query('SELECT count(*) AS n FROM accounts').get() as { n: number }).n) throw new Error('Destination must be empty before transfer');
  if (!/^pbkdf2:[0-9a-f]{32}:[0-9a-f]{128}$/.test(plan.owner.password)) throw new Error('Unsupported source owner password format');
  return store.db.transaction(() => {
    store.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run(plan.owner.name, plan.owner.password);
    const retained = plan.manifest.entries.filter((entry) => entry.after !== null);
    const selected = new Set(retained.map((entry) => entry.portableId));
    let attachmentCount = 0, eventCount = 0, historyCount = 0, relationCount = 0;
    const links: { childId: string; parentId: string }[] = [];
    const tasks: BtdTask[] = [];
    for (const entry of retained) {
      const source = data.notes.find((note: any) => note.portableId === entry.portableId);
      const attachments = data.attachments.filter((file: any) => file.notePortableId === entry.portableId).map((file: any) => {
        const bytes = files.get(file.archivePath);
        if (!bytes || bytes.length !== Number(file.size)) throw new Error('Missing or mismatched retained attachment');
        attachmentCount++;
        return store.upload(1, file.name, file.type || 'application/octet-stream', bytes, file.portableId);
      });
      const parents = new Set<string>();
      if (source.parentPortableId && selected.has(source.parentPortableId)) parents.add(source.parentPortableId);
      for (const link of data.references) if (link.kind === 'subtask' && link.fromPortableId === entry.portableId && selected.has(link.toPortableId)) parents.add(link.toPortableId);
      for (const parentId of parents) {
        if (linkWouldCycle(entry.portableId, parentId, links)) throw new Error('Imported parent links would form a cycle');
        links.push({ childId: entry.portableId, parentId }); relationCount++;
      }
      const task = btdTaskSchema.parse({ ...entry.after, id: entry.id, portableId: entry.portableId, revision: 1,
        attachments, parentIds: [...parents], calendarEventId: source.metadata?.btd?.calendarEventId ?? null, updatedAt: source.updatedAt });
      store.db.query('INSERT INTO tasks(id,account,portable,snapshot) VALUES (?,1,?,?)').run(task.id, task.portableId, '{}');
      task.revision = Number(store.db.query('INSERT INTO changes(account,taskId,portable,snapshot) VALUES (1,?,?,NULL)').run(task.id, task.portableId).lastInsertRowid);
      store.db.query('UPDATE tasks SET snapshot=? WHERE id=?').run(JSON.stringify(task), task.id);
      store.db.query('UPDATE changes SET snapshot=? WHERE seq=?').run(JSON.stringify(task), task.revision);
      tasks.push(task);
      for (const [index, event] of (data.taskEvents ?? []).entries()) {
        if (event.notePortableId !== task.portableId) continue;
        // Deleted and estimated legacy events remain in the recovery archive;
        // they must not become fabricated canonical stage transitions.
        if (event.estimated || !['backlog', 'todo', 'doing', 'done'].includes(event.to)) continue;
        const payload = eventSchema.parse({ id: uuid(`${backupHash}:event:${index}`), taskId: task.portableId,
          from: ['backlog', 'todo', 'doing', 'done'].includes(event.from) ? event.from : null, to: event.to, at: event.at });
        store.db.query("INSERT INTO audit(account,id,task,kind,payload) VALUES (1,?,?,'event',?)").run(payload.id, task.portableId, JSON.stringify(payload));
        eventCount++;
      }
      for (const history of data.histories ?? []) {
        if (history.notePortableId !== task.portableId) continue;
        const payload = historySchema.parse({ id: history.portableId, taskId: task.portableId, at: history.createdAt,
          reason: `Imported bkemo history version ${history.version}`, snapshot: null,
          losses: [{ field: 'legacyContent', value: history.content, at: history.createdAt }, { field: 'legacyMetadata', value: history.metadata, at: history.createdAt }] });
        store.db.query("INSERT INTO audit(account,id,task,kind,payload) VALUES (1,?,?,'history',?)").run(payload.id, task.portableId, JSON.stringify(payload));
        historyCount++;
      }
    }
    for (const device of data.screenTime?.devices ?? []) {
      store.db.query('INSERT INTO screenDevices(account,device,name,version,lastUpload,connected) VALUES (1,?,?,?,?,0)').run(device.deviceId, device.name, device.trackerVersion, device.lastUploadAt);
    }
    let spanCount = 0, legacyOverlapCount = 0;
    for (const day of data.screenTime?.days ?? []) {
      const device = data.screenTime.devices.find((value: any) => value.deviceId === day.deviceKey);
      if (!device) throw new Error('A recorded day is missing its device');
      const payload = screenDayInput.parse({ ...day, deviceId: device.deviceId, deviceName: device.name, trackerVersion: device.trackerVersion });
      // Old bkemo accepted overlapping samples. Preserve those historical bytes
      // and totals; fresh uploads continue to use the stricter active validator.
      screen.upload(1, { ...payload, spans: [] });
      const ordered = [...payload.spans].sort((a, b) => a.start - b.start);
      for (let i = 0; i < ordered.length; i++) {
        const span = ordered[i];
        if (span.start < payload.dayStart || span.end > payload.dayEnd || span.end <= span.start) throw new Error('Historical span falls outside its day');
        if (i > 0 && ordered[i - 1].end > span.start) legacyOverlapCount++;
      }
      const summary = { ...summarizeScreenTimeDay(payload.spans, payload.dayStart), windows: totalsBy(payload.spans, (span) => span.title ?? span.appName, (span) => span.title ?? span.appName) };
      if (summary.total !== day.totalSeconds) throw new Error('Screen time duration changed during migration');
      store.db.query('UPDATE screenDays SET payload=? WHERE account=1 AND device=? AND date=?').run(JSON.stringify({ ...payload, summary }), device.deviceId, day.date);
      spanCount += day.spans.length;
    }
    for (const icon of data.screenTime?.icons ?? []) screen.putIcons(1, { [icon.bundleId]: icon.pngBase64 });
    for (const report of data.screenTime?.reports ?? []) {
      const { accountPortableId: _, ...payload } = report;
      store.db.query('INSERT INTO screenReports(account,date,payload) VALUES (1,?,?)').run(report.date, JSON.stringify(payload));
    }
    // A retired recorder is not paired to btd. Fresh clients authenticate anew.
    for (const device of data.screenTime?.devices ?? []) store.db.query('UPDATE screenDevices SET lastUpload=?,connected=0 WHERE account=1 AND device=?').run(device.lastUploadAt, device.deviceId);
    const receipt = { planHash: plan.planHash, backupHash, transferAt, timezone, sourceNotes: data.notes.length,
      tasks: tasks.length, omittedNotes: plan.manifest.totals.purge, attachments: attachmentCount, relations: relationCount,
      events: eventCount, histories: historyCount, screenDays: data.screenTime?.days?.length ?? 0, screenSpans: spanCount,
      screenIcons: data.screenTime?.icons?.length ?? 0, historicalReports: data.screenTime?.reports?.length ?? 0, legacyOverlapCount };
    store.db.query("INSERT INTO meta(key,value) VALUES ('bkemo-transfer',?)").run(JSON.stringify(receipt));
    if ((store.db.query('PRAGMA foreign_key_check').all()).length) throw new Error('Imported database failed foreign key checks');
    return { ...receipt, replayed: false };
  })();
}
