/** bkemo encrypted archive v1 reader, deliberately ported from bkemoTransfer.ts.
 * Derived from bkemo / Blinko under GPLv3. No legacy server runtime is imported.
 * Decryption is in memory; callers choose where protected evidence is written.
 */
import { createDecipheriv, createHash, scryptSync } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

export const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
function container(bytes: Buffer, magic: string) {
  const start = magic.length + 4;
  if (bytes.length < start || bytes.subarray(0, magic.length).toString() !== magic) throw new Error('Invalid encrypted archive');
  const length = bytes.readUInt32BE(magic.length);
  if (length < 1 || length > 65536 || start + length > bytes.length) throw new Error('Invalid encrypted header length');
  const header = JSON.parse(bytes.subarray(start, start + length).toString());
  if (header.version !== 1 || typeof header.siteId !== 'string' || typeof header.createdAt !== 'string') throw new Error('Unsupported archive version');
  return { header, ciphertext: bytes.subarray(start + length) };
}
function key(passphrase: string, kdf: any) {
  if (passphrase.length < 8 || kdf?.name !== 'scrypt' || kdf.N !== 32768 || kdf.r !== 8 || kdf.p !== 1) throw new Error('Unsupported archive key derivation');
  return scryptSync(passphrase, Buffer.from(kdf.salt, 'base64'), 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}
function decrypt(bytes: Buffer, secret: Buffer, parameters: any, aad: Buffer) {
  if (parameters?.algorithm !== 'aes-256-gcm') throw new Error('Unsupported archive cipher');
  const cipher = createDecipheriv('aes-256-gcm', secret, Buffer.from(parameters.iv, 'base64'));
  cipher.setAAD(aad); cipher.setAuthTag(Buffer.from(parameters.tag, 'base64'));
  return Buffer.concat([cipher.update(bytes), cipher.final()]);
}

/** Read a bounded ZIP from its central directory, including data descriptor archives. */
export function unzip(bytes: Buffer): Map<string, Buffer> {
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) {
    if (bytes.readUInt32LE(at) === 0x06054b50 && at + 22 + bytes.readUInt16LE(at + 20) === bytes.length) { end = at; break; }
  }
  if (end < 0 || bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) throw new Error('Invalid or split ZIP');
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16), total = 0;
  const files = new Map<string, Buffer>();
  if (count > 20000 || count === 65535) throw new Error('Too many ZIP entries');
  for (let index = 0; index < count; index++) {
    if (at + 46 > end || bytes.readUInt32LE(at) !== 0x02014b50) throw new Error('Invalid ZIP directory');
    const flags = bytes.readUInt16LE(at + 8), method = bytes.readUInt16LE(at + 10);
    const compressed = bytes.readUInt32LE(at + 20), size = bytes.readUInt32LE(at + 24);
    const length = bytes.readUInt16LE(at + 28), extra = bytes.readUInt16LE(at + 30), comment = bytes.readUInt16LE(at + 32);
    const offset = bytes.readUInt32LE(at + 42);
    if (at + 46 + length + extra + comment > end) throw new Error('Truncated ZIP directory');
    const name = bytes.subarray(at + 46, at + 46 + length).toString('utf8');
    at += 46 + length + extra + comment;
    if (flags & 1 || ![0, 8].includes(method) || name.includes('\\') || name.includes('\0') || name.startsWith('/') || name.split('/').includes('..') || files.has(name)) throw new Error('Unsafe ZIP entry');
    total += size;
    if (total > 512 * 1024 * 1024 || size > 128 * 1024 * 1024) throw new Error('Archive exceeds import size limit');
    if (offset + 30 > bytes.length || bytes.readUInt32LE(offset) !== 0x04034b50) throw new Error('Invalid ZIP file header');
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28);
    if (start + compressed > bytes.length) throw new Error('Truncated ZIP file');
    const packed = bytes.subarray(start, start + compressed);
    const value = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: Math.max(1, size) });
    if (value.length !== size) throw new Error('ZIP size mismatch');
    if (!name.endsWith('/')) files.set(name, value);
  }
  return files;
}

export function readBk(backup: Buffer, recovery: Buffer, passphrase: string): { data: any; files: Map<string, Buffer>; backupHash: string } {
  const savedKey = container(recovery, 'BKEMOKEY1');
  const archive = container(backup, 'BKEMOBK1');
  if (savedKey.header.format !== 'bkemo-recovery-key' || archive.header.format !== 'bkemo-bk' || savedKey.header.siteId !== archive.header.siteId) throw new Error('Recovery key and backup do not match');
  const siteKey = decrypt(savedKey.ciphertext, key(passphrase, savedKey.header.kdf), savedKey.header.encryption, Buffer.from(`bkemo-recovery:${savedKey.header.siteId}:${savedKey.header.createdAt}`));
  if (siteKey.length !== 32) throw new Error('Invalid recovered key');
  const aad = Buffer.from(`bkemo:1:${archive.header.siteId}:${archive.header.createdAt}`);
  const inner = decrypt(archive.ciphertext, key(passphrase, archive.header.kdf), archive.header.outer, aad);
  const files = unzip(decrypt(inner, siteKey, archive.header.inner, aad));
  const manifest = JSON.parse(files.get('manifest.json')?.toString() ?? 'null');
  if (manifest?.format !== 'bkemo-bk-manifest' || manifest.version !== 1 || !manifest.data) throw new Error('Invalid archive manifest');
  for (const item of [manifest.data, ...(manifest.attachments ?? [])]) {
    const value = files.get(item.path);
    if (!value || value.length !== item.size || sha256(value) !== item.sha256) throw new Error('Archive checksum verification failed');
  }
  const data = JSON.parse(files.get('data.json')?.toString() ?? 'null');
  if (data?.format !== 'bkemo-portable' || data.version !== 1) throw new Error('Unsupported portable data');
  return { data, files, backupHash: sha256(backup) };
}
