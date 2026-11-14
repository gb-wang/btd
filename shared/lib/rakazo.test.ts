import { describe, expect, test } from 'bun:test';
import { rakazoFrameUrl, rakazoRoute, rakazoSections, rakazoSettingsRoute, rakazoSettingsUrl, withoutRakazoSettings } from './rakazo';

describe('rakazo routes from the frame', () => {
  test('only same-origin paths from the skin script pass', () => {
    expect(rakazoRoute({ source: 'btd-rakazo', path: '/bots/1?tab=chat#m2', title: 'Chief' })).toEqual({ path: '/bots/1?tab=chat#m2', title: 'Chief' });
    for (const path of ['//evil.test/x', '/\\evil.test', 'https://evil.test/', 'bots', '/a\nb']) expect(rakazoRoute({ source: 'btd-rakazo', path, title: '' })).toBeNull();
    expect(rakazoRoute({ source: 'other', path: '/', title: '' })).toBeNull();
    expect(rakazoRoute('/bots')).toBeNull();
  });
  test('the frame reopens at the stored route, never off the front', () => {
    expect(rakazoFrameUrl('https://agents.synthetic.test', '/bots/1?x=1')).toBe('https://agents.synthetic.test/bots/1?x=1');
    expect(rakazoFrameUrl('https://agents.synthetic.test', '//evil.test/')).toBe('https://agents.synthetic.test/');
    expect(rakazoFrameUrl('https://agents.synthetic.test', null)).toBe('https://agents.synthetic.test/');
  });
});

describe('rakazo settings in btd', () => {
  test('the frame\'s settings nav passes only as plain ids and labels', () => {
    expect(rakazoSections({ source: 'btd-rakazo', sections: [{ id: 'models', label: ' Models ' }] })).toEqual([{ id: 'models', label: 'Models' }]);
    expect(rakazoSections({ source: 'btd-rakazo', sections: [] })).toBeNull();
    expect(rakazoSections({ source: 'btd-rakazo', sections: [{ id: 'Bad Id', label: 'x' }] })).toBeNull();
    expect(rakazoSections({ source: 'btd-rakazo', sections: [{ id: 'models', label: '' }] })).toBeNull();
    expect(rakazoSections({ source: 'other', sections: [{ id: 'models', label: 'Models' }] })).toBeNull();
  });
  test('routes from the settings frame say what btd should do', () => {
    expect(rakazoSettingsRoute('/app?settings=vault')).toEqual({ kind: 'section', section: 'vault', space: null });
    expect(rakazoSettingsRoute('/app?settings=space&space=s1')).toEqual({ kind: 'section', section: 'space', space: 's1' });
    expect(rakazoSettingsRoute('/app?settings=<x>')).toEqual({ kind: 'section', section: 'general', space: null });
    expect(rakazoSettingsRoute('/app')).toEqual({ kind: 'closed' });
    expect(rakazoSettingsRoute('/app?integrations')).toEqual({ kind: 'app', path: '/app?integrations' });
    expect(rakazoSettingsRoute('/app/bot-1')).toEqual({ kind: 'app', path: '/app/bot-1' });
    expect(rakazoSettingsRoute('/sign-in?next=%2Fapp')).toEqual({ kind: 'other' });
  });
  test('settings addresses stay on the front, and the Agents tab drops them', () => {
    expect(rakazoSettingsUrl('https://agents.synthetic.test', 'models')).toBe('https://agents.synthetic.test/app?settings=models');
    expect(rakazoSettingsUrl('https://agents.synthetic.test', 'space', 's1')).toBe('https://agents.synthetic.test/app?settings=space&space=s1');
    expect(rakazoSettingsUrl('https://agents.synthetic.test', '../x')).toBe('https://agents.synthetic.test/app?settings=general');
    expect(withoutRakazoSettings('/app/bot-1?settings=voice&skills#m')).toBe('/app/bot-1?skills#m');
    expect(withoutRakazoSettings('/app?settings=space&space=s1')).toBe('/app');
  });
});
