// Ported from bkemo under GPLv3; Blinko upstream credit retained.
import { describe, expect, test } from 'bun:test';
import { foldPlural, suggestAliases, termStats, termText, termTokens, type TermLine } from './termMap';

describe('termTokens: cleaning', () => {
  // [task line, expected terms in order]
  const cases: [string, string[]][] = [
    ['- [ ] calc hw3 due:fri 3pm', ['calc', 'hw']],
    ['Quizzes ch 5 review 10/3', ['quiz', 'review']],
    ['微积分作业 周五', ['微积', '积分', '分作', '作业']],
    ['下午3点半 物理复习 10月3日', ['物理', '理复', '复习']],
    // markdown, priority flags, hashtags
    ['**Calc** _HW_ ~~old~~ #calc #important #urgent', ['calc', 'hw', 'old']],
    ['- [x] submit lab report', ['submit', 'lab', 'report']],
    ['- [/] study for exam', ['study', 'exam']],
    ['1. read chapter', ['read', 'chapter']],
    // links, wiki links, urls, emails, code
    ['[Calc notes](https://x.y) [[Physics]] [[Long name|phys]]', ['calc', 'note', 'physics', 'phys']],
    ['email prof@school.edu about https://canvas.x/quiz', ['email']],
    ['run `npm i` then deploy', ['run', 'deploy']],
    ['```\nsk-demo-123\n```', []],
    // dates
    ['exam 2026-09-27', ['exam']],
    ['exam 9/27 and 9-27-26 and 9.27', ['exam']],
    ['exam Oct 3rd', ['exam']],
    ['exam 3 October', ['exam']],
    ['exam on friday next week', ['exam']],
    ['quiz tmrw morning', ['quiz']],
    // times
    ['meeting 10:30', ['meeting']],
    ['meeting 10:30am', ['meeting']],
    ['meeting 3 p.m.', ['meeting']],
    ['office hours at noon', ['office', 'hour']],
    // durations
    ['review 2h', ['review']],
    ['review 1.5 hrs', ['review']],
    ['read 30min', ['read']],
    ['flashcards +3d', ['flashcard']],
    // numbers
    ['buy 12 eggs', ['buy', 'egg']],
    ['pay $20 rent', ['pay', 'rent']],
    ['score 40%', ['score']],
    ['fix #3', ['fix']],
    ['ship v2.1', ['ship']],
    ['1st draft', ['draft']],
    ['pset 3b', ['pset']],
    // letters + digits
    ['math221 hw4 quiz2', ['math', 'hw', 'quiz']],
    ['x1 cs101', ['cs']],
    // emoji and symbols
    ['🔥 calc 💯 hw!!', ['calc', 'hw']],
    // possessives and apostrophes
    ["prof's notes don't matter", ['prof', 'note', 'dont', 'matter']],
  ];
  test.each(cases)('%j', (line, expected) => {
    expect(termTokens(line)).toEqual(expected);
  });

  test('termText leaves a gap where text was removed', () => {
    expect(termText('calc 3pm hw')).toBe('calc ; hw');
    expect(termText('**calc** hw')).toBe('calc hw');
  });
});

describe('foldPlural', () => {
  const cases: [string, string][] = [
    ['quizzes', 'quiz'], ['exams', 'exam'], ['studies', 'study'], ['classes', 'class'], ['matches', 'match'],
    ['boxes', 'box'], ['dishes', 'dish'], ['notes', 'note'], ['labs', 'lab'],
    ['physics', 'physics'], ['economics', 'economics'], ['news', 'news'], ['series', 'series'],
    ['class', 'class'], ['bonus', 'bonus'], ['analysis', 'analysis'], ['hws', 'hws'], ['bus', 'bus'],
    ['reading', 'reading'], ['meeting', 'meeting'], ['reviewed', 'reviewed'],
  ];
  test.each(cases)('%s → %s', (word, expected) => {
    expect(foldPlural(word)).toBe(expected);
  });
});

describe('termTokens: settings', () => {
  test('aliases merge words, including two-word keys', () => {
    const settings = { aliases: { homework: 'hw', Calculus: 'calc', 'problem sets': 'pset' } };
    expect(termTokens('Calculus homework', settings)).toEqual(['calc', 'hw']);
    expect(termTokens('finish problem set', settings)).toEqual(['pset']);
  });

  test('stop words hide terms after aliases', () => {
    expect(termTokens('calc hw review', { stopWords: ['Reviews'] })).toEqual(['calc', 'hw']);
    expect(termTokens('homework', { aliases: { homework: 'hw' }, stopWords: ['hw'] })).toEqual([]);
  });
});

const line = (text: string, createdAt: string, extra: Partial<TermLine> = {}): TermLine => ({ text, status: 'open', createdAt, ...extra });

