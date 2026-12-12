import { describe, expect, test } from 'bun:test';
import { homeSlot } from '../routes';
import { SETTINGS, isSettingsHash, settingsAddress, settingsHash } from './route';

describe('card 44: Settings lives in the new shell', () => {
  test('Settings opens its own slot', () => {
    expect(homeSlot('#settings/calendar/booking')).toBe('settings');
  });
  test('the hash names the category and section; a missing or unknown section opens the first', () => {
    expect(settingsAddress('#settings/calendar/booking')).toEqual(['calendar', 'booking']);
    expect(settingsAddress('#settings/mail')).toEqual(['mail', 'mail']);
    expect(settingsAddress('#settings/general/nope')).toEqual(['general', 'account']);
    expect(settingsAddress('#settings/about')).toEqual(['general', 'account', 'Version']);
    expect(settingsAddress('#settings')).toEqual(['mail', 'mail']);
  });
  test('card 49: the Mail sections are A5\'s, and card 44\'s section links still land', () => {
    expect(SETTINGS.find(a => a.id === 'mail')!.tabs.map((t) => t.value)).toEqual(['mail', 'writing', 'folders', 'account']);
    expect(settingsAddress('#settings/mail/folders')).toEqual(['mail', 'folders']);
    expect(settingsAddress('#settings/mail/gmail')).toEqual(['mail', 'account']);
    expect(settingsAddress('#settings/mail/signature')).toEqual(['mail', 'writing']);
    expect(settingsAddress('#settings/mail/inbox')).toEqual(['mail', 'mail']);
    expect(settingsAddress('#settings/mail/blocked')).toEqual(['mail', 'account', 'Blocked senders']);
  });
  test('old ?settings= links land on the same section', () => {
    expect(settingsAddress('#settings', '?settings=calendar&section=booking')).toEqual(['calendar', 'booking']);
    expect(settingsAddress('#settings', '?settings=access&section=tokens')).toEqual(['connections', 'tokens']);
    expect(settingsAddress('#settings', '?settings=brief')).toEqual(['calendar', 'view', 'Days']);
  });
  test('settingsHash writes the address back', () => {
    expect(settingsHash('mail', 'blocked')).toBe('#settings/mail/blocked');
    expect(settingsHash('about', '')).toBe('#settings/about');
  });
  test('card 51: only #settings addresses are Settings addresses, so leaving never reads as one', () => {
    for (const h of ['#settings', '#/settings', '#settings/mail/reading', '#settings/about']) expect(isSettingsHash(h)).toBe(true);
    for (const h of ['#mail', '#tasks', '#home', '', '#', '#settingsx', '#calendar']) expect(isSettingsHash(h)).toBe(false);
  });
});
