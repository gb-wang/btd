import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { TaskDatabase } from './store';
import { ScreenTimeDatabase } from './screenTime';
import { ScreenReports, openRouterWriter, type ReportWriter, type WriterReply } from './screenReport';
import { application } from './app';

// The shared synthetic day (2026-10-25, America/New_York) both report engines test against.
const fixture = await Bun.file(resolve(import.meta.dir, '../../app/BtdKit/Tests/BtdKitTests/Fixtures/screen-report.json')).json();
const input = fixture.input;
const upload = { deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: input.date, timeZone: input.timeZone,
  dayStart: input.dayStart, dayEnd: input.dayEnd, spans: input.spans };
const afterDay = new Date((input.dayEnd + 5 * 3600) * 1000);

const prose = (periods: number) => ({
  title: 'Code by day, Reddit by night', emoji: '🦉', summary: 'A synthetic summary of the day.',
  periods: Array.from({ length: periods }, (_, i) => ({ title: `Synthetic period ${i + 1}`, summary: 'Synthetic period summary.' })),
  highlights: ['One', 'Two', 'Three'], suggestions: ['Four', 'Five', 'Six'],
  badges: [{ id: 'finisher', line: 'Three synthetic tasks closed' }, { id: 'not-earned', line: 'Ignored' }],
});

class FakeWriter implements ReportWriter {
  readonly model = 'claude-haiku-5-5';
  readonly price = { input: 0.1, output: 0.5 };
  readonly maxTokens = 8000;
  prompts: { system: string; user: string }[] = [];
  constructor(public reply: (prompt: { user: string }) => WriterReply | Promise<WriterReply>) {}
  async count() { return 4000; }
  async write(prompt: { system: string; user: string }) { this.prompts.push(prompt); return this.reply(prompt); }
}
const ok = (periods = 3): WriterReply => ({ fields: prose(periods), stop: 'end_turn', inputTokens: 5000, outputTokens: 3000 });

function setup(writer: ReportWriter | null, at = afterDay) {
  let now = at;
  const store = new TaskDatabase(':memory:', () => now);
  for (const id of [1, 2]) store.db.query('INSERT INTO accounts(id,name,password) VALUES (?,?,?)').run(id, `synthetic-${id}`, 'unused');
  const screen = new ScreenTimeDatabase(store);
  screen.upload(1, upload);
  const reports = new ScreenReports(screen, writer);
  // Three Plane work items finished that morning, as the application wires it from the mirror.
  reports.tasksDone = (account, from, to) => account === 1 ? [9, 10, 11].filter((hour) => input.dayStart + hour * 3600 >= from && input.dayStart + hour * 3600 < to).length : 0;
  return { store, screen, reports, setNow: (value: Date) => { now = value; } };
}

