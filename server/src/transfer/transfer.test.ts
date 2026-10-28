import { expect, test } from 'bun:test';
import { createCipheriv, pbkdf2Sync, randomBytes, scryptSync } from 'node:crypto';
import { readBk, sha256, unzip } from './archive';
import { planTransfer } from './plan';
import { importTransfer } from './import';
import { TaskDatabase } from '../store';
import { ScreenTimeDatabase } from '../screenTime';

const at = '2026-10-28T12:00:00Z';
const zone = process.env.TZ ?? 'UTC';
process.env.TZ = zone;
const password = 'synthetic-import-password';
const salt = '1'.repeat(32);
const owner = crypto.randomUUID(), task = crypto.randomUUID(), done = crypto.randomUUID();
const attachment = crypto.randomUUID();
const bytes = Buffer.from('synthetic attachment');
function fixture() {
  const note = (portableId: string, sourceId: number, content: string) => ({ portableId, sourceId, content, type: 0, isArchived: false, isRecycle: false, isImportant: false, dueDate: null, completedAt: null, createdAt: at, updatedAt: at, accountPortableId: owner, metadata: {} });
  const data: any = { accounts: [{ portableId: owner, name: 'synthetic-owner', role: 'superadmin', password: `pbkdf2:${salt}:${pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex')}` }],
    notes: [note(task, 10, '- [ ] Synthetic imported task\nSynthetic notes'), note(done, 12, '- [x] Synthetic completed task'), note(crypto.randomUUID(), 20, 'Synthetic prose')],
    tags: [{ portableId: 'tag', name: 'synthetic' }], tagsToNote: [{ notePortableId: task, tagPortableId: 'tag' }], references: [],
    attachments: [{ portableId: attachment, notePortableId: task, name: 'synthetic.txt', type: 'text/plain', size: bytes.length, archivePath: 'attachments/synthetic.txt' }],
    histories: [{ portableId: crypto.randomUUID(), notePortableId: task, content: 'Synthetic old text', metadata: {}, version: 1, createdAt: at }],
    taskEvents: [{ notePortableId: done, taskKey: 'synthetic', from: 'todo', to: 'done', at, estimated: false }], exportWarnings: [],
    screenTime: { devices: [], days: [], icons: [], reports: [{ accountPortableId: owner, date: '2026-10-28', status: 'ready', report: { text: 'Synthetic report' } }] } };
  return { data, files: new Map([['attachments/synthetic.txt', bytes]]), backupHash: 'a'.repeat(64) };
}

test('an exact approved transfer preserves identities, lifecycle, bytes, history, reports and credentials', async () => {
  const archive = fixture(), store = new TaskDatabase();
  try {
    const plan = planTransfer(archive.data, archive.backupHash, at, zone);
    const result = importTransfer(store, archive, plan.planHash, at, zone);
    expect(result.tasks).toBe(2); expect(result.omittedNotes).toBe(1);
    expect(result.events).toBe(1); expect(result.histories).toBe(1);
    const imported = store.task(1, task);
    expect(imported.id).toBe(10); expect(imported.tags).toEqual(['synthetic']);
    expect(imported.recordedAt).toBe(at); expect(imported.notes).toBe('Synthetic notes');
    expect(store.task(1, done).archivedAt).toBe(at);
    expect(Buffer.from(store.file(1, imported.attachments[0].id).bytes).equals(bytes)).toBe(true);
    expect(new ScreenTimeDatabase(store).reports(1, '2026-10-01', '2026-10-31')).toHaveLength(1);
    await expect(store.login('synthetic-owner', 'wrong')).rejects.toThrow('Invalid credentials');
    const before = store.db.query('SELECT password FROM accounts WHERE id=1').get() as { password: string };
    expect(before.password.startsWith('pbkdf2:')).toBe(true);
    const session = await store.login('synthetic-owner', password);
    expect(store.authenticate(session.token).id).toBe(1);
    const after = store.db.query('SELECT password FROM accounts WHERE id=1').get() as { password: string };
    expect(after.password.startsWith('$argon2')).toBe(true);
    expect(importTransfer(store, archive, plan.planHash, at, zone).replayed).toBe(true);
    expect(store.tasks(1)).toHaveLength(2);
  } finally { store.close(); }
});

test('changed input, missing bytes and invalid recorded days cannot leave a partial import', () => {
  for (const fail of ['plan', 'attachment', 'day']) {
    const archive = fixture(), store = new TaskDatabase();
    const plan = planTransfer(archive.data, archive.backupHash, at, zone);
    if (fail === 'attachment') archive.files.clear();
    if (fail === 'day') {
      archive.data.screenTime.devices.push({ accountPortableId: owner, deviceId: 'synthetic', name: 'Synthetic Mac', trackerVersion: '1', lastUploadAt: at });
      archive.data.screenTime.days.push({ accountPortableId: owner, deviceKey: 'synthetic', date: '2026-10-28', timeZone: 'UTC', dayStart: 0, dayEnd: 1, spans: [] });
    }
    try {
      const approved = fail === 'day' ? planTransfer(archive.data, archive.backupHash, at, zone).planHash : fail === 'plan' ? 'wrong' : plan.planHash;
      expect(() => importTransfer(store, archive, approved, at, zone)).toThrow();
      expect((store.db.query('SELECT count(*) AS n FROM accounts').get() as { n: number }).n).toBe(0);
      expect((store.db.query('SELECT count(*) AS n FROM tasks').get() as { n: number }).n).toBe(0);
    } finally { store.close(); }
  }
});

