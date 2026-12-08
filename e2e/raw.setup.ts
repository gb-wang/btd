// Seeds the synthetic server (global.setup.ts), then builds the base UI once into a temp folder: the tree of
// BTD_RAW_BASE (default: the merge of run 10 round 2 with live main, before card 32) from `git archive`,
// sharing this checkout's node_modules. raw.check.ts serves that build's files to compare /raw with it.
import { existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { FullConfig } from '@playwright/test';
import seed from './global.setup';

export const BASE = process.env.BTD_RAW_BASE ?? '367629f';
export const baseDist = () => join(process.env.TMPDIR ?? tmpdir(), `btd-raw-base-${BASE}`, 'web', 'dist');

export default async function setup(config: FullConfig) {
  await seed(config);
  const root = resolve(import.meta.dirname, '..');
  const dir = join(process.env.TMPDIR ?? tmpdir(), `btd-raw-base-${BASE}`);
  if (existsSync(join(dir, 'web/dist/index.html'))) return;
  mkdirSync(dir, { recursive: true });
  const run = (cmd: string[], cwd: string) => {
    const r = spawnSync(cmd[0]!, cmd.slice(1), { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${cmd.join(' ')}: ${r.stderr}`);
  };
  run(['sh', '-c', `git archive ${BASE} | tar -x -C '${dir}'`], root);
  for (const sub of ['', 'web', 'shared', 'server', 'shell']) {
    const link = join(dir, sub, 'node_modules');
    if (!existsSync(link) && existsSync(join(root, sub, 'node_modules'))) symlinkSync(join(root, sub, 'node_modules'), link);
  }
  run(['bun', 'scripts/build-web.ts'], dir);
}
