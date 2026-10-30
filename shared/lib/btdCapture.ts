/**
 * The capture grammar, shared by every client: one line of text becomes a
 * task draft. This is what the browser's capture box, the Mac's ⌃W panel and
 * the iPhone share sheet all speak.
 *
 * A capture line may carry:
 *
 *   Buy milk due:tomorrow !! #shopping -> Weekly shop
 *
 *   - `due:` a due date token (today, fri, 3d, 9/27, 2026-10-27)
 *   - `every:` a repeat rule
 *   - `!` / `!!` / `!!!` importance, standing alone or glued to a word
 *   - `#back` `#todo` `#doing` `#done` a stage, `#tag` an ordinary tag
 *   - `A -> B` the new task A is a subtask of existing task B
 *   - `A <- B` the new task A is the parent of existing task B
 *
 * A stage tag, a due token, a repeat token and the marks are consumed; the
 * rest is the title. Tags stay out of the title but ride along on the task.
 * The arrow's right side is only a query: a link exists once the writer picks
 * an existing task, by id.
 */
import {
  IMPORTANCE_MARKS, STAGE_TAGS, takeStageTags, takeTags, type Importance, type TaskStatus,
} from './lineTasks';
import { resolveTaskDate } from './lineTasks';
import { splitCaptureArrow, type CaptureArrow } from './btdArrows';
import { recognizeCapture } from './captureRecognition';
export { recognizeCapture, type CaptureRecognition } from './captureRecognition';

export type CaptureDraft = {
  title: string;
  stage: 'backlog' | 'todo' | 'doing' | 'done';
  importance: Importance;
  /** A calendar day, `YYYY-MM-DD`, or null when the line named no date. */
  due: string | null;
  /** The raw `every:` value, or null. */
  repeat: string | null;
  tags: string[];
  /** The link the writer asked for, with only its search query resolved. */
  arrow: CaptureArrow | null;
};

const DUE_TOKEN = /(^|\s)due:(\S+)/gi;
const REPEAT_TOKEN = /(^|\s)every:(\S+)/gi;

/** The stage a wire value uses. The parser's `open` is the wire's `todo`. */
const WIRE_STAGE: Record<TaskStatus, CaptureDraft['stage']> = {
  backlog: 'backlog', open: 'todo', doing: 'doing', done: 'done',
};

/**
 * Reads one capture line. `now` fixes the meaning of relative dates, so the
 * same line typed on two days means two different days, and the resolved
 * calendar day is stored, never the token.
 */
export function parseCapture(text: string, now = new Date()): CaptureDraft {
  // Resolve natural phrases through the same source spans the editor uses.
  let canonical = text;
  const recognized = recognizeCapture(text, now);
  const schedulePunctuation = recognized.some(span => span.kind !== 'importance' && /^[ \t]*[.;:]/.test(text.slice(span.to)));
  for (const span of [...recognized].reverse()) {
    canonical = canonical.slice(0, span.from) + span.canonical + canonical.slice(span.to);
  }
  const { text: withoutArrow, arrow } = splitCaptureArrow(canonical);

  const staged = takeStageTags(withoutArrow);
  const tagged = takeTags(staged.text);

  let importance: Importance = 0;
  let due: string | null = null;
  let repeat: string | null = null;

  const withoutDue = tagged.text.replace(DUE_TOKEN, (_full, lead: string, raw: string) => {
    const resolved = resolveTaskDate(raw, now);
    if (resolved === undefined) return _full;
    due = resolved;
    return lead;
  });

  const withoutRepeat = withoutDue.replace(REPEAT_TOKEN, (_full, lead: string, raw: string) => {
    repeat ??= raw;
    return lead;
  });

  const withoutMarks = withoutRepeat.replace(IMPORTANCE_MARKS, (marks: string) => {
    importance = Math.max(importance, marks.length) as Importance;
    return '';
  });

  const collapsed = withoutMarks.replace(/[ \t]{2,}/g, ' ').trim();
  const title = schedulePunctuation ? collapsed.replace(/ +([.;:]+)(?=\s|$)/g, '$1') : collapsed;
  const stage = staged.status ? WIRE_STAGE[staged.status] : 'backlog';

  return { title, stage, importance, due, repeat, tags: tagged.tags, arrow };
}

/** True when the line would produce a task with a title. */
export function isCaptureable(text: string): boolean {
  return parseCapture(text).title.length > 0;
}

/** The stage tags a writer can use, for a hint row under the capture box. */
export const CAPTURE_STAGE_HINTS = Object.entries(STAGE_TAGS).map(([tag, status]) => ({ tag, stage: WIRE_STAGE[status] }));
