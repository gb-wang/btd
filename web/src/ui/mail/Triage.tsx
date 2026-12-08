/**
 * Card 29: triage parts on btd's Geist pieces, after pigeon DESIGN.md 7 to 9: the greeting line,
 * the bulk bar, the thread's details block (due with quick picks, steps), and the follow up picks.
 */
import { useEffect, useState } from 'react';
import { Button } from '../primitives';
import type { MailStep, MailSummary, ThreadResponse } from './model';
import { duePicks, greeting, remindPresets, type TriageKey } from './triageModel';

const local = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const dueLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function Greeting({ summary, onJump }: { summary: MailSummary; onJump: (key: TriageKey) => void }) {
  const g = greeting(summary, new Date());
  return <section aria-label="Summary" className="btd-mail-greeting">
    <span>{g.hello} </span>
    {g.clear ? <span className="text-primary">All clear.</span> : g.parts.map((p, i) => <span key={p.text}>{i ? (i === g.parts.length - 1 ? ', and ' : ', ') : ''}
      <button type="button" className="btd-mail-greeting-part" onClick={() => onJump(p.key)}>{p.text}</button>{i === g.parts.length - 1 ? '.' : ''}</span>)}
  </section>;
}

export type BulkVerb = 'done' | 'snooze' | 'aside' | 'label' | 'read' | 'unread' | 'trash';
const VERBS: [BulkVerb, string][] = [['done', 'Done'], ['snooze', 'Snooze'], ['aside', 'Set aside'], ['label', 'Label'], ['read', 'Read'], ['unread', 'Unread'], ['trash', 'Trash']];
export function BulkBar({ count, disabled, onAction, onClear }: { count: number; disabled: boolean; onAction: (v: BulkVerb) => void; onClear: () => void }) {
  return <div role="toolbar" aria-label="Selection" className="btd-mail-bulk">
    <span className="text-body-sm-medium text-primary">{count} selected</span>
    {VERBS.map(([v, label]) => <Button key={v} tone="quiet" disabled={disabled} onClick={() => onAction(v)}>{label}</Button>)}
    <span className="flex-1" />
    <Button tone="quiet" onClick={onClear}>Clear</Button>
  </div>;
}

/** Follow up picks for a menu: In 1, 3 or 7 days at 8:00 New York time, or a picked time. */
export function RemindItems({ onPick }: { onPick: (at: string) => void }) {
  const [pick, setPick] = useState('');
  return <>
    {remindPresets(new Date()).map((p) => <button key={p.id} type="button" role="menuitem" className="btd-mail-menu-item" onClick={() => onPick(p.at)}>
      <span className="flex-1">{p.label}</span><span className="text-tertiary">{local(p.at)}</span></button>)}
    <div className="btd-mail-menu-pick">
      <input type="datetime-local" aria-label="Remind at" className="btd-field" value={pick} onChange={(e) => setPick(e.target.value)} />
      <Button disabled={!pick || Date.parse(pick) <= Date.now()} onClick={() => onPick(new Date(pick).toISOString())}>Set reminder</Button>
    </div>
  </>;
}

/** pigeon's details table for a thread: due (date, quick picks, Clear) and the steps checklist. */
export function Details({ thread, onDue, onSteps }: { thread: ThreadResponse; onDue: (date: string | null) => void; onSteps: (steps: MailStep[]) => void }) {
  const [steps, setSteps] = useState<MailStep[]>(thread.stepList ?? []);
  const [text, setText] = useState('');
  useEffect(() => setSteps(thread.stepList ?? []), [thread.id]);
  const save = (next: MailStep[]) => { setSteps(next); onSteps(next); };
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= steps.length) return; const next = [...steps]; [next[i], next[j]] = [next[j]!, next[i]!]; save(next); };
  return <section aria-label="Details" className="btd-mail-details-block">
    <div className="btd-mail-details-row">
      <span className="btd-mail-details-label">Due</span>
      <input type="date" aria-label="Due date" className="btd-field" value={thread.due?.date ?? ''} onChange={(e) => onDue(e.target.value || null)} />
      {duePicks(new Date()).map((p) => <Button key={p.id} tone="quiet" onClick={() => onDue(p.date)}>{p.label}</Button>)}
      {thread.due && <Button tone="quiet" onClick={() => onDue(null)}>Clear</Button>}
    </div>
    <div className="btd-mail-details-row" data-top="">
      <span className="btd-mail-details-label">Steps</span>
      <div className="grid flex-1 gap-1">
        {steps.length > 0 && <ul aria-label="Steps" className="btd-mail-steps">
          {steps.map((s, i) => <li key={s.id ?? `new-${i}`} data-done={s.done || undefined}>
            <input type="checkbox" aria-label={s.text} checked={s.done} onChange={() => save(steps.map((x, j) => j === i ? { ...x, done: !x.done } : x))}
              onKeyDown={(e) => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); move(i, e.key === 'ArrowUp' ? -1 : 1); } }} />
            <span className="flex-1">{s.text}</span>
            <button type="button" className="btd-mail-file-get" aria-label={`Remove step ${s.text}`} onClick={() => save(steps.filter((_, j) => j !== i))}>×</button>
          </li>)}
        </ul>}
        {steps.length < 20 && <input aria-label="Add a step" placeholder="Add a step" className="btd-field" maxLength={200} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) { e.preventDefault(); save([...steps, { text: text.trim(), done: false }]); setText(''); } }} />}
      </div>
    </div>
  </section>;
}
