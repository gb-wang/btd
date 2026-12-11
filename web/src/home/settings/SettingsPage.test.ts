import { describe, expect, test } from 'bun:test';
import { settingsTarget, savedTarget } from './SettingsPage';

describe('old settings address links', () => {
  test('?settings=brief and ?settings=reports land on Calendar, Time zone', () => {
    for (const [settings, section] of [['brief', null], ['brief', 'brief'], ['reports', null], ['reports', 'brief']] as const)
      expect(settingsTarget(settings, section, ['general', 'account'])).toEqual(['calendar', 'timezone']);
  });
  test('Access & API addresses open Connections', () => {
    expect(settingsTarget('access', 'tokens', ['connections', ''])).toEqual(['connections', 'tokens']);
    expect(settingsTarget('access', 'docs', ['connections', ''])).toEqual(['connections', 'docs']);
    expect(settingsTarget('access', null, ['connections', ''])).toEqual(['connections', 'tokens']);
    expect(settingsTarget('security', null, ['connections', ''])).toEqual(['connections', 'tokens']);
  });
  test('General › Export opens Data › Export; other General tabs stay', () => {
    expect(settingsTarget('general', 'export', ['connections', ''])).toEqual(['data', 'export']);
    expect(settingsTarget('general', 'shortcuts', ['connections', ''])).toEqual(['general', 'shortcuts']);
  });
  test('current links and the saved tab are unchanged', () => {
    expect(settingsTarget('connections', 'agents', ['general', 'account'])).toEqual(['connections', 'agents']);
    expect(settingsTarget(null, null, ['calendar', 'timezone'])).toEqual(['calendar', 'timezone']);
  });
  test('saved categories map the same way; nothing saved opens Connections', () => {
    expect(savedTarget(null)).toEqual(['connections', '']);
    expect(savedTarget('access')).toEqual(['connections', 'tokens']);
    expect(savedTarget('calendar')).toEqual(['calendar', '']);
    expect(savedTarget('nonsense')).toEqual(['connections', '']);
  });
});
