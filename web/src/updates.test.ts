import { expect, test } from 'bun:test';
import { isBuildInfo, needsUpdate } from './updates';

const build = { version: '0.1.0', buildNumber: 2, buildId: 'synthetic-two', builtAt: '2026-10-28T12:00:00Z', revision: '1'.repeat(40), dirty: false };
test('updates detect new releases and rollbacks without reloading the current build', () => {
  expect(needsUpdate(build, build)).toBe(false);
  expect(needsUpdate(build, { ...build, buildNumber: 3, buildId: 'synthetic-three' })).toBe(true);
  expect(needsUpdate(build, { ...build, buildNumber: 1, buildId: 'synthetic-one' })).toBe(true);
  expect(needsUpdate(build, { ...build, revision: '2'.repeat(40) })).toBe(true);
  expect(needsUpdate(build, { ...build, buildNumber: 99 })).toBe(false);
  expect(needsUpdate({ ...build, buildId: 'development' }, build)).toBe(false);
});
test('unavailable or malformed metadata never becomes an update instruction', () => {
  for (const value of [null, {}, '<html>', { ...build, buildNumber: '3' }, { ...build, buildId: '' }, { ...build, buildNumber: -1 }]) expect(isBuildInfo(value)).toBe(false);
  expect(isBuildInfo(build)).toBe(true);
});
