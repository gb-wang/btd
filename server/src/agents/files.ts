/**
 * Files attached to a turn. Hermes's own browser upload is switched off on the owner's host
 * and capped at 16 MiB, so btd keeps attachments itself: the bytes land under the data
 * directory, the row in `agent_files`, and the turn carries an unguessable link that the
 * bot fetches from this server. Short text is inlined into the turn instead (the browser
 * decides), so a pasted note never needs a round trip. Files older than thirty days are
 * swept.
 */
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { HttpError } from '../contract';
import type { TaskDatabase } from '../store';

/** The most one attachment may hold; nginx and Bun's request limit must allow it too. */
export const FILE_LIMIT = 1024 * 1024 * 1024;
const KEEP_DAYS = 30;
const SAFE = /[^A-Za-z0-9._ -]+/g;

export type AgentFile = { id: string; account: number; profile: string; name: string; type: string; size: number; createdAt: string };

export class AgentFiles {
  constructor(readonly store: TaskDatabase, readonly dir: string) {
    store.db.exec('CREATE TABLE IF NOT EXISTS agent_files(id TEXT PRIMARY KEY,account INTEGER NOT NULL,profile TEXT NOT NULL,name TEXT NOT NULL,type TEXT NOT NULL,size INTEGER NOT NULL,created TEXT NOT NULL)');
  }
  /** A file name safe to store and to put in a header. */
  static safeName(name: string): string {
    const clean = name.replace(SAFE, '-').replace(/^[. -]+/, '').slice(0, 120);
    return clean || 'attachment';
  }
  private path(id: string) { return join(this.dir, id); }

  /** Streams `body` to disk; refuses more than FILE_LIMIT and cleans up after a short write. */
  async save(account: number, profile: string, name: string, type: string, body: ReadableStream<Uint8Array> | null, declared: number | null): Promise<AgentFile> {
    if (!body) throw new HttpError(400, 'No file was sent');
    if (declared !== null && declared > FILE_LIMIT) throw new HttpError(413, 'That file is larger than 1 GiB');
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const id = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    const target = this.path(id);
    const writer = Bun.file(target).writer();
    const reader = body.getReader();
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > FILE_LIMIT) throw new HttpError(413, 'That file is larger than 1 GiB');
        writer.write(value);
      }
      await writer.end();
    } catch (error) {
      try { await writer.end(); } catch { /* already closed */ }
      await rm(target, { force: true });
      throw error;
    } finally { reader.releaseLock(); }
    if (!size) { await rm(target, { force: true }); throw new HttpError(400, 'The file is empty'); }
    const safe = AgentFiles.safeName(name), kind = /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type.toLowerCase() : 'application/octet-stream';
    const createdAt = this.store.now().toISOString();
    this.store.db.query('INSERT INTO agent_files(id,account,profile,name,type,size,created) VALUES (?,?,?,?,?,?,?)').run(id, account, profile, safe, kind, size, createdAt);
    return { id, account, profile, name: safe, type: kind, size, createdAt };
  }

  /** The file for a link; the id is the capability, so there is no account check. */
  get(id: string): AgentFile | null {
    if (!/^[0-9a-f]{64}$/.test(id)) return null;
    const row = this.store.db.query('SELECT id,account,profile,name,type,size,created AS createdAt FROM agent_files WHERE id=?').get(id) as AgentFile | null;
    return row ?? null;
  }
  /** A response that serves the file inline for media and text, as a download otherwise. */
  async serve(file: AgentFile, head = false): Promise<Response> {
    const path = this.path(file.id);
    try { await stat(path); } catch { throw new HttpError(404, 'That file is gone'); }
    const inline = /^(image|video|audio)\//.test(file.type) || file.type === 'application/pdf' || file.type.startsWith('text/') || file.type === 'application/json';
    const type = file.type === 'text/html' || file.type === 'image/svg+xml' ? 'text/plain; charset=utf-8' : file.type;
    const headers = { 'Content-Type': type, 'Content-Length': String(file.size), 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${file.name.replace(/"/g, '')}"`, 'Content-Security-Policy': "default-src 'none'; sandbox" };
    return new Response(head ? null : Bun.file(path), { headers });
  }
  /** Removes files older than thirty days. */
  async sweep(): Promise<number> {
    const cutoff = new Date(this.store.now().valueOf() - KEEP_DAYS * 86_400_000).toISOString();
    const old = this.store.db.query('SELECT id FROM agent_files WHERE created<?').all(cutoff) as { id: string }[];
    for (const { id } of old) {
      await rm(this.path(id), { force: true });
      this.store.db.query('DELETE FROM agent_files WHERE id=?').run(id);
    }
    return old.length;
  }
}
