import { expect, test } from 'bun:test';
import { mkdtemp, mkdir, writeFile, symlink, readlink, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

for (const mode of ['restart-failure', 'unhealthy', 'healthy']) {
  test('release activation safely handles ' + mode, async () => {
    const root = await mkdtemp(join(tmpdir(), 'btd-activation-'));
    try {
      const bin = join(root, 'bin');
      await mkdir(bin); await mkdir(join(root, 'old')); await mkdir(join(root, 'new'));
      await symlink(join(root, 'old'), join(root, 'current'));
      const tools = {
        sudo: '#!/bin/sh\n[ "$1" = -n ] && shift\nexec "$@"\n',
        systemctl: '#!/bin/sh\necho "$* $(readlink "$CHECK_BASE/current")" >> "$CHECK_BASE/calls"\nif [ "$1" = restart ] && [ "$CHECK_MODE" = restart-failure ] && [ "$(readlink "$CHECK_BASE/current")" = "$CHECK_BASE/new" ]; then exit 1; fi\nexit 0\n',
        curl: '#!/bin/sh\nif [ "$CHECK_MODE" = healthy ]; then printf \'{"ok":true,"build":{"revision":"synthetic-revision","dirty":false}}\'; else printf \'{"ok":false}\'; fi\n',
        sleep: '#!/bin/sh\nexit 0\n',
        // Linux mv -T semantics, without relying on the host's BSD/GNU mv variant.
        mv: '#!/bin/sh\nexec bun -e \'require("fs").renameSync(process.argv[1],process.argv[2])\' "$2" "$3"\n',
      };
      for (const [name, text] of Object.entries(tools)) await writeFile(join(bin, name), text, { mode: 0o700 });
      const child = Bun.spawn(['sh', resolve(import.meta.dir, '../../scripts/deploy/activate.sh'), root, join(root, 'new'), 'synthetic-revision'], {
        env: { ...process.env, PATH: bin + ':' + process.env.PATH, CHECK_BASE: root, CHECK_MODE: mode }, stdout: 'pipe', stderr: 'pipe',
      });
      const code = await child.exited;
      const stderr = await new Response(child.stderr).text();
      expect(code, stderr).toBe(mode === 'healthy' ? 0 : 1);
      expect(await readlink(join(root, 'current'))).toBe(join(root, mode === 'healthy' ? 'new' : 'old'));
      const calls = await readFile(join(root, 'calls'), 'utf8');
      expect(calls).toContain('start btd-backup.service');
      expect(calls).toContain('restart btd.service ' + join(root, 'new'));
      if (mode !== 'healthy') expect(calls).toContain('restart btd.service ' + join(root, 'old'));
    } finally { await rm(root, { recursive: true, force: true }); }
  });
}
