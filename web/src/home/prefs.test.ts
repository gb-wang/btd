import { useDom } from '../test/dom';
import { beforeEach, describe, expect, test } from 'bun:test';
import { DEFAULT_PREFS, PREFS_EVENT, PREFS_KEY, readPrefs, subscribePrefs, writePrefs } from './prefs';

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
