import { describe, expect, test } from 'bun:test';
import { settingsTarget } from './SettingsPage';

describe('old settings address links', () => {
  test('?settings=brief and ?settings=reports land on Calendar, Time zone', () => {
    for (const [settings, section] of [['brief', null], ['brief', 'brief'], ['reports', null], ['reports', 'brief']] as const)
      expect(settingsTarget(settings, section, ['general', 'account'])).toEqual(['calendar', 'timezone']);
  });
  test('current links and the saved tab are unchanged', () => {
    expect(settingsTarget('access', 'docs', ['general', 'account'])).toEqual(['access', 'docs']);
    expect(settingsTarget(null, null, ['calendar', 'timezone'])).toEqual(['calendar', 'timezone']);
  });
});
