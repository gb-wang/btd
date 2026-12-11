import { expect, test } from 'bun:test';
import { canonicalHash, homeSlot } from './routes';

for (const [from, to] of Object.entries({ '#dashboard': '#home', '#dashboard/id': '#tasks/id',
  '#/items': '#tasks', '#items/id': '#tasks/id', '#project/id': '#tasks/project/id', '#screentime': '#screen',
  '#mail/thread': '#mail/thread', '#calendar/id': '#calendar/id', '#settings': '#settings', '#menubar': '#menubar' })) {
  test(from, () => expect(canonicalHash(from)).toBe(to));
}
test('unrecognised slots open Home', () => expect(homeSlot('#missing')).toBe('home'));