test('legacy overlapping recorder spans survive migration without weakening fresh upload validation', () => {
  const archive = fixture(), store = new TaskDatabase();
  const start = Date.parse('2026-10-28T00:00:00Z') / 1000;
  const spans = [{ start: start + 1, end: start + 12, bundleId: 'synthetic.app', appName: 'Synthetic' }, { start: start + 11, end: start + 21, bundleId: 'synthetic.app', appName: 'Synthetic' }];
  archive.data.screenTime.devices.push({ accountPortableId: owner, deviceId: 'synthetic', name: 'Synthetic Mac', trackerVersion: '1', lastUploadAt: at });
  archive.data.screenTime.days.push({ accountPortableId: owner, deviceKey: 'synthetic', date: '2026-10-28', timeZone: 'UTC', dayStart: start, dayEnd: start + 86400, spans, totalSeconds: 21 });
  try {
    const plan = planTransfer(archive.data, archive.backupHash, at, zone);
    expect(importTransfer(store, archive, plan.planHash, at, zone).legacyOverlapCount).toBe(1);
    const screen = new ScreenTimeDatabase(store);
    expect(screen.day(1, '2026-10-28').spans).toEqual(spans);
    expect(screen.day(1, '2026-10-28').summary?.total).toBe(21);
    expect(() => screen.upload(1, { ...archive.data.screenTime.days[0], deviceId: 'synthetic', deviceName: 'Synthetic Mac', trackerVersion: '1' })).toThrow('overlap');
  } finally { store.close(); }
});

function zip(files: Map<string, Buffer>): Buffer {
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const filename = Buffer.from(name), header = Buffer.alloc(30), directory = Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4);
    header.writeUInt32LE(content.length, 18); header.writeUInt32LE(content.length, 22); header.writeUInt16LE(filename.length, 26);
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6);
    directory.writeUInt32LE(content.length, 20); directory.writeUInt32LE(content.length, 24); directory.writeUInt16LE(filename.length, 28); directory.writeUInt32LE(offset, 42);
    local.push(header, filename, content); central.push(directory, filename);
    offset += header.length + filename.length + content.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
function encryptedArchive(contentHash?: string) {
  const siteId = 'synthetic-site', secret = randomBytes(32), keySalt = randomBytes(16);
  const kdf = { name: 'scrypt', salt: keySalt.toString('base64'), N: 32768, r: 8, p: 1 };
  const key = scryptSync(password, keySalt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const encrypt = (value: Buffer, key: Buffer, aad: string) => {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from(aad));
    const bytes = Buffer.concat([cipher.update(value), cipher.final()]);
    return { bytes, parameters: { algorithm: 'aes-256-gcm', iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') } };
  };
  const container = (magic: string, header: unknown, bytes: Buffer) => {
    const json = Buffer.from(JSON.stringify(header)), length = Buffer.alloc(4); length.writeUInt32BE(json.length);
    return Buffer.concat([Buffer.from(magic), length, json, bytes]);
  };
  const data = Buffer.from(JSON.stringify({ format: 'bkemo-portable', version: 1, notes: [] }));
  const manifest = Buffer.from(JSON.stringify({ format: 'bkemo-bk-manifest', version: 1, data: { path: 'data.json', size: data.length, sha256: contentHash ?? sha256(data) }, attachments: [] }));
  const compressed = zip(new Map([['data.json', data], ['manifest.json', manifest]]));
  const inner = encrypt(compressed, secret, `bkemo:1:${siteId}:${at}`), outer = encrypt(inner.bytes, key, `bkemo:1:${siteId}:${at}`);
  const recovery = encrypt(secret, key, `bkemo-recovery:${siteId}:${at}`);
  return { backup: container('BKEMOBK1', { format: 'bkemo-bk', version: 1, siteId, createdAt: at, kdf, inner: inner.parameters, outer: outer.parameters }, outer.bytes),
    recovery: container('BKEMOKEY1', { format: 'bkemo-recovery-key', version: 1, siteId, createdAt: at, kdf, encryption: recovery.parameters }, recovery.bytes) };
}
test('encrypted recovery and backup authenticate both layers and check manifest hashes', () => {
  const archive = encryptedArchive();
  expect(readBk(archive.backup, archive.recovery, password).data.notes).toEqual([]);
  expect(() => readBk(archive.backup, archive.recovery, 'synthetic-wrong-password')).toThrow();
  const corrupt = Buffer.from(archive.backup); corrupt[corrupt.length - 1] ^= 1;
  expect(() => readBk(corrupt, archive.recovery, password)).toThrow();
  const badHash = encryptedArchive('bad');
  expect(() => readBk(badHash.backup, badHash.recovery, password)).toThrow('checksum');
  expect(() => unzip(zip(new Map([['../escape', Buffer.from('synthetic')]])))).toThrow('Unsafe ZIP');
  expect(() => unzip(Buffer.from('synthetic invalid zip'))).toThrow();
});
