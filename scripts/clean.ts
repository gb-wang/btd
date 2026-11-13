import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';

// Explicit generated paths only. Never sweep ignored files or runtime storage.
const root = resolve(import.meta.dir, '..');
const outputs = [
  'app/Mac/build',
  'app/Recorder/build',
  'shell/src-tauri/target',
  'app/iOS/build',
  'app/BtdKit/.build',
  'web/dist',
  'build-info.json',
  'shared/build-info.json',
];

for (const output of outputs) {
  await rm(resolve(root, output), { recursive: true, force: true });
  console.log(`Cleaned ${output}`);
}
