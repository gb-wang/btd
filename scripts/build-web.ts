import { createHash } from 'node:crypto';
import { cp, readFile, readdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import pkg from '../package.json';
import tailwind from 'bun-plugin-tailwind';

const root = resolve(import.meta.dir, '..');
const hash = createHash('sha256');
async function sources(directory: string): Promise<void> {
  for (const entry of (await readdir(resolve(root, directory), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (['node_modules', 'dist', 'build-info.json'].includes(entry.name)) continue;
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) await sources(path);
    else { hash.update(path); hash.update(await readFile(resolve(root, path))); }
  }
}
for (const directory of ['server/src', 'shared', 'web/src', 'web/public']) await sources(directory);
for (const path of ['package.json', 'bun.lock', 'web/index.html', 'scripts/build-web.ts']) {
  hash.update(path); hash.update(await readFile(resolve(root, path)));
}
const revisionResult = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: root, stderr: 'pipe' });
const revision = revisionResult.exitCode === 0 ? revisionResult.stdout.toString().trim() : null;
const count = revision ? Bun.spawnSync(['git', 'rev-list', '--count', 'HEAD'], { cwd: root }).stdout.toString().trim() : String(Date.now());
const buildNumber = Number(process.env.BTD_BUILD_NUMBER ?? count);
if (!Number.isSafeInteger(buildNumber) || buildNumber <= 0) throw new Error('BTD_BUILD_NUMBER must be a positive safe integer.');
const status = revision ? Bun.spawnSync(['git', 'status', '--porcelain'], { cwd: root }) : null;
const dirty = !revision || !status || status.exitCode !== 0 || status.stdout.toString().trim().length > 0;
hash.update(revision ?? 'unversioned');
hash.update(String(dirty));
const build = { version: pkg.version, buildNumber, buildId: hash.digest('hex').slice(0, 16), builtAt: new Date().toISOString(), revision, dirty };
if (process.env.NODE_ENV === 'production' && (dirty || !revision)) throw new Error('Production builds require a clean Git revision.');
await Bun.write(resolve(root, 'build-info.json'), JSON.stringify(build, null, 2) + '\n');
await rm(resolve(root, 'web/dist'), { recursive: true, force: true });
const result = await Bun.build({ entrypoints: [resolve(root, 'web/index.html')], outdir: resolve(root, 'web/dist'), target: 'browser', minify: true, plugins: [tailwind],
  // Pages opened less often load as their own chunks, and the fonts as their own files rather
  // than base64 in the stylesheet, so the first paint parses less. The service worker still
  // fetches every file of a build (precache.json below).
  splitting: true, external: ['/fonts/*'], define: { __BTD_BUILD__: JSON.stringify(build), 'process.env.NODE_ENV': JSON.stringify('production') } });
if (!result.success) throw new AggregateError(result.logs, 'Browser build failed');
await Bun.write(resolve(root, 'web/dist/build-info.json'), JSON.stringify(build) + '\n');
// The manifest, icons and service worker are served as they are, from the site root.
await cp(resolve(root, 'web/public'), resolve(root, 'web/dist'), { recursive: true });
// The UI's own fonts, which web/src/foundations.css loads from /fonts/.
for (const font of ['geist-sans/Geist-Variable.woff2', 'geist-mono/GeistMono-Variable.woff2']) {
  await cp(resolve(root, 'web/node_modules/geist/dist/fonts', font), resolve(root, 'web/dist/fonts', font.split('/')[1]!));
}
// The rakazo front serves the Geist fonts to the framed rakazo app (server/src/rakazo/front.ts).
await cp(resolve(root, 'web/node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2'), resolve(root, 'web/dist/vendor/geist/geist-sans/Geist-Variable.woff2'));
await cp(resolve(root, 'web/node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2'), resolve(root, 'web/dist/vendor/geist/geist-mono/GeistMono-Variable.woff2'));
// Every file the UI may load, for the service worker to fetch a build whole (web/public/sw.js).
// The worker itself, the build checks and the rakazo front's fonts are not part of the UI.
const files: string[] = [];
async function listed(directory: string): Promise<void> {
  for (const entry of await readdir(resolve(root, 'web/dist', directory), { withFileTypes: true })) {
    const path = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isDirectory()) { if (path !== 'vendor') await listed(path); }
    else if (!['sw.js', 'build-info.json', 'precache.json', 'index.html'].includes(path)) files.push('/' + path);
  }
}
await listed('');
await Bun.write(resolve(root, 'web/dist/precache.json'), JSON.stringify({ buildId: build.buildId, files: files.sort() }) + '\n');
console.log(`btd ${build.version} · build ${build.buildNumber} · ${build.buildId}`);
