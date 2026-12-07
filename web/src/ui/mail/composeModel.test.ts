import { describe, expect, test } from 'bun:test';
import { countdown, draftFor, parseAddresses, toAddress, quoted, sendLaterPresets, snoozePresets, subjectFor } from './composeModel';
import type { MailMessage } from './model';

const msg = (extra: Partial<MailMessage> = {}): MailMessage => ({ id: 'm1', threadId: 't1', from: { name: 'Syn Ada', email: 'ada@example.test' },
  to: [{ email: 'owner@example.test' }, { name: 'Syn Bo', email: 'bo@example.test' }], cc: [{ email: 'cy@example.test' }, { email: 'OWNER@example.test' }],
  subject: 'Lunch plan', snippet: '', bodyText: 'First line\nSecond line', date: '2026-12-01T15:00:00Z', labelIds: [], unread: false, ...extra });
const me = 'owner@example.test';

describe('recipients', () => {
  test('reply goes to the sender only', () => {
    const d = draftFor('reply', msg(), me);
    expect([d.to, d.cc, d.bcc]).toEqual([['Syn Ada <ada@example.test>'], [], []]);
    expect([d.threadId, d.replyTo]).toEqual(['t1', 'm1']);
  });
  test('reply all keeps everyone but yourself, without repeats', () => {
    const d = draftFor('replyAll', msg({ to: [{ email: 'owner@example.test' }, { email: 'bo@example.test' }, { email: 'ada@example.test' }] }), me);
    expect(d.to).toEqual(['Syn Ada <ada@example.test>', 'bo@example.test']);
    expect(d.cc).toEqual(['cy@example.test']);
  });
  test('replying to your own sent message goes to its recipients', () => {
    const d = draftFor('reply', msg({ from: { email: me } }), me);
    expect(d.to).toEqual(['Syn Bo <bo@example.test>']);
  });
  test('forward starts with no recipients and no thread', () => {
    const d = draftFor('forward', msg(), me);
    expect([d.to, d.cc, d.threadId, d.replyTo]).toEqual([[], [], undefined, undefined]);
  });
  test('new mail is empty', () => expect(draftFor('new', null, me)).toEqual({ to: [], cc: [], bcc: [], subject: '', body: '', quote: '' }));
});

describe('subject prefix', () => {
  test('Re and Fwd once', () => {
    expect(subjectFor('reply', 'Lunch plan')).toBe('Re: Lunch plan');
    expect(subjectFor('replyAll', 'RE: Lunch plan')).toBe('RE: Lunch plan');
    expect(subjectFor('forward', 'Fwd: Lunch plan')).toBe('Fwd: Lunch plan');
    expect(subjectFor('forward', 'Re: Lunch plan')).toBe('Fwd: Re: Lunch plan');
    expect(subjectFor('reply', '')).toBe('Re: (no subject)');
  });
});

describe('quoted text', () => {
  test('a reply quotes each line under the sender and date', () => {
    expect(quoted('reply', msg(), 'America/New_York')).toBe('On Dec 1, 2026, 10:00 AM, Syn Ada <ada@example.test> wrote:\n> First line\n> Second line');
  });
  test('a forward carries the header block and the body unquoted', () => {
    expect(quoted('forward', msg(), 'America/New_York')).toBe(['---------- Forwarded message ---------', 'From: Syn Ada <ada@example.test>',
      'Date: Dec 1, 2026, 10:00 AM', 'Subject: Lunch plan', 'To: owner@example.test, Syn Bo <bo@example.test>', 'Cc: cy@example.test, OWNER@example.test', '', 'First line\nSecond line'].join('\n'));
  });
});

describe('addresses', () => {
  test('splits on commas and checks each one', () => {
    expect(parseAddresses('ada@example.test, Syn Bo <bo@example.test>; nope')).toEqual([
      { text: 'ada@example.test', valid: true }, { text: 'Syn Bo <bo@example.test>', valid: true }, { text: 'nope', valid: false }]);
    expect(parseAddresses(' , ')).toEqual([]);
    expect(parseAddresses('a@b')[0]!.valid).toBe(false);
  });
  test('a chip becomes the address object the server takes', () => {
    expect(toAddress('Syn Bo <bo@example.test>')).toEqual({ name: 'Syn Bo', email: 'bo@example.test' });
    expect(toAddress(' ada@example.test ')).toEqual({ email: 'ada@example.test' });
    expect(toAddress('"Syn, Cy" <cy@example.test>')).toEqual({ name: 'Syn, Cy', email: 'cy@example.test' });
  });
});

describe('snooze and send later presets in New York', () => {
  const ny = 'America/New_York';
  const at = (p: { id: string; at: string }[]) => Object.fromEntries(p.map((x) => [x.id, x.at]));
  test('a Thursday morning', () => {
    // 2026-12-03 is a Thursday; 14:00Z is 09:00 in New York (EST, UTC-5).
    expect(at(snoozePresets(new Date('2026-12-03T14:00:00Z'), ny))).toEqual({ later: '2026-12-03T23:00:00.000Z', tomorrow: '2026-12-04T13:00:00.000Z',
      weekend: '2026-12-05T14:00:00.000Z', nextWeek: '2026-12-07T13:00:00.000Z' });
  });
  test('late evening drops Later today; the weekend drops This weekend', () => {
    expect(snoozePresets(new Date('2026-12-03T23:30:00Z'), ny).map((p) => p.id)).toEqual(['tomorrow', 'weekend', 'nextWeek']);
    expect(snoozePresets(new Date('2026-12-05T15:00:00Z'), ny).map((p) => p.id)).toEqual(['later', 'tomorrow', 'nextWeek']);
  });
  test('a Monday sends next Monday; daylight time is honoured', () => {
    expect(at(sendLaterPresets(new Date('2026-12-07T15:00:00Z'), ny))).toEqual({ tomorrow: '2026-12-08T13:00:00.000Z', monday: '2026-12-14T13:00:00.000Z' });
    expect(at(sendLaterPresets(new Date('2026-07-01T15:00:00Z'), ny)).tomorrow).toBe('2026-07-02T12:00:00.000Z');
  });
});

describe('undo send countdown', () => {
  const sendAt = '2026-12-07T12:00:10.000Z';
  test('counts whole seconds down to sent', () => {
    expect(countdown(sendAt, Date.parse('2026-12-07T12:00:00.000Z'))).toEqual({ seconds: 10, sent: false });
    expect(countdown(sendAt, Date.parse('2026-12-07T12:00:09.200Z'))).toEqual({ seconds: 1, sent: false });
    expect(countdown(sendAt, Date.parse('2026-12-07T12:00:10.000Z'))).toEqual({ seconds: 0, sent: true });
  });
});
