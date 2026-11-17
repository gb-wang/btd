#!/usr/bin/env bun
/**
 * Adds btd's work items to Claude Desktop as an MCP server (docs/MCP.md). It points the app at
 * scripts/mcp-stdio.ts with this machine's Bun, so nothing is downloaded at launch.
 *
 *   bun run mcp:install [--url https://btd.gbwang.me] [--config <path>] [--name btd] [--remove]
 *
 * The token is asked for (so it stays out of shell history) unless BTD_TOKEN is set. It is checked
 * against btd before anything is written. The config keeps every other key; the old file is kept
 * beside it as .bak. Restart Claude Desktop afterwards.
 */
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';

const { values: flags } = parseArgs({ options: {
  url: { type: 'string', default: 'https://btd.gbwang.me' },
  config: { type: 'string', default: resolve(homedir(), 'Library/Application Support/Claude/claude_desktop_config.json') },
  name: { type: 'string', default: 'btd' },
  remove: { type: 'boolean', default: false },
  'skip-check': { type: 'boolean', default: false },
} });
const url = flags.url!.replace(/\/+$/, '');
const configPath = resolve(flags.config!);
const bridge = resolve(import.meta.dir, 'mcp-stdio.ts');

const config: { mcpServers?: Record<string, unknown> } & Record<string, unknown> =
  existsSync(configPath) ? JSON.parse(await readFile(configPath, 'utf8') || '{}') : {};

if (flags.remove) {
  if (!config.mcpServers?.[flags.name!]) { console.log(`No ${flags.name} server in ${configPath}.`); process.exit(0); }
  delete config.mcpServers[flags.name!];
} else {
  const token = (process.env.BTD_TOKEN ?? prompt('btd access token (Settings › Security & API, tasks:read and tasks:write):') ?? '').trim();
  if (!token) { console.error('No token given.'); process.exit(1); }
  if (!flags['skip-check']) {
    const answer = await fetch(url + '/api/mcp', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }).catch((error: Error) => { console.error(`Cannot reach ${url}: ${error.message}`); process.exit(1); });
    const body = await answer.json().catch(() => null) as { result?: { tools: { name: string }[] }; error?: string } | null;
    if (!answer.ok || !body?.result) { console.error(`btd refused the token (${answer.status}${body?.error ? ': ' + body.error : ''}).`); process.exit(1); }
    const tools = body.result.tools.map((t) => t.name);
    console.log(`Token works: ${tools.length} tools${tools.includes('create_work_item') ? '' : ' (read only: the token lacks tasks:write)'}.`);
  }
  config.mcpServers = { ...config.mcpServers, [flags.name!]: { command: process.execPath, args: [bridge], env: { BTD_URL: url, BTD_TOKEN: token } } };
}

await mkdir(dirname(configPath), { recursive: true });
if (existsSync(configPath)) await copyFile(configPath, configPath + '.bak');
await writeFile(configPath, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
await chmod(configPath, 0o600);
console.log(`${flags.remove ? 'Removed' : 'Added'} ${flags.name} in ${configPath}. Restart Claude Desktop.`);
