/**
 * What every part of the home shares: the server's summary (GET /api/v1/home), tonight's notes, the work item
 * feed (for the grammar), the one open list, the thread read in place, and undo: every change made here
 * pushes its inverse, and z or the toast's Undo runs the last one.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Home, Note } from '@btd/shared/goals';
import type { WorkItemFeed } from '@btd/shared/work-items';
import type { BtdClient } from '../api';
import { localDay } from '../ui/items/model';

export type ListKey = 'toRead' | 'toDo' | 'toReview';
export const LISTS: ListKey[] = ['toRead', 'toDo', 'toReview'];
type Undo = () => Promise<unknown>;
export type Toast = { text: string; undo: boolean; at: number } | null;

export type HomeCtx = {
  api: () => BtdClient; feed: WorkItemFeed | null; home: Home | null; notes: Note[]; today: string;
  panel: ListKey | null; setPanel: (k: ListKey | null) => void; reading: string | null; setReading: (id: string | null) => void;
  act: (label: string, run: () => Promise<Undo | void>) => Promise<void>; undo: () => Promise<void>; toast: Toast; say: (text: string) => void;
  bar: React.RefObject<HTMLTextAreaElement | null>;
  /** "Standup at 10:00, in 20 min": today's next event, or null. */
  next: string | null;
};
const Ctx = createContext<HomeCtx | null>(null);
export const useHome = () => useContext(Ctx)!;

export function HomeProvider({ api, feed, next, children }: { api: () => BtdClient; feed: WorkItemFeed | null; next: string | null; children: React.ReactNode }) {
  const [home, setHome] = useState<Home | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [panel, setPanelState] = useState<ListKey | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const undos = useRef<Undo[]>([]);
  const bar = useRef<HTMLTextAreaElement | null>(null);
  const today = localDay();
  const reload = useCallback(async () => {
    const [h, n] = await Promise.all([api().home(), api().notes().catch(() => null)]);
    setHome(h); if (n) setNotes(n.notes.filter((x) => !x.archivedAt));
  }, [api]);
  useEffect(() => { void reload().catch(() => {}); }, [reload, feed]);
  useEffect(() => { const f = () => void reload().catch(() => {}); addEventListener('focus', f); return () => removeEventListener('focus', f); }, [reload]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.undo ? 5000 : 2200); return () => clearTimeout(t); }, [toast]);
  const say = useCallback((text: string) => setToast({ text, undo: false, at: Date.now() }), []);
  const act = useCallback(async (label: string, run: () => Promise<Undo | void>) => {
    try {
      const back = await run();
      if (back) undos.current.push(back);
      setToast({ text: label, undo: !!back, at: Date.now() });
    } catch (e) { say(`Not saved: ${e instanceof Error ? e.message : String(e)}`); }
    await reload().catch(() => {});
  }, [reload, say]);
  const undo = useCallback(async () => {
    const back = undos.current.pop(); if (!back) return;
    await back().catch(() => {}); await reload().catch(() => {}); say('Undone');
  }, [reload, say]);
  const setPanel = useCallback((k: ListKey | null) => { setReading(null); setPanelState((prev) => (prev === k ? null : k)); }, []);
  return <Ctx.Provider value={{ api, feed, home, notes, today, panel, setPanel, reading, setReading, act, undo, toast, say, bar, next }}>{children}</Ctx.Provider>;
}
