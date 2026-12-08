// Card 34: importance rules, agent marks and the urgency and level of a row (GOAL-ui.md check 5). Synthetic rows, fixed day.
import { describe, expect, test } from 'bun:test';
import type { InboxRow } from '../../shared/lib/mail';
import { TaskDatabase } from './store';
import { decide, ImportanceMarks, level, mailRule, taskRule, urgency } from './importance';

const TODAY = '2026-12-08';
export const mailRow = (over: Partial<InboxRow> = {}): InboxRow => ({ id: 't-syn', accountId: 'owner@example.test', from: { name: 'Syn Person', email: 'syn@example.test' },
  subject: 'Synthetic', snippet: 'Synthetic text', time: '2026-12-08T14:00:00.000Z', count: 1, labels: [], unread: false, pinned: false, kind: 'people',
  starred: false, snoozedUntil: null, labelIds: ['INBOX'], newSender: false, blocked: false, waiting: false, noReply: false, aside: null, due: null, steps: null,
  remindAt: null, groupKey: 'syn@example.test', ...over });

describe('mail rules', () => {
  test('unread in People is important; read People mail is not', () => {
    expect(mailRule(mailRow({ unread: true }))).toBe('Unread mail from a person');
    expect(mailRule(mailRow())).toBeNull();
    expect(mailRule(mailRow({ unread: true, kind: 'newsletter' }))).toBeNull();
  });
  test('Gmail IMPORTANT counts only from an allowed sender', () => {
    expect(mailRule(mailRow({ kind: 'notification', labelIds: ['INBOX', 'IMPORTANT'] }))).toBe('Gmail marked it important');
    expect(mailRule(mailRow({ kind: 'notification', labelIds: ['INBOX', 'IMPORTANT'], newSender: true }))).toBeNull();
    expect(mailRule(mailRow({ kind: 'notification', labelIds: ['INBOX', 'IMPORTANT'], blocked: true }))).toBeNull();
  });
});

describe('task rules', () => {
  const task = (priority: string, target_date: string | null = null) => ({ priority, target_date });
  test('urgent or high priority, or due within 3 days (late included)', () => {
    expect(taskRule(task('urgent'), TODAY)).toBe('Urgent priority');
    expect(taskRule(task('high'), TODAY)).toBe('High priority');
    expect(taskRule(task('medium'), TODAY)).toBeNull();
    expect(taskRule(task('none', '2026-12-11'), TODAY)).toBe('Due in 3 days');
    expect(taskRule(task('low', '2026-12-09'), TODAY)).toBe('Due tomorrow');
    expect(taskRule(task('none', '2026-12-08'), TODAY)).toBe('Due today');
    expect(taskRule(task('none', '2026-12-01'), TODAY)).toBe('Overdue');
    expect(taskRule(task('none', '2026-12-12'), TODAY)).toBeNull();
  });
});

describe('agent marks beat the rules', () => {
  test('decide', () => {
    expect(decide(undefined, 'High priority')).toEqual({ important: true, reason: 'High priority', by: 'rules' });
    expect(decide(undefined, null)).toEqual({ important: false, reason: null, by: 'rules' });
    expect(decide({ important: false, reason: 'Handled elsewhere' }, 'High priority')).toEqual({ important: false, reason: 'Handled elsewhere', by: 'agent' });
    expect(decide({ important: true, reason: 'Gabriel asked' }, null)).toEqual({ important: true, reason: 'Gabriel asked', by: 'agent' });
  });
  test('marks are stored per kind and id; null clears back to the rules; a reason is one line and required', () => {
    const store = new TaskDatabase(':memory:', () => new Date('2026-12-08T15:00:00.000Z'));
    const marks = new ImportanceMarks(store);
    marks.set(1, { kind: 'mail', id: 't-1', important: true, reason: 'From the advisor' });
    marks.set(1, { kind: 'task', id: 't-1', important: false, reason: 'Not now' });
    expect(marks.get(1, 'mail', 't-1')).toEqual({ important: true, reason: 'From the advisor' });
    expect(marks.get(1, 'task', 't-1')).toEqual({ important: false, reason: 'Not now' });
    marks.set(1, { kind: 'mail', id: 't-1', important: null });
    expect(marks.get(1, 'mail', 't-1')).toBeUndefined();
    expect(() => marks.set(1, { kind: 'mail', id: 't-2', important: true })).toThrow();
    expect(() => marks.set(1, { kind: 'mail', id: 't-2', important: true, reason: 'two\nlines' })).toThrow();
  });
});

describe('urgency is color only, level is bars', () => {
  test('urgency from the due day', () => {
    expect(['2026-12-01', '2026-12-08', '2026-12-11', '2026-12-12', null].map((d) => urgency(d, TODAY))).toEqual(['late', 'today', 'soon', 'later', 'none']);
  });
  test('level: urgent 3, high 2, medium or agent marked 1', () => {
    expect([level('urgent', 'rules'), level('high', 'rules'), level('medium', 'rules'), level('none', 'agent'), level('none', 'rules')]).toEqual([3, 2, 1, 1, 1]);
    expect(level('urgent', 'agent')).toBe(3);
  });
});
