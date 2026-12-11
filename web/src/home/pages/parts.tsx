/** Small parts the new shell's pages share (card 37): avatar, importance bars, progress ring, toast with undo, Quiet Geist wash & entrance hooks. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isKeyInput, place, type WashShape } from '../quiet';

const HUES = [210, 150, 35, 280, 330, 190, 0, 100];
export function Avatar({ name }: { name: string }) {
  const hue = HUES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
  const letters = name.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
  return <span className="pa" aria-hidden style={{ '--h': hue } as React.CSSProperties}>{letters}</span>;
}
/** Importance as 1 to 3 bars, never by size or emoji (GOAL-ui check 3). */
export function Bars({ level }: { level: 1 | 2 | 3 }) {
  return <span className="pb" role="img" aria-label={`Importance ${level} of 3`}>{[1, 2, 3].map((i) => <i key={i} data-on={i <= level || undefined} />)}</span>;
}
export function Ring({ value, label }: { value: number; label: string }) {
  const c = 2 * Math.PI * 9;
  return <svg className="pring" width="22" height="22" viewBox="0 0 22 22" role="img" aria-label={label}>
    <circle cx="11" cy="11" r="9" /><circle cx="11" cy="11" r="9" data-v="" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0, Math.min(1, value)))} /></svg>;
}
export function useWide(query = '(min-width: 768px)') {
  const [wide, setWide] = useState(() => matchMedia(query).matches);
  useEffect(() => { const m = matchMedia(query); const on = () => setWide(m.matches); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, [query]);
  return wide;
}
/** Gliding clip-path selection wash for filter/tab strips, re-placed on resize and font load. */
export function useFilterWash(activeKey: string, shape: WashShape = 'rail') {
  const navRef = useRef<HTMLElement>(null);
  const indRef = useRef<HTMLElement>(null);
  const sync = useCallback((resetReady = false) => {
    if (resetReady && indRef.current) delete indRef.current.dataset.ready;
    place(indRef.current, navRef.current?.querySelector<HTMLElement>('[aria-pressed="true"], [aria-current="page"]') ?? null, shape);
  }, [shape]);
  useLayoutEffect(() => { sync(false); }, [activeKey, sync]);
  useEffect(() => {
    const onResize = () => sync(true);
    addEventListener('resize', onResize);
    let cancelled = false;
    document.fonts?.ready.then(() => { if (!cancelled) sync(false); });
    return () => { cancelled = true; removeEventListener('resize', onResize); };
  }, [sync]);
  return { navRef, indRef };
}
/** Staggered Quiet Geist page entrance (never set under keyboard input, cleared after 1.1s). */
export function usePageEnter(rootRef: React.RefObject<HTMLElement | null>, triggerKey: string) {
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const index = () => {
      let i = 0;
      root.querySelectorAll<HTMLElement>('.pg-day, .pr, .ps-card').forEach((n) => {
        n.style.setProperty('--i', String(i++));
      });
    };
    index();
    if (!isKeyInput(root)) root.dataset.enter = 'load';
    else delete root.dataset.enter;
    const timer = setTimeout(() => { delete root.dataset.enter; }, 1100);
    return () => clearTimeout(timer);
  }, [rootRef, triggerKey]);
}
type Undo = () => Promise<unknown>;
/** act runs a change and keeps its inverse; undo (z or the toast) runs the last one. */
export function useToast() {
  const [note, setNote] = useState<{ text: string; undo: boolean; ms?: number } | null>(null);
  const undos = useRef<{ run: Undo; after?: () => unknown }[]>([]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), note.ms ?? 6000); return () => clearTimeout(t); }, [note]);
  /** ms keeps the toast longer than 6 s (card 50: Sending stays until the server's sendAt). */
  const act = useCallback(async (text: string, run: () => Promise<Undo | void>, after?: () => unknown, ms?: number) => {
    try { const back = await run(); if (back) undos.current.push({ run: back, after }); setNote({ text, undo: !!back, ms }); }
    catch (e) { setNote({ text: `Not saved: ${e instanceof Error ? e.message : String(e)}`, undo: false }); }
    await after?.();
  }, []);
  const undo = useCallback(async () => {
    const last = undos.current.pop(); if (!last) return;
    try {
      await last.run(); await last.after?.();
      setNote({ text: 'Undone', undo: false });
    } catch (error) {
      setNote({ text: error instanceof Error ? error.message : 'Could not undo this change', undo: false });
    }
  }, []);
  const toast = note && <div className="ptoast" role="status"><span>{note.text}</span>{note.undo && <button type="button" onClick={() => void undo()}>Undo <span className="kbd">z</span></button>}</div>;
  return { toast, act, undo };
}
