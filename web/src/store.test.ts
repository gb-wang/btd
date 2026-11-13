import { describe, expect, test } from 'bun:test';
import { BtdClient } from './api';
import { Store } from './store';

const session = { token: 'sk-demo-token', endpoint: 'http://localhost:3000', name: 'Synthetic owner', expiresAt: Date.now() + 86400000 };
function setup(handler: (path: string, init?: RequestInit) => Response | Promise<Response>, signedIn = true) {
  return new Store({ session: signedIn ? session : null, client: new BtdClient(session.endpoint, session.token,
    (async (url, init) => handler(new URL(String(url)).pathname, init)) as typeof fetch) });
}
const json = (value: unknown, status = 200) => Response.json(value, { status });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const projects = { projects: [{ tag: 'SYN', color: '#4F6BED', archivedOn: null, name: 'Synthetic' }], rules: [] };

describe('browser state through its public interface', () => {
  test('signed out, nothing is read', async () => {
    let calls = 0;
    const store = setup(() => { calls++; return json({}); }, false);
    await store.refreshHealth(); await store.refreshProjects();
    expect(calls).toBe(0);
    expect(store.current.health).toBeNull();
  });

  test('health reads are coalesced', async () => {
    let profile = 0;
    const store = setup((path) => {
      if (path.endsWith('/profile')) profile++;
      return path.endsWith('/plane/items') ? json({ connected: true, syncedAt: null, error: null, user: null, projects: [], items: [] }) : json({ user: { name: 'Synthetic' } });
    });
    await Promise.all([store.refreshHealth(), store.refreshHealth()]);
    expect(profile).toBe(1);
    expect(store.current.health?.parts.find((p) => p.id === 'server')?.status).toBe('ok');
  });

  test('signing out clears state at once and drops a late answer', async () => {
    const response = deferred<Response>();
    const store = setup((path) => path.endsWith('/btd/projects') ? response.promise : json({}));
    const refresh = store.refreshProjects();
    await store.signOut();
    response.resolve(json(projects));
    await refresh;
    expect(store.current.session).toBeNull();
    expect(store.current.projects).toBeNull();
  });

  test('a projects write keeps what the server returns; a refusal throws and changes nothing', async () => {
    let refuse = false;
    const store = setup((path) => {
      if (path.endsWith('/projects/promote')) return refuse ? json({ error: 'Another project already has that tag' }, 409) : json(projects);
      if (path.endsWith('/btd/projects')) return json(projects);
      return json({ projects: [], unassigned: [], days: [] });
    });
    await store.writeProjects('promote', { tag: 'SYN' });
    expect(store.current.projects?.projects.map((p) => p.tag)).toEqual(['SYN']);
    refuse = true;
    await expect(store.writeProjects('promote', { tag: 'SYN' })).rejects.toThrow('Another project already has that tag');
    expect(store.current.projects?.projects.map((p) => p.tag)).toEqual(['SYN']);
    expect(store.busy).toBe(false);
  });
});
