import { describe, expect, test } from 'bun:test';
import { othersOn } from './model';

// Card 47: Reply all shows only when the last message has more than one other person (synthetic addresses).
const m = (from: string, to: string[], cc: string[] = []) => ({ from: { email: from }, to: to.map((email) => ({ email })), cc: cc.map((email) => ({ email })) });
describe('othersOn', () => {
  test('one other person', () => expect(othersOn(m('leah@syn.test', ['me@syn.test']), 'me@syn.test')).toBe(1));
  test('sender plus a cc', () => expect(othersOn(m('leah@syn.test', ['me@syn.test'], ['kai@syn.test']), 'ME@syn.test')).toBe(2));
  test('my own message to two people', () => expect(othersOn(m('me@syn.test', ['a@syn.test', 'b@syn.test']), 'me@syn.test')).toBe(2));
  test('duplicates count once', () => expect(othersOn(m('a@syn.test', ['a@syn.test', 'me@syn.test'], ['A@syn.test']), 'me@syn.test')).toBe(1));
});
