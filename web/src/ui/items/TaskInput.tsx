/**
 * The task input: one line that becomes a work item. Geist's ClearableInput with the
 * capture syntax highlighted in place and what it extracted shown beneath as chips
 * (docs/DESIGN.md#task-input). Enter adds; Escape clears.
 */
import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AddOutline, CloseOutline } from '@makeplane/propel/icons';
import type { WorkItemFeed } from '@btd/shared/work-items';
import { ClearableInput, LoadingDots } from '../geist';
import { parseCapture, type Capture, type CaptureToken } from './capture';

const KIND_NAMES: Record<CaptureToken['kind'], string> = { project: 'Project', state: 'State', priority: 'Priority', label: 'Label', due: 'Due', start: 'Starts', repeat: 'Repeats', until: 'Until' };
export const SYNTAX_HINT = '#project ~state !priority @due ^start, or due:fri p:high';

type Props = {
  feed: WorkItemFeed; defaultProject: string | null; today: string;
  /** Used when the line names no due date (the calendar's selected day). */
  defaultDue?: string | null;
  label: string; placeholder: string;
  onCreate: (capture: Capture & { projectId: string }) => Promise<boolean>;
  /** Extra controls after the field, such as the calendar's project menu. */
  suffix?: ReactNode;
  className?: string;
};

/** The line again, transparent, with each token marked: drawn behind the field so the marks sit under the typed text. */
export function CaptureMarks({ text, tokens, scroll = 0 }: { text: string; tokens: CaptureToken[]; scroll?: number }) {
  if (!text || !tokens.length) return null;
  const parts: ReactNode[] = [];
  let at = 0;
  tokens.forEach((t, i) => { parts.push(text.slice(at, t.start), <mark key={i} data-ok={t.ok || undefined}>{text.slice(t.start, t.end)}</mark>); at = t.end; });
  parts.push(text.slice(at));
  return <span style={{ transform: `translateX(${-scroll}px)` }}>{parts}</span>;
}

export const CAPTURE_KINDS = KIND_NAMES;

export function TaskInput({ feed, defaultProject, today, defaultDue = null, label, placeholder, onCreate, suffix, className = '' }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [scroll, setScroll] = useState(0);
  const [focused, setFocused] = useState(false);
  const hintId = useId();
  const input = useRef<HTMLInputElement | null>(null);
  const capture = useMemo(() => parseCapture(text, { projects: feed.projects, states: feed.states, labels: feed.labels, defaultProject, today, start: defaultDue ?? today }), [text, feed, defaultProject, today, defaultDue]);
  const projectId = capture.projectId ?? defaultProject;
  const disabled = !defaultProject && !feed.projects.some((p) => !p.archived_on);
  const sync = () => setScroll(input.current?.scrollLeft ?? 0);

  const submit = async () => {
    if (!capture.name || !projectId || busy) return;
    setBusy(true);
    // A repeating line makes one work item per date, each due that day.
    let ok = true;
    if (capture.series) for (const date of capture.series) ok = await onCreate({ ...capture, projectId, targetDate: date, series: null }) && ok;
    else ok = await onCreate({ ...capture, projectId, targetDate: capture.targetDate ?? defaultDue });
    setBusy(false);
    // A refused add keeps the line so nothing typed is lost.
    if (ok) { setText(''); setScroll(0); }
  };
  const removeToken = (t: CaptureToken) => { setText((text.slice(0, t.start) + text.slice(t.end)).replace(/\s{2,}/g, ' ').trimStart()); input.current?.focus(); };

  const underlay = text && capture.tokens.length ? <CaptureMarks text={text} tokens={capture.tokens} scroll={scroll} /> : null;

  return (
    <form className={`btd-task-input ${className}`} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <ClearableInput inputRef={input} aria-label={label} placeholder={placeholder} value={text} disabled={disabled || busy}
        onChange={(value) => { setText(value); requestAnimationFrame(sync); }} onScroll={sync} onSelect={sync} onKeyUp={sync}
        prefix={busy ? <LoadingDots size={3} /> : <AddOutline />} shortcut="capture" underlay={underlay} suffix={suffix}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} aria-describedby={hintId} />
      {focused && !text && <p id={hintId} className="btd-task-hint">Type a title, then <code>{SYNTAX_HINT}</code></p>}
      {text.trim() !== '' && (
        <div className="btd-task-preview" aria-live="polite">
          {busy ? <LoadingDots>Adding</LoadingDots> : (<>
            <span className="btd-task-title">{capture.name || <em>Add a title</em>}</span>
            {!capture.projectId && projectId && <span className="btd-chip">{feed.projects.find((p) => p.id === projectId)?.identifier}</span>}
            {capture.tokens.map((t, i) => (
              <span key={i} className="btd-chip" data-ok={t.ok || undefined} title={t.ok ? `${KIND_NAMES[t.kind]}: ${t.display}` : `${t.display}. It stays in the title.`}>
                <span className="btd-chip-kind">{KIND_NAMES[t.kind]}</span>{t.display}
                <button type="button" aria-label={`Remove ${t.text}`} onClick={() => removeToken(t)}><CloseOutline /></button>
              </span>
            ))}
            {!capture.targetDate && !capture.series && defaultDue && <span className="btd-chip"><span className="btd-chip-kind">Due</span>{defaultDue === today ? 'Today' : defaultDue}</span>}
          </>)}
        </div>
      )}
    </form>
  );
}