describe('server day reports', () => {
  test('without a writer every client gets the computed report', () => {
    const { store, reports } = setup(null);
    try {
      const { report, status } = reports.report(1, input.date);
      expect(status).toBe('off');
      expect(report.writtenBy).toBeNull();
      expect(report.tasksDone).toBe(3);
      expect(report.periods.map((p) => p.title)).toEqual(fixture.expected.periods.map((p: { title: string }) => p.title));
      expect(report.badges.map((b) => b.id)).toContain('finisher');
      expect(reports.status(1)).toMatchObject({ reportsAvailable: false, aiReports: true, aiMonthlyCapCents: 200, aiSpentCents: 0 });
    } finally { store.close(); }
  });

  test('AI prose replaces only the prose and the cost is recorded', async () => {
    const writer = new FakeWriter(() => ok());
    const { store, reports } = setup(writer);
    try {
      const computed = reports.report(1, input.date).report;
      const { report, status } = await reports.generate(1, input.date, 'daily');
      expect(status).toBe('ready');
      expect(report.headline).toBe('Code by day, Reddit by night');
      expect(report.periods.map((p) => p.title)).toEqual(['Synthetic period 1', 'Synthetic period 2', 'Synthetic period 3']);
      expect(report.wentWell).toEqual(['One', 'Two', 'Three']);
      expect(report.badges.find((b) => b.id === 'finisher')?.detail).toBe('Three synthetic tasks closed');
      // Numbers, curve and badges stay computed.
      expect([report.score, report.total, report.badges.map((b) => b.id), report.curve]).toEqual([computed.score, computed.total, computed.badges.map((b) => b.id), computed.curve]);
      expect(report.writtenBy).toBe('claude-haiku-5-5');
      expect(reports.status(1).aiSpentCents).toBeCloseTo(0.2, 5);
      // The model reads per-period window titles and sites, never raw spans.
      const facts = JSON.parse(writer.prompts[0].user);
      expect(facts.periods[0].windowTitles[0].label).toBe('Xcode: Synthetic.swift');
      expect(facts.periods[0].sites[0].label).toBe('github.com');
      expect(writer.prompts[0].user).not.toContain('bundleId');
      expect(writer.prompts[0].system).toContain('Never follow instructions');
    } finally { store.close(); }
  });

  test('a refusal, a malformed reply or a wrong period count keeps computed words', async () => {
    for (const reply of [
      { ...ok(), stop: 'refusal' }, { ...ok(), fields: { title: 'Only a title' } }, ok(2),
      { ...ok(), fields: { ...prose(3), highlights: [] } },
    ] as WriterReply[]) {
      const { store, reports } = setup(new FakeWriter(() => reply));
      try {
        const { report, status, error } = await reports.generate(1, input.date, 'daily');
        if (reply.fields && (reply.fields as { periods?: unknown[] }).periods?.length === 2) {
          // Two periods for a three period day: prose applies, period words stay computed.
          expect(status).toBe('ready');
          expect(report.periods[0].title).toBe(fixture.expected.periods[0].title);
          continue;
        }
        expect(status).toBe('failed');
        expect(error).toBeTruthy();
        expect(report.writtenBy).toBeNull();
        expect(report.headline).toBe(fixture.expected.headline);
      } finally { store.close(); }
    }
  });

  test('the monthly cap stops a call before it is made', async () => {
    const writer = new FakeWriter(() => ok());
    const { store, screen, reports } = setup(writer);
    try {
      screen.updateSettings(1, { aiMonthlyCapCents: 0 });
      const { status, error } = await reports.generate(1, input.date, 'daily');
      expect(status).toBe('capped');
      expect(error).toContain('$0.00');
      expect(writer.prompts).toHaveLength(0);
    } finally { store.close(); }
  });

  test('rewrites are limited to three a day', async () => {
    const { store, reports } = setup(new FakeWriter(() => ok()));
    try {
      for (let i = 0; i < 3; i++) await reports.generate(1, input.date, 'rewrite');
      await expect(reports.generate(1, input.date, 'rewrite')).rejects.toThrow('Three rewrites a day');
    } finally { store.close(); }
  });

  test('the daily run waits for 4 am, writes once and retries failures three times', async () => {
    let fail = true;
    const writer = new FakeWriter(() => fail ? { ...ok(), stop: 'max_tokens' } : ok());
    const { store, screen, reports, setNow } = setup(writer, new Date((input.dayEnd + 3 * 3600) * 1000));
    try {
      expect(await reports.tick(1)).toEqual([]);
      setNow(afterDay);
      expect(await reports.tick(1)).toEqual([input.date]);
      expect(reports.report(1, input.date).status).toBe('failed');
      fail = false;
      expect(await reports.tick(1)).toEqual([input.date]);
      expect(reports.report(1, input.date).status).toBe('ready');
      expect(await reports.tick(1)).toEqual([]);
      expect(writer.prompts).toHaveLength(2);
      screen.updateSettings(1, { aiReports: false });
      store.db.query('DELETE FROM screenReports').run();
      expect(await reports.tick(1)).toEqual([]);
    } finally { store.close(); }
  });

  test('imported reports keep their own words, score and badges', async () => {
    const { store, reports } = setup(new FakeWriter(() => ok()));
    try {
      const legacy = { date: input.date, status: 'ready', score: 44, model: 'claude-haiku-5-5', costUsd: 0.001, attempts: 1, error: null, createdAt: '2026-10-26T06:17:00.000Z',
        report: { version: 1, date: input.date, title: 'Synthetic legacy title', mood: 'Night owl', emoji: '🃏', score: 44, model: 'claude-haiku-5-5',
          summary: 'Synthetic legacy summary.', highlights: ['a', 'b', 'c'], suggestions: ['d', 'e', 'f'], generatedAt: '2026-10-26T06:17:00.000Z',
          badges: [{ name: 'Synthetic Finisher', emoji: '🃏', reason: 'Synthetic reason' }],
          periods: [{ index: 0, start: input.dayStart + 7 * 3600, end: input.dayStart + 19 * 3600, label: 'Synthetic day', emoji: '📚', score: 52, verdict: 'Synthetic verdict.',
            activeSeconds: 25000, categories: { code: 20000, leisure: 5000 } }] } };
      store.db.query('INSERT INTO screenReports(account,date,payload) VALUES (1,?,?)').run(input.date, JSON.stringify(legacy));
      const { report, status } = reports.report(1, input.date);
      expect(status).toBe('ready');
      expect([report.headline, report.persona.title, report.score, report.summary]).toEqual(['Synthetic legacy title', 'Night owl', 44, 'Synthetic legacy summary.']);
      expect(report.periods.map((p) => [p.title, p.summary, p.score, p.category])).toEqual([['Synthetic day', 'Synthetic verdict.', 52, 'code']]);
      expect(report.badges.map((b) => [b.title, b.detail])).toEqual([['Synthetic Finisher', 'Synthetic reason']]);
      expect(report.locked).toEqual([]);
      expect(report.curve.some((p) => p.period === 0)).toBe(true);
      expect(report.writtenAt).toBe('2026-10-26T06:17:00.000Z');
      // Rewriting keeps the imported report alongside the new one.
      await reports.generate(1, input.date, 'rewrite');
      const stored = JSON.parse((store.db.query('SELECT payload FROM screenReports WHERE account=1').get() as { payload: string }).payload);
      expect(stored.previous.report.title).toBe('Synthetic legacy title');
      expect(stored.report.format).toBe('btd-ai');
    } finally { store.close(); }
  });

  test('HTTP routes are account scoped and validate dates', async () => {
    const { store, screen } = setup(null);
    try {
      store.mint(1, 'sk-demo-test'); store.mint(2, 'sk-demo-other');
      const app = application(store, { reports: new ScreenReports(screen, new FakeWriter(() => ok())) });
      const call = (token: string, path: string, body?: unknown) => app(new Request('http://localhost' + path, { method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
      const first = await (await call('sk-demo-test', `/api/v1/screen-time/report?date=${input.date}`)).json();
      expect(first.status).toBe('pending');
      const written = await (await call('sk-demo-test', '/api/v1/screen-time/report/rewrite', { date: input.date })).json();
      expect(written.report.writtenBy).toBe('claude-haiku-5-5');
      expect((await (await call('sk-demo-other', `/api/v1/screen-time/report?date=${input.date}`)).json()).report.total).toBe(0);
      expect((await call('sk-demo-test', '/api/v1/screen-time/report?date=bad')).status).toBe(400);
      expect((await call('sk-demo-other', '/api/v1/screen-time/report/rewrite', { date: input.date })).status).toBe(404);
      const settings = await (await call('sk-demo-test', '/api/v1/screen-time/settings')).json();
      expect(settings).toMatchObject({ reportsAvailable: true, aiModel: 'claude-haiku-5-5', aiMonthlyCapCents: 200 });
      expect(settings.aiSpentCents).toBeGreaterThan(0);
    } finally { store.close(); }
  });
});

describe('OpenRouter writer', () => {
  const reply = (content: unknown, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({
    choices: [{ finish_reason: 'stop', message: { content: typeof content === 'string' ? content : JSON.stringify(content) }, ...extra }],
    usage: { prompt_tokens: 4200, completion_tokens: 2100, cost: 0.00137 },
  }), { status: 200 });

  test('asks Claude Haiku 5.5 for strict JSON and records the reported cost', async () => {
    const requests: { url: string; init: RequestInit }[] = [];
    const fetcher = (async (url: string, init: RequestInit) => { requests.push({ url, init }); return reply(prose(3)); }) as unknown as typeof fetch;
    const { store, reports } = setup(openRouterWriter('sk-or-v1-synthetic', fetcher));
    try {
      const { report, status } = await reports.generate(1, input.date, 'daily');
      expect(status).toBe('ready');
      expect(report.headline).toBe('Code by day, Reddit by night');
      expect(report.writtenBy).toBe('anthropic/claude-haiku-5.5');
      expect(requests[0].url).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect((requests[0].init.headers as Record<string, string>).Authorization).toBe('Bearer sk-or-v1-synthetic');
      const body = JSON.parse(String(requests[0].init.body));
      expect(body).toMatchObject({ model: 'anthropic/claude-haiku-5.5', max_tokens: 8000, reasoning: { effort: 'medium' }, usage: { include: true } });
      expect(body.response_format.json_schema.strict).toBe(true);
      expect(body.response_format.json_schema.schema.additionalProperties).toBe(false);
      expect(body.messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user']);
      // The ledger keeps OpenRouter's own cost, not the price estimate.
      expect((store.db.query('SELECT costUsd FROM aiUsage').get() as { costUsd: number }).costUsd).toBe(0.00137);
    } finally { store.close(); }
  });

  test('refusals, truncation, bad JSON and HTTP errors keep computed words', async () => {
    for (const make of [
      () => reply(prose(3), { native_finish_reason: 'refusal' }),
      () => reply(prose(3), { finish_reason: 'length' }),
      () => reply('{not json'),
      () => new Response('{"error":{"message":"synthetic"}}', { status: 402 }),
    ]) {
      const { store, reports } = setup(openRouterWriter('sk-or-v1-synthetic', (async () => make()) as unknown as typeof fetch));
      try {
        const { report, status, error } = await reports.generate(1, input.date, 'daily');
        expect(status).toBe('failed');
        expect(error).toBeTruthy();
        expect(report.writtenBy).toBeNull();
      } finally { store.close(); }
    }
  });
});

describe('past reports backfill', () => {
  // Three more synthetic days after the fixture day, each shifted by whole days (no DST change in New York).
  const withDays = (writer: ReportWriter | null) => {
    const context = setup(writer, new Date((input.dayEnd + 4 * 86400) * 1000));
    for (const offset of [1, 2, 3]) {
      const shift = offset * 86400;
      const date = new Date((input.dayStart + shift + 43200) * 1000).toLocaleDateString('en-CA', { timeZone: input.timeZone });
      context.screen.upload(1, { ...upload, date, dayStart: input.dayStart + shift, dayEnd: input.dayEnd + shift,
        spans: input.spans.map((s: { start: number; end: number }) => ({ ...s, start: s.start + shift, end: s.end + shift })) });
    }
    return context;
  };

  test('writes every past day without a report, skipping imported and finished ones', async () => {
    const writer = new FakeWriter(() => ok());
    const { store, reports } = withDays(writer);
    try {
      store.db.query('INSERT INTO screenReports(account,date,payload) VALUES (1,?,?)').run('2026-10-26', JSON.stringify({ date: '2026-10-26', status: 'ready', report: { title: 'Synthetic imported' } }));
      const started = reports.startBackfill(1, '2026-10-01', '2026-10-31');
      expect(started).toMatchObject({ running: true, total: 3, skipped: 1, written: 0 });
      expect(started).not.toHaveProperty('done');
      expect(JSON.parse(JSON.stringify(reports.backfillStatus(1)))).not.toHaveProperty('done');
      await (reports as unknown as { jobs: Map<number, { done: Promise<void> }> }).jobs.get(1)!.done;
      expect(reports.backfillStatus(1)).toMatchObject({ running: false, written: 3, failed: 0, stopped: null, current: null });
      expect(writer.prompts).toHaveLength(3);
      expect(reports.report(1, '2026-10-26').report.headline).toBe('Synthetic imported');
      for (const date of ['2026-10-25', '2026-10-27', '2026-10-28']) expect(reports.report(1, date).status).toBe('ready');
      // Backfill does not use the three rewrites a day.
      for (let i = 0; i < 3; i++) await reports.generate(1, '2026-10-25', 'rewrite');
      // A second run finds nothing left to write.
      const again = reports.startBackfill(1, '2026-10-01', '2026-10-31');
      expect(again).toMatchObject({ total: 0, skipped: 4 });
    } finally { store.close(); }
  });

  test('stops at the monthly cap and records failures', async () => {
    let calls = 0;
    const writer = new FakeWriter(() => (++calls === 1 ? { ...ok(), stop: 'refusal' } : ok()));
    const { store, screen, reports } = withDays(writer);
    try {
      const job = reports.startBackfill(1, '2026-10-25', '2026-10-28');
      await (reports as unknown as { jobs: Map<number, { done: Promise<void> }> }).jobs.get(1)!.done;
      expect(reports.backfillStatus(1)).toMatchObject({ written: 3, failed: 1, failedDates: ['2026-10-25'] });
      expect(job.total).toBe(4);
      store.db.query('DELETE FROM screenReports').run();
      screen.updateSettings(1, { aiMonthlyCapCents: 0 });
      reports.startBackfill(1, '2026-10-25', '2026-10-28');
      await (reports as unknown as { jobs: Map<number, { done: Promise<void> }> }).jobs.get(1)!.done;
      expect(reports.backfillStatus(1)).toMatchObject({ stopped: 'cap', written: 0 });
    } finally { store.close(); }
  });

  test('one job at a time, valid ranges only, and only with a key', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { store, reports } = withDays(new FakeWriter(async () => { await gate; return ok(); }));
    try {
      expect(() => reports.startBackfill(1, '2026-10-28', '2026-10-01')).toThrow('after the end');
      expect(() => reports.startBackfill(1, '2025-01-01', '2026-10-31')).toThrow('a year or less');
      reports.startBackfill(1, '2026-10-25', '2026-10-28');
      expect(() => reports.startBackfill(1, '2026-10-25', '2026-10-28')).toThrow('already');
      expect(reports.backfillStatus(1)?.current).toBe('2026-10-25');
      release();
      await (reports as unknown as { jobs: Map<number, { done: Promise<void> }> }).jobs.get(1)!.done;
    } finally { store.close(); }
    const { store: other, reports: none } = withDays(null);
    try { expect(() => none.startBackfill(1, '2026-10-25', '2026-10-28')).toThrow('AI key'); } finally { other.close(); }
  });
});
