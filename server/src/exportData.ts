/**
 * Export everything an account keeps in btd as one zip (GET /api/v1/export): manifest.json, one
 * JSON file per table under tables/, and the app icons under screen-icons/. Rows stay as stored,
 * with JSON payload columns parsed, so a later import can map them back. Secrets never go in.
 * Stored zip (no compression) so it needs no dependency; CRC32 comes from Bun.
 */
import type { TaskDatabase } from './store';
import { MAIL_TABLES } from './mail/mail';

/** Every table that goes in the zip. tasks and projectTaskChoices exist only in older databases. */
export const EXPORTED_TABLES = ['projects', 'projectRules', 'projectPeriods', 'projectTaskChoices', 'workStates', 'workLabels', 'workItems',
  'workItemLabels', 'workActivity', 'task_timer_sessions', 'tasks', 'screenDevices', 'screenDays', 'screenReports', 'googleEvents',
  'googleTasks', 'bookingLinks', 'bookings', 'briefs', 'pages', 'settings', 'screenIcons', 'goals', 'notes', 'importance_marks', 'agent_drafts'] as const;

/** Tables left out on purpose, and why. A test fails when a table is in neither list. */
export const EXCLUDED_TABLES: Record<string, string> = {
  accounts: 'password hashes; the manifest carries the account name',
  sessions: 'sign-in sessions and access token hashes',
  token_activity: 'which token made which write, keyed by token hashes',
  operations: 'replay records for retried writes',
  workRevisions: 'change counters for live sync',
  meta: 'server configuration, including secrets',
  sqlite_sequence: 'SQLite bookkeeping',
  ...Object.fromEntries(MAIL_TABLES.map((table) => [table, 'mail: a cache of Gmail, which keeps the original'])),
};

/** Settings holding OAuth tokens or a client secret stay out. */
const SECRET_SETTING = /client_?secret|refresh_?token|access_?token/i;

const parse = (value: unknown) => {
  if (typeof value !== 'string' || !/^[[{]/.test(value)) return value;
  try { return JSON.parse(value); } catch { return value; }
};

export function exportZip(store: TaskDatabase, account: number, name: string) {
  const db = store.db;
  const present = new Set((db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
  const files: { name: string; table: string; rows: number; data: Uint8Array }[] = [];
  const text = new TextEncoder();
  for (const table of EXPORTED_TABLES) {
    if (!present.has(table)) continue;
    const owned = (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === 'account');
    let rows = (owned ? db.query(`SELECT * FROM ${table} WHERE account=?`).all(account) : db.query(`SELECT * FROM ${table}`).all()) as Record<string, unknown>[];
    if (table === 'screenIcons') {
      for (const row of rows) files.push({ name: `screen-icons/${String(row.bundle).replace(/[^\w.-]/g, '_')}.png`, table, rows: 1, data: new Uint8Array(row.png as Uint8Array) });
      continue;
    }
    if (table === 'settings') rows = rows.filter((r) => r.key !== 'google' && !SECRET_SETTING.test(String(r.value)));
    const parsed = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, parse(v)])));
    files.push({ name: `tables/${table}.json`, table, rows: rows.length, data: text.encode(JSON.stringify(parsed, null, 2)) });
  }
  const exportedAt = store.now().toISOString();
  const manifest = { format: 1, exported_at: exportedAt, account: name, files: files.map(({ name, table, rows }) => ({ name, table, rows })) };
  return { filename: `btd-export-${exportedAt.slice(0, 10)}.zip`, bytes: zip([{ name: 'manifest.json', data: text.encode(JSON.stringify(manifest, null, 2)) }, ...files]) };
}

/** A stored zip: local headers and data, then the central directory and its end record. */
function zip(entries: { name: string; data: Uint8Array }[]) {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name), crc = Bun.hash.crc32(entry.data), size = entry.data.length;
    const local = new DataView(new ArrayBuffer(30));
    // Signature, version 2.0, UTF-8 names, stored, no date, crc, sizes, name length.
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [14, crc, 4], [18, size, 4], [22, size, 4], [26, name.length, 2]]
      .forEach(([at, value, width]) => width === 4 ? local.setUint32(at!, value!, true) : local.setUint16(at!, value!, true));
    const dir = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [16, crc, 4], [20, size, 4], [24, size, 4], [28, name.length, 2], [42, offset, 4]]
      .forEach(([at, value, width]) => width === 4 ? dir.setUint32(at!, value!, true) : dir.setUint16(at!, value!, true));
    parts.push(new Uint8Array(local.buffer), name, entry.data);
    central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + size;
  }
  const dirSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, dirSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[]);
}
