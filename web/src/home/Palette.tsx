/** ⌘K (A3 "Ask"): jump to a list or a page, or save what you typed as a note. btd answers no questions (no AI model). */
import { TOOLS } from './WorkspaceTools';
import { useState } from 'react';
import { useHome, type ListKey } from './context';

const CMDS: [string, ListKey | string, string][] = [['To read', 'toRead', '1'], ['To do', 'toDo', '2'], ['To review', 'toReview', '3'], ['All mail', '#mail', 'M'], ['Calendar', '#calendar', 'A'], ['All tasks', '#tasks', 'T'],
  ['Long term goals', '#goals', 'G'], ['Screen time', '#screen', 'S'], ['Write something', 'write', '/'], ['Settings', '#settings/mail', ',']];
for (const [hash, label] of Object.entries(TOOLS)) CMDS.push([label, hash, '']);

export function Palette({ onClose }: { onClose: () => void }) {
  const { api, act, setPanel, bar } = useHome();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const items = [...(q.trim() ? [{ l: `Save as a note: “${q.trim()}”`, note: q.trim() }] : []),
    ...CMDS.filter(([l]) => !q.trim() || l.toLowerCase().includes(q.trim().toLowerCase())).map(([l, h, k]) => ({ l: `Go to ${l}`, h, k }))];
  const run = (i: number) => {
    const it = items[i]; if (!it) return;
    onClose();
    if ('note' in it) return void act('Saved to btd. Goes to your agent tonight', async () => { const { note } = await api().noteCreate(it.note!); return () => api().noteArchive(note.id); });
    if (it.h === 'write') { location.hash = '#home'; setTimeout(() => bar.current?.focus(), 60); }
    else if (it.h!.startsWith('#')) location.hash = it.h!;
    else setPanel(it.h as ListKey);
  };
  return (
    <div className="pal on" role="dialog" aria-modal="true" aria-label="Jump or save a note" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="box">
        <label className="sr" htmlFor="palIn">Jump somewhere, or save a note</label>
        <input id="palIn" autoFocus autoComplete="off" placeholder="Jump somewhere, or save a note" value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, Math.min(items.length - 1, s + (e.key === 'ArrowDown' ? 1 : -1)))); }
            if (e.key === 'Enter') { e.preventDefault(); run(sel); }
            if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
          }} />
        <ul id="palList" role="listbox" aria-label="Results">{items.map((it, i) => <li key={it.l} role="option" aria-selected={i === sel} onClick={() => run(i)}>{it.l}{'k' in it && it.k ? <span className="kbd k">{it.k}</span> : null}</li>)}</ul>
      </div>
    </div>
  );
}
