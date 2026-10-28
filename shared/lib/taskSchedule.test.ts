import { describe, expect, test } from 'bun:test';
import { applySchedulePhrase, advanceRepeat, findSchedulePhrase, formatRepeat, nextOccurrence, parseRepeat, repeatLabel, rollRepeat } from './taskSchedule';
import { editLineTask, parseLineTasks } from './lineTasks';
import { setAllTasksDone } from './noteTasks';

// Monday 2026-10-26.
const now = new Date(2026, 9, 26, 9);
const commit = (text: string, times = 20) => {
  const phrase = findSchedulePhrase(text, now, times);
  return phrase ? applySchedulePhrase(text, phrase) : text;
};

describe('schedule phrases', () => {
  test('bare dates at the end of a task', () => {
    expect(commit('calc review sheet creation today')).toBe('calc review sheet creation due:2026-10-26');
    expect(commit('call mom tmr')).toBe('call mom due:2026-10-27');
    expect(commit('call mom tomorrow #life !!')).toBe('call mom #life !! due:2026-10-27');
    expect(commit('finish report by fri')).toBe('finish report due:2026-10-30');
    expect(commit('dentist thursday')).toBe('dentist due:2026-10-29');
    expect(commit('lab report next week')).toBe('lab report due:2026-11-02');
    expect(commit('lab report next thu')).toBe('lab report due:2026-11-05');
    expect(commit('renew passport in 2 weeks')).toBe('renew passport due:2026-11-09');
    expect(commit('book flights 11/20')).toBe('book flights due:2026-11-20');
    expect(commit('book flights oct 30')).toBe('book flights due:2026-10-30');
    expect(commit('book flights 3 dec 2027')).toBe('book flights due:2027-12-03');
  });

  test('ordinary words stay text', () => {
    for (const text of ['read chapter 6', 'call tom', 'sit in the sun', 'tomorrow', 'print 3d model', 'meeting notes 0927', 'every']) {
      expect(findSchedulePhrase(text, now)).toBeNull();
    }
    expect(commit('lunch on sat')).toBe('lunch due:2026-10-31');
  });

  test('repeats', () => {
    expect(commit('lab meeting every thursday')).toBe('lab meeting due:2026-10-29 every:1w-thu/20');
    expect(commit('lab meeting every thursday', 0)).toBe('lab meeting due:2026-10-29 every:1w-thu');
    expect(commit('class every thursday until 09/20')).toBe('class due:2026-10-29 every:1w-thu/2027-09-20');
    expect(commit('reading group every other thursday for 15 times')).toBe('reading group due:2026-10-29 every:2w-thu/15');
    expect(commit('gym every mon, wed and fri')).toBe('gym due:2026-10-26 every:1w-mon,wed,fri/20');
    expect(commit('standup every weekday forever')).toBe('standup due:2026-10-26 every:1w-mon,tue,wed,thu,fri');
    expect(commit('water plants every 3 days x10')).toBe('water plants due:2026-10-26 every:3d/10');
    expect(commit('pay rent monthly')).toBe('pay rent due:2026-10-26 every:1m/20');
    expect(commit('review every week for 4 weeks')).toBe('review due:2026-10-26 every:1w/2026-11-22');
    expect(commit('piano every sat starting 11/7 12 times')).toBe('piano due:2026-11-07 every:1w-sat/12');
  });

  test('a date phrase keeps the repeat already on the line', () => {
    expect(commit('lab every:1w-thu/20 next thu')).toBe('lab every:1w-thu/20 due:2026-11-05');
  });
});

