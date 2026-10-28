import { test, expect } from 'bun:test';
import { TaskDatabase } from './store';
import { ScreenTimeDatabase } from './screenTime';
const start = Date.parse('2026-10-27T00:00:00Z') / 1000;
const data = () => ({ deviceId: 'synthetic-mac', deviceName: 'Synthetic Mac', trackerVersion: 'test', date: '2026-10-27', timeZone: 'UTC', dayStart: start, dayEnd: start + 86400,
  spans: [{ start: start + 3600, end: start + 5400, bundleId: 'com.apple.dt.Xcode', appName: 'Xcode', title: 'Synthetic.swift' },
    { start: start + 5400, end: start + 7200, bundleId: 'com.apple.Safari', appName: 'Safari', domain: 'github.com' }] });
test('screen time whole day replacement is idempotent, classified and isolated', () => {
  const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
  try {
    screen.upload(1, data()); screen.upload(1, data());
    const day = screen.day(1,'2026-10-27');
    expect(day.summary?.total).toBe(3600); expect(day.summary?.categories.code).toBe(3600);
    expect(day.blocks).toHaveLength(1); expect(day.blocks[0].activeSeconds).toBe(3600);
    expect(screen.devices(1)).toHaveLength(1); expect(screen.devices(2)).toHaveLength(0);
    expect(screen.day(2,'2026-10-27').summary).toBeNull();
    expect(screen.overview(1,'2026-10-01','2026-10-31').days).toHaveLength(1);
  } finally { db.close(); }
});
test('screen time rejects overlap, invalid timezone and wrong day', () => {
  const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
  try {
    const overlap = data(); overlap.spans[1].start -= 1;
    expect(() => screen.upload(1,overlap)).toThrow('overlap');
    expect(() => screen.upload(1,{ ...data(), timeZone: 'Invalid/Zone' })).toThrow('time zone');
    expect(() => screen.upload(1,{ ...data(), date: '2026-10-26' })).toThrow('match date');
    expect(screen.devices(1)).toEqual([]);
  } finally { db.close(); }
});
test('screen time settings and icons remain account scoped', () => {
  const db = new TaskDatabase(), screen = new ScreenTimeDatabase(db);
  try {
    screen.updateSettings(1,{ idleMinutes: 10, recordTitles: true });
    expect(screen.settings(1).idleMinutes).toBe(10); expect(screen.settings(2).recordTitles).toBe(false);
    expect(() => screen.putIcons(1,{ test: Buffer.from('not a PNG').toString('base64') })).toThrow('PNG');
    expect(screen.settings(1).reportsAvailable).toBe(false);
  } finally { db.close(); }
});
test('attachment upload retry returns one stable file id', () => {
  const db = new TaskDatabase();
  try {
    const id = crypto.randomUUID(), bytes = new TextEncoder().encode('synthetic');
    const first = db.upload(1,'test.txt','text/plain',bytes,id), second = db.upload(1,'test.txt','text/plain',bytes,id);
    expect(first.id).toBe(second.id);
    expect(() => db.upload(1,'test.txt','text/plain',new Uint8Array(),id)).toThrow('reused');
  } finally { db.close(); }
});
