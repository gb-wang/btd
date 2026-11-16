import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { TaskDatabase } from './store';
import { application } from './app';
import { Redar, type RedarConfig } from './redar';
import { ServerConfig } from './serverConfig';

/** A synthetic rakazo: records what btd posts to the bot's webhook and answers as rakazo does. */
let now: Date, store: TaskDatabase, sent: { url: string; authorization: string | null; body: unknown }[], answer: () => Response;
const config: RedarConfig = { url: 'https://rakazo.example/api/v1/bots/bot_1/webhook', key: 'synthetic-key', timeZone: 'America/New_York' };
const redar = (value: Partial<RedarConfig> = {}) => new Redar(store, () => ({ ...config, ...value }), async (request) => {
  sent.push({ url: request.url, authorization: request.headers.get('authorization'), body: await request.json() });
  return answer();
});

beforeEach(() => {
  now = new Date('2026-11-16T03:30:00Z'); store = new TaskDatabase(':memory:', () => now); sent = [];
  answer = () => Response.json({ ok: true, messageId: 'm1', runId: 'r1', seq: 1 });
});
afterEach(() => store.close());

describe('asking redar to write', () => {
  test('posts the brief\'s day and the day before to the webhook, with the key, and remembers when', async () => {
    const asker = redar();
    // 03:30 UTC is still November 15 in New York.
    expect(asker.status()).toEqual({ configured: true, asked: null, briefDate: '2026-11-15', reportDate: '2026-11-14' });
    const asked = { at: now.toISOString(), briefDate: '2026-11-15', reportDate: '2026-11-14' };
    expect(await asker.ask()).toEqual({ configured: true, asked, briefDate: '2026-11-15', reportDate: '2026-11-14' });
    expect(sent).toEqual([{ url: config.url!, authorization: 'Bearer synthetic-key', body: { event: 'btd.generate', brief_date: '2026-11-15', report_date: '2026-11-14' } }]);
    expect(asker.status().asked).toEqual(asked);
  });

  test('a second request within a minute starts nothing; a later one does', async () => {
    const asker = redar();
    await asker.ask();
    now = new Date(now.getTime() + 30_000);
    await expect(asker.ask()).rejects.toMatchObject({ status: 429 });
    now = new Date(now.getTime() + 31_000);
    await asker.ask();
    expect(sent).toHaveLength(2);
  });

  test('without a webhook, or with one that is not plain https, nothing is sent', async () => {
    expect(redar({ key: null }).status().configured).toBe(false);
    await expect(redar({ key: null }).ask()).rejects.toMatchObject({ status: 409 });
    await expect(redar({ url: 'http://rakazo.example/hook' }).ask()).rejects.toMatchObject({ status: 409 });
    await expect(redar({ url: 'https://user:pass@rakazo.example/hook' }).ask()).rejects.toMatchObject({ status: 409 });
    expect(sent).toEqual([]);
  });

  test('a refused key, a bot with no listening routine and an unreachable rakazo are errors, and are not remembered', async () => {
    const asker = redar();
    answer = () => Response.json({ error: 'Unauthorized' }, { status: 401 });
    await expect(asker.ask()).rejects.toMatchObject({ status: 502, message: 'Rakazo refused the webhook key' });
    answer = () => Response.json({ ok: true, ignored: true });
    await expect(asker.ask()).rejects.toMatchObject({ status: 409, message: 'Redar has no active routine with a Webhook trigger' });
    answer = () => { throw new Error('synthetic network failure'); };
    await expect(asker.ask()).rejects.toMatchObject({ status: 502, message: 'Could not reach rakazo' });
    expect(asker.status().asked).toBeNull();
  });

  test('the routes need the settings scopes, which redar\'s own token lacks, and the key is never read back', async () => {
    const serverConfig = new ServerConfig(store, {});
    const app = application(store, { serverConfig, redar: new Redar(store, () => ({ url: serverConfig.get('redar', 'webhook'), key: serverConfig.get('redar', 'webhookKey'), timeZone: 'America/New_York' }),
      async (request) => { sent.push({ url: request.url, authorization: request.headers.get('authorization'), body: await request.json() }); return answer(); }) });
    const owner = 'sk-demo-owner', bot = 'sk-demo-redar';
    store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-1', 'unused');
    store.mint(1, owner); store.mint(1, bot, undefined, ['screentime:read', 'brief:write', 'pages:write']);
    const call = (path: string, token: string, body?: unknown) => app(new Request('http://btd.test' + path, { method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }));
    expect(await (await call('/api/v1/settings/redar', owner)).json()).toMatchObject({ configured: false, asked: null });
    expect((await call('/api/v1/settings/redar/ask', owner, {})).status).toBe(409);
    const saved = await (await call('/api/v1/settings/server', owner, { group: 'redar', values: { webhook: config.url, webhookKey: 'synthetic-key' } })).json();
    expect(saved.fields.find((f: { key: string }) => f.key === 'webhookKey')).toMatchObject({ value: null, preview: '…-key' });
    expect(await (await call('/api/v1/settings/redar/ask', owner, {})).json()).toMatchObject({ configured: true, asked: { reportDate: '2026-11-14' } });
    expect(sent).toHaveLength(1);
    expect((await call('/api/v1/settings/redar/ask', bot, {})).status).toBe(403);
    expect((await call('/api/v1/settings/redar', bot)).status).toBe(403);
    expect(sent).toHaveLength(1);
  });
});
