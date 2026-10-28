/**
 * Capture arrows: `A -> B` and `A <- B`.
 *
 * Split out from the task contract so the capture grammar can be used
 * without the wire schema (and its validation library).
 */

/**
 * `A -> B`: the new task A is a subtask of existing task B.
 * `C <- D`: the new task C is the parent of existing task D.
 * The new task is always on the left. The right side is only a search
 * query: a link exists once the writer picks an existing task, by id.
 */
export type CaptureArrow = { direction: 'subtask-of' | 'parent-of'; query: string };

export function splitCaptureArrow(text: string): { text: string; arrow: CaptureArrow | null } {
  const match = /^(.*?\S)\s+(->|<-)\s+(.+)$/.exec(text);
  if (!match) return { text, arrow: null };
  return {
    text: match[1],
    arrow: { direction: match[2] === '->' ? 'subtask-of' : 'parent-of', query: match[3].trim() },
  };
}
