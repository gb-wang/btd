import { useDom } from '../test/dom';
import { beforeEach, describe, expect, test } from 'bun:test';
import { migrateViews, viewValue, quickAddProject, DEFAULT_PREFS, PREFS_EVENT, PREFS_KEY, readPrefs, subscribePrefs, writePrefs } from './prefs';

useDom();
beforeEach(() => localStorage.clear());

describe('prefs (GOAL-mail2 contract)', () => {
  test('defaults: next, reply, single keys on; key btd.prefs.v1', () => {
    expect(PREFS_KEY).toBe('btd.prefs.v1');
    expect(DEFAULT_PREFS).toEqual({ afterArchive: 'next', replyDefault: 'reply', singleKeys: true });
    expect(readPrefs()).toEqual(DEFAULT_PREFS);
  });
  test('writePrefs merges, stores JSON under the key and returns the result', () => {
    expect(writePrefs({ afterArchive: 'list' })).toEqual({ afterArchive: 'list', replyDefault: 'reply', singleKeys: true });
    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toEqual({ afterArchive: 'list', replyDefault: 'reply', singleKeys: true });
    expect(readPrefs().afterArchive).toBe('list');
  });
  test('bad or partial stored values fall back field by field', () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ afterArchive: 'nowhere', replyDefault: 'all', singleKeys: 'yes' }));
    expect(readPrefs()).toEqual({ afterArchive: 'next', replyDefault: 'all', singleKeys: true });
    localStorage.setItem(PREFS_KEY, '{not json');
    expect(readPrefs()).toEqual(DEFAULT_PREFS);
  });
  test('subscribers hear writes in this tab and storage events from others', () => {
    let n = 0;
    const stop = subscribePrefs(() => n++);
    writePrefs({ singleKeys: false });
    window.dispatchEvent(new Event(PREFS_EVENT));
    window.dispatchEvent(new StorageEvent('storage', { key: PREFS_KEY }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
    stop();
    writePrefs({ singleKeys: true });
    expect(n).toBe(3);
  });
});

test('Views keeps legacy choices and data, merges calendar mode once, and retires layout keys', () => {
  const choices = { 'calendar.mode':'week', 'calendar.sets':'{"sets":[],"hidden":["demo"]}', 'calendar.zones.v1':'["UTC"]',
    'calendar.place':'{"lat":1,"lon":2}', 'calendar.gtasks':'closed', 'calendar.project':'p2', 'add.project':'p2',
    'items.filters.v2':'{"filters":{"showClosed":false}}', 'items.layout':'board', 'screen.period':'week',
    'screen.color':'project', 'screen.activities':'chronological', 'timer.project':'p2' };
  for (const [key,value] of Object.entries(choices)) localStorage.setItem('btd.'+key,value);
  const data = ['calendar.blocks','reminders.v1','calendar.outbox.v1','timer.device'];
  const obsolete = ['sidebar.v1','sidebar.v2','tabbar.v1','dashboard.opened'];
  for (const key of [...data,...obsolete]) localStorage.setItem('btd.'+key,'synthetic');
  migrateViews();
  for (const [key,value] of Object.entries(choices)) expect(localStorage.getItem('btd.'+key)).toBe(value);
  for (const key of data) expect(localStorage.getItem('btd.'+key)).toBe('synthetic');
  for (const key of obsolete) expect(localStorage.getItem('btd.'+key)).toBeNull();
  expect(viewValue('home.cal.mode')).toBe('week');
  localStorage.setItem('btd.home.cal.mode','day');
  migrateViews();
  expect(viewValue('home.cal.mode')).toBe('day');
  const projects = [{id:'p1',archived_on:null},{id:'p2',archived_on:null}];
  expect(quickAddProject(projects)).toBe('p2');
  expect(quickAddProject([projects[0]!,{id:'p2',archived_on:'2026-01-01'}])).toBe('p1');
  expect(quickAddProject([])).toBeNull();
});

test('an existing home calendar mode wins and the original choice stays readable', () => {
  localStorage.setItem('btd.calendar.mode', 'fiveDay');
  localStorage.setItem('btd.home.cal.mode', 'month');
  migrateViews();
  expect(viewValue('home.cal.mode')).toBe('month');
  expect(localStorage.getItem('btd.calendar.mode')).toBe('fiveDay');
  localStorage.setItem('btd.dashboard.opened', 'after migration');
  migrateViews();
  expect(localStorage.getItem('btd.dashboard.opened')).toBe('after migration');
});
