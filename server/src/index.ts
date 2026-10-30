import { mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { application } from './app';
import { TaskDatabase } from './store';
import { DEVELOPMENT_BUILD, type BuildInfo } from '../../shared/lib/buildInfo';

const metadata = Bun.file(resolve(import.meta.dir, '../../build-info.json'));
const build: BuildInfo = await metadata.exists() ? await metadata.json() : DEVELOPMENT_BUILD;
if (process.env.NODE_ENV === 'production' && (!build.revision || build.dirty || build.buildNumber <= 0)) throw new Error('Production requires a clean versioned build.');

// Nginx terminates TLS in production; Bun always stays on loopback.
process.umask(0o077);
if (process.env.NODE_ENV === 'production' && process.env.BTD_LOCAL_DEMO === '1') throw new Error('Demo mode is forbidden in production.');
if (process.env.NODE_ENV === 'production' && !process.env.BTD_DATABASE) throw new Error('Production requires BTD_DATABASE.');
const path = resolve(process.env.BTD_DATABASE ?? process.env.BTD_LOCAL_DATABASE ?? '.btd-local/server.sqlite');
await mkdir(dirname(path), { recursive: true, mode: 0o700 });
const store = new TaskDatabase(path);
const demo = process.env.BTD_LOCAL_DEMO === '1';
const name = process.env.BTD_OWNER_NAME ?? (demo ? 'synthetic-owner' : '');
const password = process.env.BTD_OWNER_PASSWORD ?? (demo ? 'synthetic-password' : '');
const existing = store.db.query('SELECT id FROM accounts WHERE name=?').get(name) as { id: number } | null;
if (!existing && (!name || !password)) throw new Error('Provision an owner before startup, or set BTD_OWNER_NAME and BTD_OWNER_PASSWORD.');
const account = existing?.id ?? await store.addAccount(name, password);
if (demo) {
  try { store.authenticate('sk-demo-phase2'); }
  catch { store.mint(account, 'sk-demo-phase2'); }
}
store.lifecycle();
const timer = setInterval(() => store.lifecycle(), 60 * 60 * 1000);
const timerExpiry = setInterval(() => {
  try { store.timer.sweep(); }
  catch { console.error('btd timer expiry sweep failed'); }
}, 1000);
const server = Bun.serve({ hostname: '127.0.0.1', port: Number(process.env.PORT ?? 3000), maxRequestBodySize: 26 * 1024 * 1024,
  idleTimeout: 30, fetch: application(store, { webRoot: resolve(import.meta.dir, '../../web/dist'), build }) });
console.log(`btd server: http://127.0.0.1:${server.port}`);
if (demo) console.log('Synthetic owner only. Sign in with synthetic-owner / synthetic-password.');
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { clearInterval(timer); clearInterval(timerExpiry); server.stop(true); store.close(); process.exit(0); });
