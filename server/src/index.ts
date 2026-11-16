import { mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { application } from './app';
import { TaskDatabase } from './store';
import { ScreenTimeDatabase } from './screenTime';
import { ScreenReports } from './screenReport';
import { Briefs, briefConfig } from './brief/brief';
import { Pages } from './pages';
import { GoogleCalendar, googleConfig } from './google';
import { ServerConfig } from './serverConfig';
import { RakazoHost, rakazoAddresses } from './rakazo/front';
import { passOptions } from './rakazo/pass';
import { RakazoStatusSource } from './rakazo/status';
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
// With no account and no BTD_OWNER_* provisioning, the owner registers on the web first.
const existing = name ? store.db.query('SELECT id FROM accounts WHERE name=?').get(name) as { id: number } | null : null;
if (!existing && name && password) await store.addAccount(name, password);
if (demo) {
  const account = (store.db.query('SELECT id FROM accounts WHERE name=?').get(name) as { id: number }).id;
  try { store.authenticate('sk-demo-phase2'); }
  catch { store.mint(account, 'sk-demo-phase2', undefined, undefined, { name: 'Synthetic demo token', kind: 'token' }); }
}
if (!store.accountCount()) console.log('No account yet: register the owner in the browser.');
// btd writes no reports or briefs itself: redar (rakazo) publishes them as pages and posts the brief's
// weather here. The hourly run only keeps each finished day's score for the calendar.
const reports = new ScreenReports(new ScreenTimeDatabase(store));
const keepScores = () => {
  for (const { id } of store.db.query('SELECT id FROM accounts').all() as { id: number }[]) {
    try { reports.tick(id); } catch { console.error('btd day score run failed'); }
  }
};
// Google and brief settings come from Settings in the browser, with server.env as the fallback.
const serverConfig = new ServerConfig(store);
const briefs = new Briefs(store, () => briefConfig(serverConfig.environment('brief')), path);
// Pages must be on the gated site when P_GATE_SITE is set (rakazo/pass.ts).
const pages = new Pages(store, () => process.env.P_GATE_SITE?.trim() || null);
const publicUrl = process.env.BTD_PUBLIC_URL ?? (process.env.NODE_ENV === 'production' ? 'https://btd.gbwang.me' : `http://127.0.0.1:${process.env.PORT ?? 3000}`);
const google = new GoogleCalendar(store, () => demo ? null : googleConfig(publicUrl, serverConfig.environment('google')), fetch,
  publicUrl.replace(/\/$/, '') + '/api/google/callback');
const minutely = setInterval(() => void google.tick(), 60 * 1000);
const timer = setInterval(keepScores, 60 * 60 * 1000);
const firstReports = setTimeout(keepScores, 60 * 1000);
const timerExpiry = setInterval(() => {
  try { store.timer.sweep(); }
  catch { console.error('btd timer expiry sweep failed'); }
}, 1000);
// The Agents tab frames the owner's rakazo instance through its own front (rakazo/front.ts, docs/RAKAZO.md).
// The rakazo address comes from Settings › Agents (RAKAZO_URL is the fallback) and is read per request.
// The front listens on RAKAZO_PORT: 3031 in production, otherwise the port after btd's (none when btd's is 0).
const production = process.env.NODE_ENV === 'production';
const btdPort = Number(process.env.PORT ?? 3000);
const frontPort = Number(process.env.RAKAZO_PORT ?? (production ? 3031 : btdPort === 0 ? 0 : btdPort + 1));
if (!Number.isInteger(frontPort) || frontPort < 0 || frontPort > 65535) throw new Error('RAKAZO_PORT must be a port number');
const rakazoSite = { btdPublicUrl: publicUrl, production, frontPort };
const addresses = () => rakazoAddresses({ url: serverConfig.get('rakazo', 'url'), publicUrl: serverConfig.get('rakazo', 'publicUrl') }, rakazoSite);
const webRoot = resolve(import.meta.dir, '../../web/dist');
const server = Bun.serve({ hostname: '127.0.0.1', port: btdPort, maxRequestBodySize: 26 * 1024 * 1024,
  idleTimeout: 30, fetch: application(store, { webRoot, build, reports, briefs, pages, google, serverConfig,
    rakazo: new RakazoStatusSource(addresses, publicUrl) }) });
console.log(`btd server: http://127.0.0.1:${server.port}`);
// P_GATE_SITE and P_GATE_TICKET_KEY let p.hax429.me's gate trust btd (rakazo/pass.ts); unset leaves it off.
const rakazo = new RakazoHost(addresses, [resolve(webRoot, 'vendor/geist'), resolve(import.meta.dir, '../../web/node_modules/geist/dist/fonts')], undefined, passOptions());
const rakazoServer = Bun.serve({ hostname: '127.0.0.1', port: frontPort, idleTimeout: 0, maxRequestBodySize: 512 * 1024 * 1024,
  fetch: (request, server) => rakazo.fetch(request, server), websocket: rakazo.websocket });
rakazoSite.frontPort = rakazoServer.port ?? frontPort;
const shown = addresses();
console.log(`rakazo front: http://127.0.0.1:${rakazoServer.port}${shown ? ` for ${shown.upstream}, shown at ${shown.publicUrl}` : ', waiting for an address in Settings › Agents'}`);
if (demo) console.log('Synthetic owner only. Sign in with synthetic-owner / synthetic-password.');
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { clearInterval(timer); clearInterval(minutely); clearTimeout(firstReports); clearInterval(timerExpiry); server.stop(true); rakazoServer.stop(true); store.close(); process.exit(0); });