describe('repeat rules', () => {
  test('tokens round-trip and accept shorthand', () => {
    expect(formatRepeat(parseRepeat('thu')!)).toBe('1w-thu');
    expect(formatRepeat(parseRepeat('other-thu/15')!)).toBe('2w-thu/15');
    expect(formatRepeat(parseRepeat('weekdays')!)).toBe('1w-mon,tue,wed,thu,fri');
    expect(formatRepeat(parseRepeat('2w-thu,mon/2027-09-20')!)).toBe('2w-mon,thu/2027-09-20');
    expect(parseRepeat('banana')).toBeUndefined();
    expect(parseRepeat('3d-thu')).toBeUndefined();
    expect(repeatLabel(parseRepeat('2w-thu')!)).toBe('Every other Thu');
    expect(repeatLabel(parseRepeat('1w-mon,tue,wed,thu,fri')!)).toBe('Weekdays');
  });

  test('next occurrences', () => {
    expect(nextOccurrence(parseRepeat('1w-thu')!, '2026-10-29')).toBe('2026-11-05');
    expect(nextOccurrence(parseRepeat('2w-thu')!, '2026-10-29')).toBe('2026-11-12');
    expect(nextOccurrence(parseRepeat('1w-mon,thu')!, '2026-10-26')).toBe('2026-10-29');
    expect(nextOccurrence(parseRepeat('2w-mon,thu')!, '2026-10-29')).toBe('2026-11-09');
    expect(nextOccurrence(parseRepeat('1m')!, '2027-01-31')).toBe('2027-02-28');
    expect(advanceRepeat(parseRepeat('1w/1')!, '2026-10-26')).toBeNull();
    expect(advanceRepeat(parseRepeat('1w/2026-11-01')!, '2026-10-26')).toBeNull();
  });

  test('rolling a completed line', () => {
    expect(rollRepeat('lab **meeting** #dev due:2026-10-29 every:1w-thu/3 !', now)).toEqual({
      done: 'lab **meeting** #dev due:2026-10-29 !',
      next: 'lab **meeting** #dev due:2026-11-05 every:1w-thu/2 !',
    });
    expect(rollRepeat('lab due:2026-10-29 every:1w-thu/1', now)).toEqual({ done: 'lab due:2026-10-29', next: null });
    expect(rollRepeat('lab due:2026-10-29', now)).toBeNull();
  });
});

describe('completing repeating lines', () => {
  const md = 'notes\n  - [ ] lab due:2026-10-29 every:1w-thu/20\n- [ ] other';

  test('completion adds the next occurrence below and drops the repeat from the done line', () => {
    const done = editLineTask(md, 1, { checked: true }, now);
    expect(done).toBe('notes\n  - [x] lab due:2026-10-29\n  - [ ] lab due:2026-11-05 every:1w-thu/19\n- [ ] other');
    const tasks = parseLineTasks(done, now);
    expect(tasks.map(t => [t.text, t.status, t.due, t.repeat])).toEqual([
      ['lab', 'done', '2026-10-29', null],
      ['lab', 'open', '2026-11-05', '1w-thu/19'],
      ['other', 'open', null, null],
    ]);
  });

  test('reopening right away takes the next occurrence back', () => {
    const done = editLineTask(md, 1, { checked: true }, now);
    expect(editLineTask(done, 1, { checked: false }, now)).toBe(md.replace('2026-10-29 every', '2026-10-29 every'));
  });

  test('completing everything rolls each repeat once', () => {
    const all = setAllTasksDone('- [ ] a due:2026-10-26 every:1d/5\n- [ ] b due:2026-10-26 every:1d/5', true);
    expect(all).toBe('- [x] a due:2026-10-26\n- [ ] a due:2026-10-27 every:1d/4\n- [x] b due:2026-10-26\n- [ ] b due:2026-10-27 every:1d/4');
  });
});

describe('schedule phrases next to importance marks', () => {
  const now = new Date(2026, 9, 27, 12);
  const commit = (text: string) => { const p = findSchedulePhrase(text, now); return p ? applySchedulePhrase(text, p) : text; };
  test('marks glued to the date word still leave a date', () => {
    expect(commit('this is a tak !!today')).toBe('this is a tak !! due:2026-10-27');
    expect(commit('call mom today!!')).toBe('call mom !! due:2026-10-27');
    expect(commit('!!today')).toBe('!! due:2026-10-27');
  });
  test('a date right after leading marks is read before the title', () => {
    expect(commit('!!today call mom')).toBe('!! call mom due:2026-10-27');
    expect(commit('! fri pay rent')).toBe('! pay rent due:2026-10-30');
    expect(commit('today call mom')).toBe('today call mom');
    expect(commit('today')).toBe('today');
  });
});
