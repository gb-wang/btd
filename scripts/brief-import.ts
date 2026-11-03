// Imports the former daily service's archive pages (www/archive/YYYY-MM-DD.html)
// into the btd database. Each page embeds its brief as JSON; the palette and
// page URL are dropped. Existing days are replaced only with --replace.
//
//   bun scripts/brief-import.ts --database <server.sqlite> <archive-directory> [--replace]
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TaskDatabase } from '../server/src/store';
import { Briefs } from '../server/src/brief/brief';
import { briefConfig } from '../server/src/brief/sources';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const database = flag('--database') ?? process.env.BTD_DATABASE;
const replace = args.includes('--replace');
const directory = args.find((a) => !a.startsWith('--'));
if (!database || !directory) {
  console.error('Usage: bun scripts/brief-import.ts --database <server.sqlite> <archive-directory> [--replace]');
  process.exit(2);
}
const store = new TaskDatabase(resolve(database));
const briefs = new Briefs(store, briefConfig({}), null);
let imported = 0, skipped = 0, failed = 0;
for (const name of readdirSync(directory).filter((n) => /^\d{4}-\d{2}-\d{2}\.html$/.test(n)).sort()) {
  if (!replace && briefs.get(name.slice(0, 10))) { skipped++; continue; }
  try { if (briefs.importHtml(readFileSync(join(directory, name), 'utf8'))) imported++; else failed++; }
  catch { failed++; }
}
store.close();
console.log(`Imported ${imported}, skipped ${skipped} already present, ${failed} without brief data.`);
