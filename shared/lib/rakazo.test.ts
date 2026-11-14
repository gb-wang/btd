import { describe, expect, test } from 'bun:test';
import { rakazoFrameUrl, rakazoRoute } from './rakazo';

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
