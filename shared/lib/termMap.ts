// Ported from bkemo under GPLv3; Blinko upstream credit retained.
/**
 * Word map: which words keep coming up in tasks (calc, hw, quiz, exam…) and
 * how often. Pure and deterministic, shared by the server and tests.
 *
 * One document is one task line. Its text is cleaned (markdown, task grammar,
 * dates, times, durations and numbers removed), split into words (Latin words
 * of 2+ letters, CJK character bigrams), plurals folded, owner aliases
 * applied, and each term counted once per line. Adjacent word pairs that
 * appear together far more than chance become phrases ("calc hw").
 * See docs/plans/TERM-MAP.md.
 */

export type TermStatus = 'backlog' | 'open' | 'doing' | 'done';

/** One task line, already parsed out of its memo. Dates are `YYYY-MM-DD`. */
export type TermLine = {
  text: string;
  status: TermStatus;
  createdAt: string;
  doneAt?: string | null;
  due?: string | null;
  tags?: string[];
};

/** Owner preferences (config key `termMapSettings`). */
export type TermSettings = {
  /** Extra words to hide. */
  stopWords?: string[];
  /** `homework → hw`, `problem set → pset`. Keys may be two words. */
  aliases?: Record<string, string>;
  /** Pairs the owner said are not the same (`calc|calculus`), never suggested again. */
  distinct?: string[];
  /** Count note tags as terms too. */
  includeTags?: boolean;
};

export type TermStat = {
  /** Canonical form after plural folding and aliases. */
  term: string;
  /** Surface forms seen, most common first (`quizzes`, `quiz2`). */
  forms: string[];
  /** Distinct task lines containing it. */
  lines: number;
  done: number;
  open: number;
  doing: number;
  /** Not done and due before today. */
  overdue: number;
  /** done / lines. */
  doneRate: number;
  firstSeen: string;
  lastSeen: string;
  /** Lines per Monday-first week, oldest first; the last entry is this week. */
  weekly: number[];
  /** Lines in the last trend period (default 28 days) and the one before it. */
  recent: number;
  previous: number;
  /** (recent + 1) / (previous + 1); 1 is flat. */
  trend: number;
  /** Median days from created to done, when done dates are known. */
  medianDaysToDone?: number;
  /** Also (or only) a note tag. */
  tag?: boolean;
};

export type TermMapStats = { terms: TermStat[]; phrases: TermStat[]; lineCount: number };

export type AliasSuggestion = { from: string; to: string };

// ───────────────────────── word lists ─────────────────────────

/** Grammar and task filler; verbs that name an activity (review, study, submit) stay. */
const STOP = new Set(('a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its '
  + 'just me more my no not of on or our out so some than that the their them then there these they this to too up us was we were what '
  + 'when where which who will with would you your about also only very really get got one all any like make made need want new '
  + 'todo done finish start try go should must maybe still again before after until via per vs etc ok '
  + 'http https www com '
  // Labels that only number something: ch 5, pg 12, pt 2.
  + 'ch chap pg pp pt vol ep no nr num').split(' '));

/** Calendar words carry no subject. */
const CALENDAR = new Set(('mon monday tue tues tuesday wed weds wednesday thu thur thurs thursday fri friday sat saturday sun sunday '
  + 'jan january feb february mar march apr april may jun june jul july aug august sep sept september oct october nov november dec december '
  + 'today tonight tomorrow tmr tmrw tom yesterday day days week weeks weekly weekend month months monthly year years '
  + 'morning afternoon evening night noon midnight eod eow asap next last this am pm').split(' '));

/** Words ending in s that aren't plurals (beyond the -ss/-us/-is/-ics rules). */
const NOT_PLURAL = new Set(['news', 'series', 'species', 'always', 'perhaps', 'towards', 'afterwards', 'lens', 'yes', 'gas', 'bias', 'canvas', 'atlas', 'alias', 'its', 'phys', 'ios', 'aws']);

