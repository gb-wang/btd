#!/usr/bin/env bun
/**
 * btd's MCP server over stdio, for clients that start a local command instead of calling a URL
 * (Claude Desktop, and any other stdio MCP client). It forwards each newline-delimited JSON-RPC
 * message from stdin to btd's `POST /api/mcp` with the access token and writes the answer to
 * stdout. No dependencies; docs/MCP.md.
 *
 *   BTD_URL    btd's address (default https://btd.gbwang.me)
 *   BTD_TOKEN  an access token with tasks:read (and tasks:write for the write tools)
 *
 * stdout carries only protocol messages; anything else goes to stderr, which clients log.
 */
const base = (process.env.BTD_URL ?? 'https://btd.gbwang.me').replace(/\/+$/, '');
const token = process.env.BTD_TOKEN?.trim() ?? '';
const endpoint = base + '/api/mcp';
const log = (text: string) => process.stderr.write(`btd mcp: ${text}\n`);
const write = (message: unknown) => process.stdout.write(JSON.stringify(message) + '\n');

if (!token) log('BTD_TOKEN is not set; every call will fail. Create a token in btd › Settings › Security & API.');

type Message = { jsonrpc?: string; id?: string | number | null; method?: string };

/** One message to btd; a request always gets an answer back, even when btd cannot be reached. */
async function forward(line: string) {
  let message: Message;
  try { message = JSON.parse(line); }
  catch { write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
  const isRequest = message && typeof message === 'object' && message.id !== undefined && message.method !== undefined;
  const fail = (text: string) => { if (isRequest) write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: text } }); else log(text); };
  try {
    const response = await fetch(endpoint, {
      method: 'POST', body: line, signal: AbortSignal.timeout(60_000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'btd-mcp-stdio' },
    });
    if (response.status === 202) return;
    const text = await response.text();
    let body: unknown = null;
    try { body = JSON.parse(text); } catch {}
    if (body && typeof body === 'object' && (body as Message).jsonrpc === '2.0') { write(body); return; }
    const reason = (body as { error?: string } | null)?.error;
    if (response.status === 401) fail('btd refused the token: ' + (reason ?? 'sign in again') + '. Check BTD_TOKEN.');
    else if (response.status === 403) fail('btd: ' + (reason ?? 'this token lacks a scope') + '. Give the token tasks:read (and tasks:write to change items).');
    else fail(`btd answered ${response.status}${reason ? ': ' + reason : ''}`);
  } catch (error) {
    fail(`Cannot reach btd at ${base}: ${(error as Error).message}`);
  }
}

// Messages are answered in the order they arrive.
let queue = Promise.resolve();
let buffer = '';
const decoder = new TextDecoder();
const reader = Bun.stdin.stream().getReader();
for (;;) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  let end: number;
  while ((end = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, end).trim();
    buffer = buffer.slice(end + 1);
    if (line) queue = queue.then(() => forward(line));
  }
}
if (buffer.trim()) queue = queue.then(() => forward(buffer.trim()));
await queue;
export {};