describe('termStats', () => {
  const today = '2026-10-25'; // Sunday; this week began Monday 2026-10-19

  test('counts each term once per line, with status, overdue and done rate', () => {
    const { terms, lineCount } = termStats([
      line('calc hw calc', '2026-10-20', { status: 'done', doneAt: '2026-10-22' }),
      line('calc quiz', '2026-10-21', { due: '2026-10-23' }),
      line('calc review', '2026-10-24', { status: 'doing', due: '2026-10-30' }),
    ], { today });
    expect(lineCount).toBe(3);
    const calc = terms.find((t) => t.term === 'calc')!;
    expect(calc).toMatchObject({ lines: 3, done: 1, open: 1, doing: 1, overdue: 1, firstSeen: '2026-10-20', lastSeen: '2026-10-24', medianDaysToDone: 2 });
    expect(calc.doneRate).toBeCloseTo(1 / 3);
    expect(terms[0]!.term).toBe('calc');
    expect(terms.map((t) => t.term).slice(1)).toEqual(['hw', 'quiz', 'review']);
  });

  test('forms list surface spellings, most common first', () => {
    const { terms } = termStats([line('quizzes', '2026-10-20'), line('quiz2', '2026-10-21'), line('quiz2 quiz3', '2026-10-22')], { today });
    expect(terms[0]).toMatchObject({ term: 'quiz', lines: 3, forms: ['quiz2', 'quiz3', 'quizzes'] });
  });

  test('weekly buckets are Monday-first and end with this week', () => {
    const { terms } = termStats([
      line('exam', '2026-10-19'), // Monday, this week
      line('exam', '2026-10-25'), // Sunday, this week
      line('exam', '2026-10-18'), // last Sunday
      line('exam', '2026-08-03'), // 12 weeks back: first bucket
      line('exam', '2026-07-27'), // 13 weeks back: outside
    ], { today, weeks: 12 });
    const weekly = terms[0]!.weekly;
    expect(weekly).toHaveLength(12);
    expect(weekly[11]).toBe(2);
    expect(weekly[10]).toBe(1);
    expect(weekly[0]).toBe(1);
    expect(weekly.reduce((a, b) => a + b, 0)).toBe(4);
  });

  test('trend compares this period with the one before', () => {
    const lines = [
      ...['2026-10-24', '2026-10-20', '2026-10-10'].map((d) => line('exam', d)),
      line('exam', '2026-09-20'),
      ...['2026-09-25', '2026-09-24', '2026-09-23'].map((d) => line('lab', d)),
    ];
    const { terms } = termStats(lines, { today, trendDays: 28 });
    expect(terms.find((t) => t.term === 'exam')).toMatchObject({ recent: 3, previous: 1 });
    expect(terms.find((t) => t.term === 'exam')!.trend).toBeCloseTo((3 + 1) / (1 + 1));
    expect(terms.find((t) => t.term === 'lab')!.trend).toBeCloseTo((0 + 1) / (3 + 1));
  });

  test('minLines drops rare terms', () => {
    const { terms } = termStats([line('calc hw', '2026-10-20'), line('calc', '2026-10-21')], { today, minLines: 2 });
    expect(terms.map((t) => t.term)).toEqual(['calc']);
  });

  test('tags count as terms only when asked, and merge with the same word', () => {
    const lines = [line('calc hw', '2026-10-20', { tags: ['school/calc'] }), line('read', '2026-10-21', { tags: ['Reading'] })];
    expect(termStats(lines, { today }).terms.some((t) => t.tag)).toBe(false);
    const { terms } = termStats(lines, { today, settings: { includeTags: true } });
    expect(terms.find((t) => t.term === 'calc')).toMatchObject({ lines: 1, tag: true });
    expect(terms.find((t) => t.term === 'reading')).toMatchObject({ lines: 1, tag: true, forms: [] });
  });

  test('phrases: adjacent pairs that recur well above chance', () => {
    const lines = [
      ...Array.from({ length: 4 }, (_, i) => line(`calc hw ${i + 1}`, '2026-10-20')),
      line('calc quiz', '2026-10-21'),
      line('hw review', '2026-10-21'),
      // never adjacent: a removed date or a stop word sits between them
      ...Array.from({ length: 4 }, () => line('read 9/27 email', '2026-10-22')),
      ...Array.from({ length: 4 }, () => line('lab and report', '2026-10-22')),
      ...Array.from({ length: 8 }, (_, i) => line(`filler${'abcdefgh'[i]}`, '2026-10-23')),
    ];
    const { phrases } = termStats(lines, { today });
    expect(phrases.map((p) => p.term)).toEqual(['calc hw']);
    expect(phrases[0]).toMatchObject({ lines: 4, forms: ['calc hw'] });
  });

  test('phrases need enough lines', () => {
    const lines = [line('calc hw', '2026-10-20'), line('calc hw', '2026-10-21'), ...['alpha', 'beta', 'gamma', 'delta'].map((w) => line(w, '2026-10-21'))];
    expect(termStats(lines, { today }).phrases).toEqual([]);
    expect(termStats(lines, { today, phraseMinLines: 2 }).phrases.map((p) => p.term)).toEqual(['calc hw']);
  });

  test('CJK bigrams never form phrases', () => {
    const lines = Array.from({ length: 5 }, () => line('物理作业', '2026-10-20'));
    expect(termStats(lines, { today }).phrases).toEqual([]);
  });
});

describe('suggestAliases', () => {
  const stats = (words: string[]) => termStats(words.map((w) => line(w, '2026-10-20')), { today: '2026-10-25' }).terms;

  test('offers known abbreviations and prefix pairs', () => {
    const terms = stats(['homework', 'hw', 'hw', 'calculus', 'calculus', 'calculus', 'calc', 'calc', 'calc', 'statistics', 'stats']);
    expect(suggestAliases(terms)).toEqual([
      { from: 'homework', to: 'hw' },
      { from: 'calculus', to: 'calc' },
      { from: 'statistics', to: 'stat' },
    ]);
  });

  test('skips pairs already aliased or marked distinct, and rare prefix pairs', () => {
    const terms = stats(['homework', 'hw', 'calculus', 'calculus', 'calculus', 'calc', 'calc', 'calc', 'art', 'article']);
    expect(suggestAliases(terms, { aliases: { homework: 'hw' }, distinct: ['calculus|calc'] })).toEqual([]);
  });
});
