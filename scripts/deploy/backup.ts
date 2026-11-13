import { Database } from 'bun:sqlite';
import { mkdir, readdir, unlink, stat } from 'node:fs/promises';
import { join } from 'node:path';

const data = '/home/ubuntu/services/btd/data';
const folder = join(data, 'backups');
await mkdir(folder, { recursive: true, mode: 0o700 });
const database = new Database(join(data, 'server.sqlite'), { readonly: true });
try {
  const destination = join(folder, `btd-${new Date().toISOString().replaceAll(':', '')}.sqlite`);
  database.exec(`VACUUM INTO '${destination}'`);
  const backup = new Database(destination, { readonly: true });
  try {
    const result = backup.query('PRAGMA integrity_check').get() as { integrity_check: string };
    if (result.integrity_check !== 'ok') throw new Error('Backup integrity check failed');
  } finally { backup.close(); }
  for (const name of await readdir(folder)) {
    if (!/^btd-.*\.sqlite$/.test(name)) continue;
    const path = join(folder, name);
    if ((await stat(path)).mtimeMs < Date.now() - 14 * 86400000) await unlink(path);
  }
  console.log('btd backup complete; SQLite integrity verified');
} finally { database.close(); }
