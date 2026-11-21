import { describe, expect, test } from 'bun:test';
import { languageOrder, parseEvent } from './nlp';

// Friday, November 20, 2026, 10:00 local.
const ref = new Date(2026, 10, 20, 10, 0);
const at = (day: number, hour: number, minute = 0, month = 10) => new Date(2026, month, day, hour, minute).getTime();

describe('natural-language events', () => {
  test('a title, a time, a length and a place', () => {
    const parsed = parseEvent('Lunch with Sam tomorrow at 1pm for 90 min @ Café Luna', ref, ['en']);
    expect(parsed.title).toBe('Lunch with Sam');
    expect(parsed.start!.getTime()).toBe(at(21, 13));
    expect(parsed.end!.getTime()).toBe(at(21, 14, 30));
    expect(parsed).toMatchObject({ allDay: false, location: 'Café Luna', guests: [], meet: false, kind: null });
  });

  test('ranges, an hour by default, and whole days', () => {
    expect(parseEvent('Standup 9-9:30am', ref, ['en'])).toMatchObject({ title: 'Standup', start: new Date(at(21, 9)), end: new Date(at(21, 9, 30)) });
    expect(parseEvent('Review on Monday at 3pm', ref, ['en'])).toMatchObject({ title: 'Review', start: new Date(at(23, 15)), end: new Date(at(23, 16)) });
    const trip = parseEvent('Offsite Dec 3 to Dec 5', ref, ['en']);
    expect(trip).toMatchObject({ title: 'Offsite', allDay: true, start: new Date(2026, 11, 3), end: new Date(2026, 11, 5) });
    expect(parseEvent('Dentist next tuesday', ref, ['en'])).toMatchObject({ title: 'Dentist', allDay: true, start: new Date(2026, 10, 24) });
    expect(parseEvent('Just a title', ref, ['en'])).toMatchObject({ title: 'Just a title', start: null, end: null });
  });

  test('other languages, tried after the person\'s own', () => {
    expect(parseEvent('Treffen morgen um 15 Uhr für 30 Minuten', ref)).toMatchObject({ title: 'Treffen', start: new Date(at(21, 15)), end: new Date(at(21, 15, 30)) });
    expect(parseEvent('Réunion demain à 14h', ref)).toMatchObject({ title: 'Réunion', start: new Date(at(21, 14)) });
    expect(parseEvent('Cena el viernes a las 20:00', ref)).toMatchObject({ title: 'Cena', start: new Date(at(20, 20)) });
    expect(parseEvent('明日の15時に会議', ref)).toMatchObject({ start: new Date(at(21, 15)) });
    expect(parseEvent('明天下午3点开会', ref).start!.getTime()).toBe(at(21, 15));
    expect(languageOrder(['de-AT', 'xx'])).toEqual(expect.arrayContaining(['de', 'en']));
    expect(languageOrder(['de-AT'])[0]).toBe('de');
  });

  test('guests, a Meet link, focus time and out of office', () => {
    const sync = parseEvent('Sync with ada@example.com and lin@example.com friday 2pm on meet', ref, ['en']);
    expect(sync).toMatchObject({ title: 'Sync', guests: ['ada@example.com', 'lin@example.com'], meet: true, start: new Date(at(20, 14)) });
    expect(parseEvent('Deep work tomorrow 9am-11am', ref, ['en'])).toMatchObject({ kind: 'focusTime', title: '' });
    expect(parseEvent('Focus time: writing tomorrow 9-11am', ref, ['en'])).toMatchObject({ kind: 'focusTime', title: 'writing' });
    expect(parseEvent('OOO monday 9am to 5pm', ref, ['en'])).toMatchObject({ kind: 'outOfOffice', start: new Date(at(23, 9)), end: new Date(at(23, 17)) });
    expect(parseEvent('Meet Sam for coffee', ref, ['en'])).toMatchObject({ meet: false, title: 'Meet Sam for coffee' });
  });
});
