import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { BADGE_CATALOG, screenDayReport, type ReportInput } from './screenReport';

// The same synthetic day BtdKit's ScreenReportTests reads, so both engines agree.
const fixture = await Bun.file(resolve(import.meta.dir, '../../app/BtdKit/Tests/BtdKitTests/Fixtures/screen-report.json')).json() as { input: ReportInput; expected: any };

describe('screen day report', () => {
  test('matches the shared fixture the Swift engine reads', () => {
    const r = screenDayReport(fixture.input);
    const e = fixture.expected;
    expect(r.score).toBe(e.score);
    expect(r.persona.title).toBe(e.persona);
    expect(r.headline).toBe(e.headline);
    expect(r.summary).toBe(e.summary);
    expect(r.usualDelta).toBe(e.usualDelta);
    expect(r.periods.map(({ title, score, best, emoji, summary }) => ({ title, score, best, emoji, summary }))).toEqual(e.periods);
    expect(r.wentWell).toEqual(e.wentWell);
    expect(r.tomorrow).toEqual(e.tomorrow);
    expect(r.badges.map((b) => `${b.id}: ${b.detail}`)).toEqual(e.badges);
    expect([r.axisStart, r.axisEnd, r.breakMark]).toEqual([e.axisStart, e.axisEnd, e.breakMark]);
    expect(r.curve.map((p) => Math.round(p.level * 1000) / 1000)).toEqual(e.curveLevels);
    expect(r.curve.map((p) => p.period)).toEqual(e.curvePeriods);
    expect(r.writtenBy).toBeNull();
  });

  test('earned and locked badges partition the catalog', () => {
    const r = screenDayReport(fixture.input);
    expect([...r.badges, ...r.locked].map((b) => b.id).sort()).toEqual(BADGE_CATALOG.map((b) => b.id).sort());
    expect(r.locked.every((b) => b.detail === b.rule)).toBe(true);
  });

  test('an empty day has no notes, periods or badges', () => {
    const r = screenDayReport({ ...fixture.input, spans: [], history: [], tasksDone: 0 });
    expect(r.score).toBe(0);
    expect([r.periods, r.badges, r.wentWell, r.tomorrow]).toEqual([[], [], [], []]);
    expect(r.summary).toBe('Nothing was recorded on this day.');
  });
});
