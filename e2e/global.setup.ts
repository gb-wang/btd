// Seeds the throwaway synthetic server once: a project and two work items, so pages have rows to measure.
// Uses the fixture bearer that exists only with BTD_LOCAL_DEMO=1 (docs/LOCAL-DEVELOPMENT.md).
import type { FullConfig } from '@playwright/test';

export default async function seed(config: FullConfig) {
  const base = config.projects[0]?.use.baseURL;
  if (!base) throw new Error('baseURL is not set');
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(new URL(path, base), {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer sk-demo-phase2', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  const projects = await call('/api/v1/btd/projects') as { projects: { tag: string }[] };
  if (!projects.projects.some((p) => p.tag === 'SYN')) await call('/api/v1/btd/projects/promote', { tag: 'SYN', name: 'Synthetic' });
  const feed = await call('/api/v1/work-items') as { projects: { id: string }[]; items?: unknown[] };
  if ((feed.items ?? []).length) return;
  const project_id = feed.projects[0]?.id;
  for (const name of ['Synthetic hold target', 'Synthetic second item with a longer name to check wrapping on narrow phones']) {
    await call('/api/v1/work-items/create', { id: crypto.randomUUID(), project_id, name });
  }
}
