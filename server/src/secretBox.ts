// AES-256-GCM box for secrets at rest (the Google refresh token). Ported from pigeon, same owner.
// Format: v1.<nonce, 12 bytes>.<ciphertext + 16 byte tag>, base64url.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 32 bytes as base64 or hex. */
export function parseSecretKey(value: string): Buffer {
  const text = value.trim();
  const key = /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
  if (key.length !== 32) throw new Error('BTD_SECRET_KEY must be 32 bytes, base64 or hex');
  return key;
}

/**
 * BTD_SECRET_KEY when set; else secret.key next to the database, made (mode 0600) on first start.
 * The log line says only that the file was made, never the key. An in-memory database gets a key for this run only.
 */
export function loadSecretKey(databasePath: string, env: Record<string, string | undefined> = process.env, log: (message: string) => void = console.error): Buffer {
  if (env.BTD_SECRET_KEY) return parseSecretKey(env.BTD_SECRET_KEY);
  if (databasePath === ':memory:') return randomBytes(32);
  const file = join(dirname(databasePath), 'secret.key');
  if (existsSync(file)) return parseSecretKey(readFileSync(file, 'utf8'));
  const key = randomBytes(32);
  writeFileSync(file, key.toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
  chmodSync(file, 0o600);
  log(`btd created ${file} to encrypt stored Google keys; back it up with the database.`);
  return key;
}

export const isSealed = (value: string) => value.startsWith('v1.');

export function seal(key: Buffer, plaintext: string): string {
  const nonce = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, nonce);
  const body = Buffer.concat([c.update(plaintext, 'utf8'), c.final(), c.getAuthTag()]);
  return `v1.${nonce.toString('base64url')}.${body.toString('base64url')}`;
}

export function open(key: Buffer, box: string): string {
  const [version, nonce, body] = box.split('.');
  if (version !== 'v1' || !nonce || !body) throw new Error('unknown secret box version');
  const raw = Buffer.from(body, 'base64url');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64url'));
  d.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString('utf8');
}
