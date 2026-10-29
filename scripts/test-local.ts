/** Real loopback HTTP integration, with an isolated synthetic database per run. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const root = resolve(import.meta.dir, '..');
const directory = await mkdtemp(join(tmpdir(), 'btd-http-test-'));
const server = Bun.spawn([process.execPath, 'server/src/index.ts'], { cwd: root,
  env: { ...process.env, BTD_LOCAL_DEMO: '1', BTD_LOCAL_DATABASE: join(directory,'server.sqlite'), PORT: '0' }, stdout: 'pipe', stderr: 'inherit' });
try {
  const reader = server.stdout.getReader();
  let output = '', endpoint: string | undefined;
  const timeout = setTimeout(() => server.kill(), 15000);
  try {
    while (!endpoint) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error('Local server exited before becoming ready');
      output += new TextDecoder().decode(chunk.value);
      endpoint = /http:\/\/127\.0\.0\.1:\d+/.exec(output)?.[0];
    }
  } finally { clearTimeout(timeout); reader.releaseLock(); }
  const child = Bun.spawn(['swift','test','--package-path','app/BtdKit','--skip-update','--disable-automatic-resolution','--disable-sandbox'],
    { cwd:root, env:{...process.env,BTD_TEST_SERVER:endpoint}, stdout:'inherit', stderr:'inherit' });
  const code = await child.exited;
  if (code) throw new Error(`Native integration tests failed (${code})`);
} finally { server.kill(); await server.exited; await rm(directory,{recursive:true,force:true}); }
