import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

test('home owns Settings without importing classic Settings modules', async () => {
  const home = join(import.meta.dir, '..');
  const imports = [];
  for await (const file of new Bun.Glob('**/*.{ts,tsx}').scan(home)) {
    if (/from\s+['"][^'"]*\/ui\/settings\//.test(await readFile(join(home, file), 'utf8'))) imports.push(file);
  }
  expect(imports).toEqual([]);
});
