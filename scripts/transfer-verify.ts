import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { readBk, sha256 } from '../server/src/transfer/archive';
import { planTransfer } from '../server/src/transfer/plan';
import { TaskDatabase } from '../server/src/store';
import { ScreenTimeDatabase } from '../server/src/screenTime';

const { values } = parseArgs({ options: { backup: { type: 'string' }, recovery: { type: 'string' }, database: { type: 'string' } } });
if (!values.backup || !values.recovery || !values.database || !process.env.TZ || !process.env.BTD_TRANSFER_PASSPHRASE) throw new Error('Missing archive, recovery key, database, timezone or passphrase');
const archive = readBk(await readFile(values.backup), await readFile(values.recovery), process.env.BTD_TRANSFER_PASSPHRASE);
const store = new TaskDatabase(values.database);
try {
  const row = store.db.query("SELECT value FROM meta WHERE key='bkemo-transfer'").get() as { value: string } | null;
  assert.ok(row, 'Migration receipt must exist');
  const receipt = JSON.parse(row.value);
  const plan = planTransfer(archive.data, archive.backupHash, receipt.transferAt, process.env.TZ);
  assert.equal(receipt.planHash, plan.planHash);
  const retained = plan.manifest.entries.filter((entry) => entry.after);
  assert.equal(store.tasks(1).length, retained.length);
  let verifiedFiles = 0;
  for (const entry of retained) {
    const task = store.task(1, entry.portableId);
    assert.equal(task.id, entry.id);
    for (const [field, value] of Object.entries(entry.after!)) assert.deepEqual(task[field as keyof typeof task], value, `Task field ${field} must survive transfer`);
    const source = archive.data.notes.find((note: any) => note.portableId === task.portableId);
    assert.equal(task.updatedAt, source.updatedAt);
    const files = archive.data.attachments.filter((file: any) => file.notePortableId === task.portableId);
    assert.equal(task.attachments.length, files.length);
    for (let i = 0; i < files.length; i++) {
      assert.equal(sha256(store.file(1, task.attachments[i].id).bytes), sha256(archive.files.get(files[i].archivePath)!));
      verifiedFiles++;
    }
  }
  for (const day of archive.data.screenTime?.days ?? []) {
    const row = store.db.query('SELECT payload FROM screenDays WHERE account=1 AND device=? AND date=?').get(day.deviceKey, day.date) as { payload: string };
    assert.ok(row);
    const payload = JSON.parse(row.payload);
    assert.deepEqual(payload.spans, day.spans, 'Historical recorder spans must survive byte for byte as JSON values');
    assert.equal(payload.summary.total, day.totalSeconds);
    assert.equal(payload.timeZone, day.timeZone);
    assert.equal(payload.dayStart, day.dayStart); assert.equal(payload.dayEnd, day.dayEnd);
  }
  const screen = new ScreenTimeDatabase(store);
  for (const icon of archive.data.screenTime?.icons ?? []) assert.equal(sha256(screen.icon(1, icon.bundleId)!), sha256(Buffer.from(icon.pngBase64, 'base64')));
  for (const report of archive.data.screenTime?.reports ?? []) {
    const row = screen.reports(1, report.date, report.date)[0];
    const { accountPortableId: _, ...source } = report;
    assert.deepEqual(row, source);
  }
  assert.equal((store.db.query('SELECT count(*) AS n FROM sessions').get() as { n: number }).n, 0, 'Legacy access credentials must not be enabled on the new server');
  assert.equal((store.db.query('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
  assert.deepEqual(store.db.query('PRAGMA foreign_key_check').all(), []);
  console.log(JSON.stringify({ verified: true, planHash: plan.planHash, tasks: retained.length, files: verifiedFiles,
    screenDays: receipt.screenDays, spans: receipt.screenSpans, icons: receipt.screenIcons, reports: receipt.historicalReports,
    events: receipt.events, histories: receipt.histories, sqliteIntegrity: 'ok', foreignKeys: 'ok', legacySessions: 0 }));
} finally { store.close(); }
