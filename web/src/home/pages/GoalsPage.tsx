/**
 * #goals in the new shell (card 37): add, edit the title and progress, pin, reorder the pinned ones, and
 * archive. Pinned goals come first in their order (GET /api/v1/goals), as the home's left margin shows them.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Goal } from '@btd/shared/goals';
import { pageData } from './data';
import { moveId } from './model';
import { Ring, usePageEnter, useToast } from './parts';

export function GoalsPage() {
  const api = pageData().store.api;
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [title, setTitle] = useState('');
  const { toast, act } = useToast();
  const rootRef = useRef<HTMLElement>(null);
  const load = useCallback(async () => setGoals((await api.goals()).goals), [api]);
  useEffect(() => { void load().catch(() => setGoals([])); }, [load]);
  usePageEnter(rootRef, String(goals !== null));
  const pinned = (goals ?? []).filter((g) => g.pinned).map((g) => g.id);
  const move = (id: string, by: -1 | 1) => act('Moved', async () => { await api.goalReorder(moveId(pinned, id, by)); return async () => { await api.goalReorder(pinned); }; }, load);

  return (
    <section className="pg" data-page="goals" data-slot="goals" aria-label="Goals" ref={rootRef}>
      <header className="pg-head"><h1>Goals</h1></header>
      <form className="pg-add" onSubmit={(e) => { e.preventDefault(); const t = title.trim(); if (!t) return;
        void act(`Added: ${t}`, async () => { const { goal } = await api.goalCreate({ title: t }); setTitle(''); return async () => { await api.goalArchive(goal.id); }; }, load); }}>
        <input aria-label="New goal" placeholder="A goal, in a few words" value={title} onChange={(e) => setTitle(e.target.value)} />
      </form>
      <div className="pg-list">
        {!goals && <p className="pg-note">Loading goals…</p>}
        {goals && !goals.length && <p className="pg-note">No goals yet.</p>}
        {goals?.map((g) => { const i = pinned.indexOf(g.id);
          return <div key={g.id} className="pr pg-goal" data-goal={g.id} data-pinned={g.pinned || undefined}>
            <Ring value={g.progress / 100} label={`${g.progress} percent`} />
            <span className="pr-main">
              <input className="pr-edit" aria-label={`Title: ${g.title}`} defaultValue={g.title}
                onBlur={(e) => { const t = e.target.value.trim(); if (t && t !== g.title) void act('Saved', async () => { await api.goalUpdate({ id: g.id, title: t }); return async () => { await api.goalUpdate({ id: g.id, title: g.title }); }; }, load); }} />
              <input type="range" min={0} max={100} step={5} aria-label={`Progress: ${g.title}`} defaultValue={g.progress}
                onPointerUp={(e) => { const v = Number((e.target as HTMLInputElement).value); if (v !== g.progress) void act(`${v}%`, async () => { await api.goalUpdate({ id: g.id, progress: v }); return async () => { await api.goalUpdate({ id: g.id, progress: g.progress }); }; }, load); }}
                onKeyUp={(e) => { const v = Number((e.target as HTMLInputElement).value); if (v !== g.progress) void api.goalUpdate({ id: g.id, progress: v }).then(load); }} />
            </span>
            <span className="pr-acts" data-always="">
              {g.pinned && <>
                <button type="button" aria-label={`Move up: ${g.title}`} disabled={i <= 0} onClick={() => void move(g.id, -1)}>↑</button>
                <button type="button" aria-label={`Move down: ${g.title}`} disabled={i >= pinned.length - 1} onClick={() => void move(g.id, 1)}>↓</button></>}
              <button type="button" aria-label={`${g.pinned ? 'Unpin' : 'Pin'}: ${g.title}`} aria-pressed={g.pinned}
                onClick={() => void act(g.pinned ? 'Unpinned' : 'Pinned', async () => { await api.goalPin(g.id, !g.pinned); return async () => { await api.goalPin(g.id, g.pinned); }; }, load)}>{g.pinned ? 'Unpin' : 'Pin'}</button>
              <button type="button" data-tone="danger" aria-label={`Archive: ${g.title}`} onClick={() => void act('Archived', async () => { await api.goalArchive(g.id); return async () => { await api.goalArchive(g.id, false); }; }, load)}>Archive</button>
            </span>
          </div>; })}
      </div>
      {toast}
    </section>
  );
}