/** Common abbreviations, offered as alias suggestions when both forms occur. */
const KNOWN_ABBREVIATIONS: [string, string][] = [
  ['homework', 'hw'], ['calculus', 'calc'], ['problem', 'prob'], ['problem set', 'pset'], ['lecture', 'lec'],
  ['appointment', 'appt'], ['assignment', 'asgmt'], ['laboratory', 'lab'], ['statistics', 'stats'],
  ['chemistry', 'chem'], ['biology', 'bio'], ['physics', 'phys'], ['mathematics', 'math'], ['economics', 'econ'],
];

const CJK = /[㐀-鿿豈-﫿]/;
const CJK_STOP = new Set(['的', '了', '是', '在', '我', '有', '和', '就', '不', '人', '都', '一', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没', '看', '好', '这', '那']);

// ───────────────────────── cleaning ─────────────────────────

/** Separator left where text was removed, so words on either side don't pair up as a phrase. */
const GAP = ' ; ';

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const UNIT = '(?:d|w|h|m|s|hr|hrs|hour|hours|min|mins|minute|minutes|sec|secs|second|seconds|wk|wks|day|days|week|weeks|mo|mos|month|months|yr|yrs|year|years)';

/** [pattern, replacement] in order; removed content becomes a GAP, markup becomes nothing. */
type Replacement = string | ((match: string, ...groups: string[]) => string);

const CLEAN: [RegExp, Replacement][] = [
  [/\\([\\`*_{}[\]()#+\-.!>~=])/g, '$1'],
  [/```[\s\S]*?```/g, GAP],
  [/`[^`\n]*`/g, GAP],
  [/!\[[^\]]*\]\([^)]*\)/g, GAP],
  [/\[([^\]]*)\]\([^)]*\)/g, '$1'],
  [/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_m, a, b) => b || a!],
  [/https?:\/\/\S+|www\.\S+/gi, GAP],
  [/\S+@\S+\.\S+/g, GAP],
  [/^\s*[-*+]\s+\[[ xX/?]?\]\s*/gm, ''],
  [/^\s*(?:[-*+]|\d+[.)])\s+/gm, ''],
  [/(^|\s)due:\S+/gi, `$1${GAP}`],
  [/(^|\s)#[\p{L}\p{N}_/-]+/gu, `$1${GAP}`],
  // Chinese dates and times: 10月3日, 周五, 星期五, 今天, 下午3点半.
  [/\d+\s*月(?:\s*\d+\s*[日号])?|\d+\s*[日号]/g, GAP],
  [/(?:周|星期|礼拜)[一二三四五六日天]/g, GAP],
  [/今天|明天|后天|昨天|前天|今晚|明早|上午|下午|晚上|早上|中午|凌晨|本周|下周|上周|这周/g, GAP],
  [/\d+\s*点(?:半|\s*\d+\s*分?)?/g, GAP],
  // Durations and relative offsets: 3d, 2w, 30min, 1.5 hrs, +3d. Before
  // dates, so `1.5 hrs` isn't read as the date 1.5.
  [new RegExp(`(?:^|(?<=\\s))\\+?\\d+(?:\\.\\d+)?\\s*${UNIT}\\b`, 'gi'), GAP],
  // Dates: 2026-09-27, 9/27, 9-27-26, 9.27, Oct 3rd, 3 Oct.
  [/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, GAP],
  [/\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/g, GAP],
  [new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi'), GAP],
  [new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\b`, 'gi'), GAP],
  // Times: 3pm, 3 pm, 10:30, 10:30am, 3 p.m.
  [/\b\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?)(?=\W|$)/gi, GAP],
  [/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, GAP],
  // Numbers: 12, 3.5, 40%, $20, #3, v2.1, 1st.
  [/[$€£¥]\s*\d[\d,.]*|(?:^|(?<=\s))#\d+\b|\bv\d+(?:\.\d+)*\b|\b\d+(?:st|nd|rd|th)\b|\b\d[\d,.]*%?/gi, GAP],
];

/** Plain text of one task line, with everything that isn't a subject word removed. */
export function termText(text: string): string {
  let out = (text ?? '').normalize('NFKC');
  for (const [pattern, replacement] of CLEAN) {
    out = typeof replacement === 'string' ? out.replace(pattern, replacement) : out.replace(pattern, replacement);
  }
  return out.replace(/[*_~=]+/g, '').replace(/[ \t]+/g, ' ').trim();
}

// ───────────────────────── tokens ─────────────────────────

/** quizzes → quiz, studies → study, classes → class, exams → exam. No -ing/-ed stemming. */
export function foldPlural(word: string): string {
  if (word.length < 4 || NOT_PLURAL.has(word) || !word.endsWith('s')) return word;
  if (/ics$/.test(word) || /(?:ss|us|is)$/.test(word)) return word;
  if (word.endsWith('ies') && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/izzes$/.test(word)) return word.slice(0, -3);
  if (/(?:ss|ch|sh|x|z)es$/.test(word)) return word.slice(0, -2);
  return word.slice(0, -1);
}

type Token = { term: string; form: string; cjk: boolean };

type Normalized = { stop: Set<string>; aliases: Map<string, string> };

const normalizeWord = (word: string) => foldPlural(word.toLowerCase().normalize('NFKC'));

function normalizeSettings(settings: TermSettings = {}): Normalized {
  const aliases = new Map<string, string>();
  for (const [from, to] of Object.entries(settings.aliases ?? {})) {
    const key = from.trim().split(/\s+/).map(normalizeWord).join(' ');
    const value = to.trim().toLowerCase();
    if (key && value && key !== value) aliases.set(key, value);
  }
  return { stop: new Set((settings.stopWords ?? []).map(normalizeWord)), aliases };
}

/**
 * Terms of a cleaned line in order, with `null` wherever a phrase can't span
 * (removed text, punctuation, stop words).
 */
function tokenSequence(cleaned: string, settings: Normalized): (Token | null)[] {
  const seq: (Token | null)[] = [];
  let last = 0;
  for (const match of cleaned.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu)) {
    const between = cleaned.slice(last, match.index);
    if (seq.length && /\S/.test(between)) seq.push(null);
    last = match.index! + match[0].length;
    // Split mixed tokens (hw作业) into CJK and other runs.
    for (const run of match[0].match(/[㐀-鿿豈-﫿]+|[^㐀-鿿豈-﫿]+/g) ?? []) {
      if (CJK.test(run)) {
        if (seq.length && seq[seq.length - 1]?.cjk === false) seq.push(null);
        for (let i = 0; i + 1 < run.length; i++) {
          const a = run[i]!, b = run[i + 1]!;
          if (/\d/.test(a + b) || (CJK_STOP.has(a) && CJK_STOP.has(b))) continue;
          seq.push({ term: a + b, form: a + b, cjk: true });
        }
        if (run.length === 1) seq.push(null);
        continue;
      }
      seq.push(latinToken(run));
    }
  }
  return applyAliases(seq, settings);
}

function latinToken(raw: string): Token | null {
  const form = raw.toLowerCase().replace(/['’]s$/, '').replace(/['’]/g, '');
  // Anything starting with a digit is a number, time or code: 3b, 1st, 10am.
  if (/^\p{N}/u.test(form)) return null;
  // Letters then digits keep the letters: hw3 → hw, math221 → math.
  const letters = form.replace(/\p{N}.*$/u, '');
  if (letters.length < 2 || /\p{N}/u.test(letters)) return null;
  if (STOP.has(letters) || CALENDAR.has(letters)) return null;
  return { term: foldPlural(letters), form, cjk: false };
}

function applyAliases(seq: (Token | null)[], settings: Normalized): (Token | null)[] {
  const out: (Token | null)[] = [];
  for (let i = 0; i < seq.length; i++) {
    const token = seq[i];
    const next = seq[i + 1];
    if (token && next && !token.cjk && !next.cjk) {
      const two = settings.aliases.get(`${token.term} ${next.term}`);
      if (two) { out.push({ term: two, form: `${token.form} ${next.form}`, cjk: false }); i++; continue; }
    }
    if (!token) { out.push(null); continue; }
    const term = settings.aliases.get(token.term) ?? token.term;
    out.push(settings.stop.has(term) ? null : { ...token, term });
  }
  return out;
}

/** Terms of a task line in order (repeats kept), after cleaning, folding and aliases. */
export function termTokens(text: string, settings: TermSettings = {}): string[] {
  return tokenSequence(termText(text), normalizeSettings(settings)).filter((t): t is Token => !!t).map((t) => t.term);
}

// ───────────────────────── stats ─────────────────────────

const DAY_MS = 86_400_000;

function dayNumber(key: string): number {
  const [y, m, d] = key.slice(0, 10).split('-').map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / DAY_MS);
}

/** Day number of the Monday starting this day's week (1970-01-01 was a Thursday). */
const mondayOf = (day: number) => day - ((day + 3) % 7);

function median(values: number[]): number | undefined {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

type Acc = {
  term: string; forms: Map<string, number>; lines: number; done: number; open: number; doing: number; overdue: number;
  first: string; last: string; weekly: number[]; current: number; previous: number; toDone: number[]; tag: boolean;
};

export type TermStatsOptions = {
  settings?: TermSettings;
  /** `YYYY-MM-DD`; defaults to today. */
  today?: string;
  /** Weeks in the sparkline (default 12). */
  weeks?: number;
  /** Days in a trend period (default 28). */
  trendDays?: number;
  /** Drop terms on fewer lines than this (default 1). */
  minLines?: number;
  /** Phrase rules: at least this many lines (default 3) and this PMI (default 1, i.e. twice chance). */
  phraseMinLines?: number;
  phraseMinPmi?: number;
};

/** Counts every term and phrase across task lines. Sorted by lines, then alphabetically. */
export function termStats(input: TermLine[], options: TermStatsOptions = {}): TermMapStats {
  const settings = normalizeSettings(options.settings);
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const todayNum = dayNumber(today);
  const weeks = options.weeks ?? 12;
  const trendDays = options.trendDays ?? 28;
  const firstWeek = mondayOf(todayNum) - (weeks - 1) * 7;

  const terms = new Map<string, Acc>();
  const pairs = new Map<string, Acc>();
  const pairLines: { a: string; b: string; key: string }[][] = [];

  const accFor = (map: Map<string, Acc>, term: string): Acc => {
    let acc = map.get(term);
    if (!acc) {
      acc = { term, forms: new Map(), lines: 0, done: 0, open: 0, doing: 0, overdue: 0, first: '', last: '', weekly: new Array(weeks).fill(0), current: 0, previous: 0, toDone: [], tag: false };
      map.set(term, acc);
    }
    return acc;
  };

  const count = (acc: Acc, line: TermLine) => {
    acc.lines++;
    acc[line.status === 'backlog' ? 'open' : line.status]++;
    if (line.status !== 'done' && line.due && line.due < today) acc.overdue++;
    const created = line.createdAt.slice(0, 10);
    if (!acc.first || created < acc.first) acc.first = created;
    if (!acc.last || created > acc.last) acc.last = created;
    const day = dayNumber(created);
    const week = Math.floor((mondayOf(day) - firstWeek) / 7);
    if (week >= 0 && week < weeks) acc.weekly[week]!++;
    const age = todayNum - day;
    if (age >= 0 && age < trendDays) acc.current++;
    else if (age >= trendDays && age < trendDays * 2) acc.previous++;
    if (line.status === 'done' && line.doneAt) acc.toDone.push(Math.max(0, dayNumber(line.doneAt) - day));
  };

  for (const line of input) {
    const seq = tokenSequence(termText(line.text), settings);
    const seen = new Map<string, string[]>();
    for (const token of seq) if (token) seen.set(token.term, [...(seen.get(token.term) ?? []), token.form]);
    const tagTerms = new Set<string>();
    if (options.settings?.includeTags) {
      for (const tag of line.tags ?? []) {
        const name = tag.split('/').pop()!.toLowerCase();
        const term = settings.aliases.get(normalizeWord(name)) ?? normalizeWord(name);
        if (term.length >= 2 && !settings.stop.has(term)) { tagTerms.add(term); if (!seen.has(term)) seen.set(term, []); }
      }
    }
    for (const [term, forms] of seen) {
      const acc = accFor(terms, term);
      for (const form of forms) acc.forms.set(form, (acc.forms.get(form) ?? 0) + 1);
      if (tagTerms.has(term)) acc.tag = true;
      count(acc, line);
    }
    // Adjacent Latin pairs, once per line.
    const linePairs = new Map<string, { a: string; b: string; key: string; forms: string[] }>();
    for (let i = 0; i + 1 < seq.length; i++) {
      const a = seq[i], b = seq[i + 1];
      if (!a || !b || a.cjk || b.cjk || a.term === b.term) continue;
      const key = `${a.term} ${b.term}`;
      const pair = linePairs.get(key) ?? { a: a.term, b: b.term, key, forms: [] };
      pair.forms.push(`${a.form} ${b.form}`);
      linePairs.set(key, pair);
    }
    for (const pair of linePairs.values()) {
      const acc = accFor(pairs, pair.key);
      for (const form of pair.forms) acc.forms.set(form, (acc.forms.get(form) ?? 0) + 1);
      count(acc, line);
    }
    pairLines.push([...linePairs.values()]);
  }

  const n = input.length;
  const minLines = options.minLines ?? 1;
  const phraseMin = options.phraseMinLines ?? 3;
  const phrasePmi = options.phraseMinPmi ?? 1;
  const phrases = [...pairs.values()].filter((acc) => {
    if (acc.lines < phraseMin) return false;
    const [a, b] = acc.term.split(' ');
    const pa = terms.get(a!)!.lines / n, pb = terms.get(b!)!.lines / n;
    return Math.log2(acc.lines / n / (pa * pb)) >= phrasePmi;
  });

  return {
    terms: finish([...terms.values()].filter((acc) => acc.lines >= minLines)),
    phrases: finish(phrases),
    lineCount: n,
  };
}

function finish(accs: Acc[]): TermStat[] {
  return accs
    .map((acc) => {
      const stat: TermStat = {
        term: acc.term,
        forms: [...acc.forms.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([form]) => form),
        lines: acc.lines,
        done: acc.done,
        open: acc.open,
        doing: acc.doing,
        overdue: acc.overdue,
        doneRate: acc.lines ? acc.done / acc.lines : 0,
        firstSeen: acc.first,
        lastSeen: acc.last,
        weekly: acc.weekly,
        recent: acc.current,
        previous: acc.previous,
        trend: (acc.current + 1) / (acc.previous + 1),
      };
      const toDone = median(acc.toDone);
      if (toDone !== undefined) stat.medianDaysToDone = toDone;
      if (acc.tag) stat.tag = true;
      return stat;
    })
    .sort((a, b) => b.lines - a.lines || (a.term < b.term ? -1 : 1));
}

// ───────────────────────── alias suggestions ─────────────────────────

/**
 * Merges worth offering: known abbreviations where both forms occur, and a
 * short word that begins a longer one (calc / calculus), each on 3+ lines.
 * Never suggests a pair already aliased or marked distinct.
 */
export function suggestAliases(terms: TermStat[], settings: TermSettings = {}, minLines = 3): AliasSuggestion[] {
  const lines = new Map(terms.map((t) => [t.term, t.lines]));
  const aliased = new Set(Object.keys(settings.aliases ?? {}).map((k) => k.toLowerCase()));
  const distinct = new Set((settings.distinct ?? []).map((pair) => pair.toLowerCase().split('|').sort().join('|')));
  const out: AliasSuggestion[] = [];
  const offer = (from: string, to: string) => {
    if (aliased.has(from) || distinct.has([from, to].sort().join('|'))) return;
    if (!out.some((s) => s.from === from)) out.push({ from, to });
  };
  for (const [long, short] of KNOWN_ABBREVIATIONS) {
    if (long.includes(' ')) continue; // two-word forms need a phrase alias, set by hand
    const longTerm = normalizeWord(long), shortTerm = normalizeWord(short);
    if ((lines.get(longTerm) ?? 0) > 0 && (lines.get(shortTerm) ?? 0) > 0) offer(longTerm, shortTerm);
  }
  const frequent = terms.filter((t) => t.lines >= minLines && !t.term.includes(' ') && !CJK.test(t.term));
  for (const short of frequent) {
    if (short.term.length < 3) continue;
    for (const long of frequent) {
      if (long.term.length >= short.term.length + 3 && long.term.startsWith(short.term)) offer(long.term, short.term);
    }
  }
  return out;
}
