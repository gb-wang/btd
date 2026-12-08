import { describe, expect, test } from 'bun:test';
import { entry, homeSlot, rawTarget } from '../routes';
import { settingsAddress, settingsHash } from './route';

describe('card 44: Settings lives in the new shell', () => {
  test('#settings is a slot, not a redirect; /raw#settings stays the old page', () => {
    expect(rawTarget('#settings')).toBeNull();
    expect(rawTarget('#settings/mail/signature')).toBeNull();
    expect(homeSlot('#settings/calendar/booking')).toBe('settings');
    expect(entry('/', '#settings')).toEqual({ kind: 'home' });
    expect(entry('/raw', '#settings')).toEqual({ kind: 'raw' });
  });
  test('the hash names the category and section; a missing or unknown section opens the first', () => {
    expect(settingsAddress('#settings/calendar/booking')).toEqual(['calendar', 'booking']);
    expect(settingsAddress('#settings/mail')).toEqual(['mail', 'gmail']);
    expect(settingsAddress('#settings/general/nope')).toEqual(['general', 'account']);
    expect(settingsAddress('#settings/about')).toEqual(['about', '']);
    expect(settingsAddress('#settings')).toEqual(['connections', 'overview']);
  });
  test('old ?settings= links land on the same section', () => {
    expect(settingsAddress('#settings', '?settings=calendar&section=booking')).toEqual(['calendar', 'booking']);
    expect(settingsAddress('#settings', '?settings=access&section=tokens')).toEqual(['connections', 'tokens']);
    expect(settingsAddress('#settings', '?settings=brief')).toEqual(['calendar', 'timezone']);
  });
  test('settingsHash writes the address back', () => {
    expect(settingsHash('mail', 'blocked')).toBe('#settings/mail/blocked');
    expect(settingsHash('about', '')).toBe('#settings/about');
  });
});
