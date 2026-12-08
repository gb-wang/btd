/**
 * The thoughts bar's guess: is this line a note, a task or an email? Pure; guess.test.ts checks it.
 * Email when the line names an address or starts with email, mail or write to; task when btd's
 * grammar (capture.ts) reads any token or the line starts with a doing verb; else a note.
 * The capture is always parsed, so switching kind by hand keeps the fields.
 */
import { parseCapture, type Capture, type CaptureContext } from '../ui/items/capture';

export type GuessKind = 'note' | 'task' | 'email';
export type Guess = { kind: GuessKind; capture: Capture; to?: string; subject?: string };

const ADDRESS = /[^\s<>@,;]+@[^\s<>@,;]+\.[a-z]{2,}/i;
const EMAIL_START = /^(?:e-?mail|mail|write to)\s+/i;
const TASK_START = /^(?:todo:?|to do:?|need to|have to|remember to|buy|book|call|pay|fix|finish|send|ship|renew|schedule|clean|cancel|order|check|review|submit|reply to|follow up)\b/i;
/** After "email Sam" or "write to Ana Ruiz": the rest, as "about …" or "that …". */
const RECIPIENT = /^(?:e-?mail|mail|write to)\s+([^\s@]+@\S+|[A-Z][\w.'-]*(?:\s+[A-Z][\w.'-]*)?)\s*(.*)$/s;

const sentence = (s: string) => {
  const t = s.replace(/^(?:that|about)\s+/i, (m) => (/^about/i.test(m) ? m : '')).replace(/[\s.?!]+$/, '').trim().slice(0, 78);
  return t ? t[0]!.toUpperCase() + t.slice(1) : '';
};

export function guess(text: string, ctx: CaptureContext): Guess {
  const line = text.trim();
  const capture = parseCapture(line, ctx);
  const address = ADDRESS.exec(line)?.[0];
  if (address || EMAIL_START.test(line)) {
    const m = RECIPIENT.exec(line);
    const to = address ?? m?.[1];
    const rest = m ? m[2]! : line.replace(address ?? '', ' ').replace(/\s{2,}/g, ' ');
    const subject = sentence(rest);
    return { kind: 'email', capture, ...(to ? { to } : {}), ...(subject ? { subject } : {}) };
  }
  if (capture.tokens.some((t) => t.ok) || TASK_START.test(line)) return { kind: 'task', capture };
  return { kind: 'note', capture };
}
