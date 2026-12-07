import { useDom } from '../../test/dom';
useDom();
import { describe, expect, test } from 'bun:test';
import { parseHash, routeHash } from '../App';

describe('mail route', () => {
  test('#mail and #mail/<threadId>', () => {
    expect(parseHash('#mail')).toEqual({ page: 'mail', item: null });
    expect(parseHash('#mail/18c2fa9e01b3')).toEqual({ page: 'mail', item: '18c2fa9e01b3' });
    expect(parseHash('#mail/bad id<')).toEqual({ page: 'mail', item: null });
    expect(routeHash({ page: 'mail', item: 'thread-synthetic-1' })).toBe('#mail/thread-synthetic-1');
  });
  test('old routes unchanged', () => {
    expect(parseHash('#tasks')).toEqual({ page: 'items', item: null });
    expect(parseHash('#settings')).toEqual({ page: 'settings', item: null });
    expect(parseHash('')).toEqual({ page: 'dashboard', item: null });
  });
});
