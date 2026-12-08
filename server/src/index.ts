import { mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { application } from './app';
import { TaskDatabase } from './store';
import { ScreenTimeDatabase } from './screenTime';
import { ScreenReports } from './screenReport';
import { GoogleCalendar, googleConfig } from './google';
import { ServerConfig } from './serverConfig';
import { loadSecretKey } from './secretBox';
import { fakeGmailSource, googleMailSource, MAIL_OUTBOX_MS, MAIL_SNOOZE_MS, MAIL_SYNC_MS, MailService } from './mail/mail';
import { startFakeGmail } from './mail/fakeGmail';
import { MAIL_REMIND_MS } from './mail/triage';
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
const demo = process.env.BTD_LOCAL_DEMO === '1';
// The local demo's clock can be moved forward (POST /api/v1/mail/demo/advance) to try snooze and send later without waiting.
let demoOffset = 0;
const store = demo ? new TaskDatabase(path, () => new Date(Date.now() + demoOffset)) : new TaskDatabase(path);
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
// btd writes no reports or briefs itself (ADR 0006). The hourly run only keeps each finished day's score for the calendar.
const reports = new ScreenReports(new ScreenTimeDatabase(store));
const keepScores = () => {
  for (const { id } of store.db.query('SELECT id FROM accounts').all() as { id: number }[]) {
    try { reports.tick(id); } catch { console.error('btd day score run failed'); }
  }
};
// Google settings and the owner's time zone come from Settings in the browser, with server.env as the fallback.
const serverConfig = new ServerConfig(store);
const publicUrl = process.env.BTD_PUBLIC_URL ?? (process.env.NODE_ENV === 'production' ? 'https://btd.gbwang.me' : `http://127.0.0.1:${process.env.PORT ?? 3000}`);
// Google refresh tokens are sealed with this key: BTD_SECRET_KEY, else secret.key beside the database (made on first start).
const secretKey = loadSecretKey(path);
const google = new GoogleCalendar(store, () => demo ? null : googleConfig(publicUrl, serverConfig.environment('google')), fetch,
  publicUrl.replace(/\/$/, '') + '/api/google/callback', secretKey);
// Mail: Gmail through the Google connection; the local demo uses pigeon's fake Gmail on loopback with synthetic fixtures.
const fakeGmail = demo ? startFakeGmail({ files: true, triage: true }) : null;
const mail = new MailService(store, fakeGmail ? fakeGmailSource(fakeGmail) : googleMailSource(google), { timeZone: () => serverConfig.get('owner', 'timeZone') ?? 'America/New_York' });
const mailTimer = setInterval(() => void mail.tick(), MAIL_SYNC_MS);
// The outbox (undo send and send later) and snoozes are stored, so both carry on after a restart.
const outboxTimer = setInterval(() => void mail.sendDue(), MAIL_OUTBOX_MS);
const snoozeTimer = setInterval(() => void mail.wakeSnoozed(), MAIL_SNOOZE_MS);
// Card 28: follow up reminders, stored, checked every minute.
const remindTimer = setInterval(() => void mail.checkReminders(), MAIL_REMIND_MS);
// Card 26: uploads not sent within 24 h are removed (checked hourly and at start).
const uploadSweep = () => { try { mail.sweepUploads(); } catch { console.error('btd upload cleanup failed'); } };
uploadSweep();
const uploadTimer = setInterval(uploadSweep, 60 * 60 * 1000);
const firstMail = setTimeout(() => void mail.tick(), 5 * 1000);
const minutely = setInterval(() => void google.tick(), 60 * 1000);
const timer = setInterval(keepScores, 60 * 60 * 1000);
const firstReports = setTimeout(keepScores, 60 * 1000);
const timerExpiry = setInterval(() => {
  try { store.timer.sweep(); }
  catch { console.error('btd timer expiry sweep failed'); }
}, 1000);
const btdPort = Number(process.env.PORT ?? 3000);
const webRoot = resolve(import.meta.dir, '../../web/dist');
const server = Bun.serve({ hostname: '127.0.0.1', port: btdPort, maxRequestBodySize: 26 * 1024 * 1024,
  idleTimeout: 30, fetch: application(store, { webRoot, build, reports, google, serverConfig, mail, ...(demo ? { demoClock: (ms: number) => { demoOffset += ms; } } : {}) }) });
console.log(`btd server: http://127.0.0.1:${server.port}`);
if (demo) console.log('Synthetic owner only. Sign in with synthetic-owner / synthetic-password.');
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { clearInterval(timer); clearInterval(minutely); clearTimeout(firstReports); clearInterval(timerExpiry); clearInterval(mailTimer); clearInterval(outboxTimer); clearInterval(snoozeTimer); clearInterval(remindTimer); clearInterval(uploadTimer); clearTimeout(firstMail); fakeGmail?.stop(); server.stop(true); store.close(); process.exit(0); });
