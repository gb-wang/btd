import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { readBk } from '../server/src/transfer/archive';
import { importTransfer } from '../server/src/transfer/import';
import { TaskDatabase } from '../server/src/store';

process.umask(0o077);
const { values } = parseArgs({ options: { backup: { type: 'string' }, recovery: { type: 'string' }, database: { type: 'string' }, 'approved-plan': { type: 'string' }, 'transfer-at': { type: 'string' } } });
if (!values.backup || !values.recovery || !values.database || !values['approved-plan'] || !values['transfer-at'] || !process.env.TZ || !process.env.BTD_TRANSFER_PASSPHRASE) throw new Error('Missing explicit archive, database, approved plan, transfer time, TZ or passphrase');
const archive = readBk(await readFile(values.backup), await readFile(values.recovery), process.env.BTD_TRANSFER_PASSPHRASE);
const store = new TaskDatabase(values.database);
try {
  console.log(JSON.stringify(importTransfer(store, archive, values['approved-plan'], values['transfer-at'], process.env.TZ)));
  const result = store.db.query('PRAGMA integrity_check').get() as { integrity_check: string };
  if (result.integrity_check !== 'ok') throw new Error('Imported database failed integrity check');
} finally { store.close(); }
