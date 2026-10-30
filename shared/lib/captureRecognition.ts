import { dueLabel, IMPORTANCE_MARKS, resolveTaskDate } from './lineTasks';
import { findSchedulePhrase, formatRepeat } from './taskSchedule';

/** UTF-16 offsets into the original source, never the arrow's search query. */
export type CaptureRecognition = {
  from: number;
  to: number;
  kind: 'due' | 'importance' | 'schedule';
  source: string;
  canonical: string;
  label: string;
};

/** Recognition is shared by parsing and the inline editor; no editor-only metadata. */
export function recognizeCapture(text: string, now = new Date()): CaptureRecognition[] {
  const first = text.split('\n', 1)[0];
  const arrow = /\s+(?:->|<-)(?:\s|$)/.exec(first);
  const left = arrow ? first.slice(0, arrow.index) : first;
  const spans: CaptureRecognition[] = [];
  let explicitDue = false;
  for (const m of left.matchAll(/(^|\s)due:(\S+)/gi)) {
    const due = resolveTaskDate(m[2], now);
    if (due === undefined) continue;
    explicitDue = true;
    const from = m.index! + m[1].length;
    spans.push({ from, to: from + m[0].length - m[1].length, kind: 'due', source: `due:${m[2]}`, canonical: `due:${due ?? 'none'}`, label: due ? dueLabel(due, now) : 'No date' });
  }
  for (const m of left.matchAll(IMPORTANCE_MARKS)) {
    spans.push({ from: m.index!, to: m.index! + m[0].length, kind: 'importance', source: m[0], canonical: m[0], label: `Importance ${m[0].length}` });
  }
  // An explicit valid due token (including none) wins; its natural-language
  // neighbour remains literal title text rather than silently disappearing.
  if (!explicitDue) {
    const phrase = findSchedulePhrase(left, now);
    if (phrase) {
      // The schedule reader tolerates terminal punctuation; capture retains it.
      const to = phrase.to - (/[.;:]+$/.exec(left.slice(phrase.from, phrase.to))?.[0].length ?? 0);
      const repeat = phrase.repeat ? ` every:${formatRepeat(phrase.repeat)}` : '';
      spans.push({ from: phrase.from, to, kind: phrase.repeat ? 'schedule' : 'due', source: left.slice(phrase.from, to), canonical: `${phrase.from > 0 && !/\s/.test(left[phrase.from - 1]) ? ' ' : ''}due:${phrase.due}${repeat}${left[to] && !/\s/.test(left[to]) ? ' ' : ''}`, label: `${dueLabel(phrase.due, now)}${repeat ? `, repeats ${formatRepeat(phrase.repeat!)}` : ''}` });
    }
  }
  return spans.sort((a, b) => a.from - b.from);
}
