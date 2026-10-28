import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readBk } from '../server/src/transfer/archive';
import { planTransfer } from '../server/src/transfer/plan';
import { renderManifest } from '../shared/lib/btdClassifier';

process.umask(0o077);
const { values } = parseArgs({ options: { backup: { type: 'string' }, recovery: { type: 'string' }, out: { type: 'string' }, 'transfer-at': { type: 'string' } } });
if (!values.backup || !values.recovery || !values.out || !process.env.BTD_TRANSFER_PASSPHRASE || !process.env.TZ) throw new Error('Set TZ, BTD_TRANSFER_PASSPHRASE and --backup, --recovery, --out');
const archive = readBk(await readFile(values.backup), await readFile(values.recovery), process.env.BTD_TRANSFER_PASSPHRASE);
const plan = planTransfer(archive.data, archive.backupHash, values['transfer-at'] ?? archive.data.exportedAt, process.env.TZ);
const out = resolve(values.out);
await mkdir(out, { recursive: true, mode: 0o700 });
await writeFile(resolve(out, 'plan.json'), JSON.stringify({ backupHash: plan.backupHash, planHash: plan.planHash, manifest: plan.manifest }, null, 2), { mode: 0o600 });
await writeFile(resolve(out, 'report.md'), renderManifest(plan.manifest), { mode: 0o600 });
console.log(JSON.stringify({ planHash: plan.planHash, totals: plan.manifest.totals, report: resolve(out, 'report.md') }));
