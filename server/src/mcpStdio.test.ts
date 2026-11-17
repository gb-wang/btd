import { afterEach, beforeEach, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { TaskDatabase } from './store';
import { application } from './app';

/** scripts/mcp-stdio.ts, the bridge Claude Desktop starts, against a synthetic btd. */
let store: TaskDatabase, server: ReturnType<typeof Bun.serve>;
beforeEach(() => {
  store = new TaskDatabase(':memory:', () => new Date('2026-11-17T09:00:00.000Z'));
  store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(1, 'synthetic-owner', 'x');
  store.db.query('INSERT INTO projects(account,key,tag,color) VALUES (?,?,?,?)').run(1, 'syn', 'SYN', '#4F6BED');
  store.mint(1, 'sk-synthetic-all');
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: application(store) });
});
afterEach(() => { server.stop(true); store.close(); });

const run = async (token: string, lines: string[]) => {
  const child = Bun.spawn([process.execPath, resolve(import.meta.dir, '../../scripts/mcp-stdio.ts')], {
    env: { ...process.env, BTD_URL: `http://127.0.0.1:${server.port}/`, BTD_TOKEN: token }, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });
  child.stdin.write(lines.join('\n') + '\n');
  await child.stdin.end();
  const out = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  return out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
};

test('forwards messages in order and stays silent on notifications', async () => {
  const out = await run('sk-synthetic-all', [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'synthetic', version: '1' } } }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'create_work_item', arguments: { project: 'SYN', name: 'Synthetic item' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_work_items', arguments: {} } }),
    'not json',
  ]);
  expect(out.map((m) => m.id)).toEqual([1, 2, 3, null]);
  expect(out[0].result.serverInfo.name).toBe('btd');
  expect(out[1].result.structuredContent.item.key).toBe('SYN-1');
  expect(out[2].result.structuredContent.total).toBe(1);
  expect(out[3].error.code).toBe(-32700);
});

test('a refused token becomes a JSON-RPC error the client can show', async () => {
  const [answer] = await run('sk-wrong', [JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' })]);
  expect(answer).toMatchObject({ id: 7, error: { code: -32603 } });
  expect(answer.error.message).toContain('btd refused the token');
});
