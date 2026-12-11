import { describe, expect, test } from 'bun:test';
import type { AccessToken } from '../../api';
import { AREAS, EMPTY, PRESETS, SEND_WARNING, editScopes, fromScopes, relative, scopeSummary, snippets, toScopes, tokenSummary } from './tokenScopes';

const preset = (id: string) => PRESETS.find((p) => p.id === id)!.matrix;

describe('scope matrix', () => {
  test('starts empty and maps to no scopes', () => expect(toScopes(EMPTY)).toEqual([]));
  test('read and write maps to both names; recorder is separate', () => {
    expect(toScopes({ ...EMPTY, tasks: 'write', calendar: 'read', recorder: true })).toEqual(['tasks:read', 'tasks:write', 'calendar:read', 'recorder']);
  });
  test('scopes map back to the matrix', () => {
    expect(fromScopes(['tasks:read', 'tasks:write', 'calendar:read'])).toEqual({ ...EMPTY, tasks: 'write', calendar: 'read' });
    expect(fromScopes(['settings:write'])).toEqual({ ...EMPTY, settings: 'write' });
    expect(fromScopes(['all'])).toEqual({ tasks: 'write', calendar: 'write', mail: 'write', screentime: 'write', settings: 'write', goals: 'write', notes: 'write', importance: 'write', recorder: true, send: true });
  });
  test('round trip keeps every matrix', () => {
    for (const p of PRESETS) expect(fromScopes(toScopes(p.matrix))).toEqual(p.matrix);
  });
  test('card 34: goals, notes and importance rows; importance is write only', () => {
    expect(toScopes({ ...EMPTY, goals: 'read', notes: 'write', importance: 'write' })).toEqual(['goals:read', 'notes:read', 'notes:write', 'importance:write']);
    expect(fromScopes(['goals:write', 'notes:read', 'importance:write'])).toEqual({ ...EMPTY, goals: 'write', notes: 'read', importance: 'write' });
    expect(AREAS.find((a) => a.id === 'importance')!.levels!.map((l) => l.value)).toEqual(['none', 'write']);
    expect(scopeSummary(['goals:read', 'notes:write', 'importance:write'])).toBe('Goals read, Notes read and write, Importance marks write');
  });
  test('presets', () => {
    expect(toScopes(preset('agent-read'))).toEqual(['tasks:read', 'calendar:read', 'mail:read', 'screentime:read']);
    expect(toScopes(preset('agent-write'))).toEqual(['tasks:read', 'tasks:write', 'calendar:read', 'calendar:write', 'mail:read', 'screentime:read']);
    expect(toScopes(preset('app')).sort()).toEqual(['calendar:read', 'calendar:write', 'mail:read', 'mail:write', 'screentime:read', 'screentime:write', 'settings:read', 'settings:write', 'tasks:read', 'tasks:write']);
    expect(toScopes(preset('recorder'))).toEqual(['recorder']);
  });
});

describe('token row text', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const base: AccessToken = { id: 'a'.repeat(64), preview: 'abcd1234', name: 'Claude', kind: 'token', scopes: ['tasks:read', 'tasks:write', 'calendar:read'],
    createdAt: '2026-12-01T00:00:00Z', lastUsedAt: '2026-12-07T11:55:00Z', lastUsedVia: 'mcp', expiresAt: '2026-12-10T00:00:00Z', hint: 'btd_…9f3a' };
  test('summary, last used, expiry, hint', () => {
    expect(tokenSummary(base, now)).toEqual({ scopes: 'Work items read and write, Calendar read', lastUsed: 'Last used 5 min ago via MCP',
      expiry: 'Expires Dec 10, 2026', expiresSoon: true, hint: 'btd_…9f3a' });
  });
  test('never used, never expires, made before hints', () => {
    const s = tokenSummary({ ...base, lastUsedAt: null, lastUsedVia: null, expiresAt: '9999-12-31T00:00:00.000Z', hint: null }, now);
    expect([s.lastUsed, s.expiry, s.expiresSoon, s.hint]).toEqual(['Never used', 'Never expires', false, 'Made before hints']);
  });
  test('scope summary covers recorder and empty', () => {
    expect(scopeSummary(['recorder'])).toBe('Recording app upload');
    expect(scopeSummary([])).toBe('No scopes');
  });
  test('relative time', () => {
    expect(relative('2026-12-07T11:59:50Z', now)).toBe('just now');
    expect(relative('2026-12-07T09:00:00Z', now)).toBe('3 h ago');
    expect(relative('2026-12-05', now)).toBe('2 days ago');
    expect(relative(null, now)).toBe('never');
  });
});

describe('created snippets', () => {
  test('carry the real token and the MCP url', () => {
    const [claude, json, curl] = snippets('https://btd.example/api/mcp', 'btd_secret');
    expect(claude!.text).toBe('claude mcp add --transport http btd https://btd.example/api/mcp --header "Authorization: Bearer btd_secret"');
    expect(JSON.parse(json!.text)).toEqual({ mcpServers: { btd: { type: 'http', url: 'https://btd.example/api/mcp', headers: { Authorization: 'Bearer btd_secret' } } } });
    expect(curl!.text).toBe('-H "Authorization: Bearer btd_secret"');
  });
});

describe('edit keeps scopes it did not change', () => {
  test('a lone write scope survives a rename', () => {
    expect(editScopes(['tasks:write'], fromScopes(['tasks:write']))).toBeUndefined();
    expect(editScopes(['tasks:read'], { ...EMPTY, tasks: 'write' })).toEqual(['tasks:read', 'tasks:write']);
  });
});

describe('mail row', () => {
  test('maps to mail:read and mail:write and back', () => {
    expect(toScopes({ ...EMPTY, mail: 'read' })).toEqual(['mail:read']);
    expect(toScopes({ ...EMPTY, mail: 'write' })).toEqual(['mail:read', 'mail:write']);
    expect(fromScopes(['mail:read', 'tasks:read'])).toEqual({ ...EMPTY, tasks: 'read', mail: 'read' });
    expect(scopeSummary(['mail:read', 'mail:write'])).toBe('Mail read and write');
  });
  test('agent read and write leaves mail at Read; the recorder gets none', () => {
    expect(preset('agent-write').mail).toBe('read');
    expect(preset('recorder').mail).toBe('none');
  });
});

describe('Send mail as you switch', () => {
  test('maps to mail:send alone and back', () => {
    expect(toScopes({ ...EMPTY, mail: 'write', send: true })).toEqual(['mail:read', 'mail:write', 'mail:send']);
    expect(fromScopes(['mail:read', 'mail:send'])).toEqual({ ...EMPTY, mail: 'read', send: true });
    expect(fromScopes(['mail:read', 'mail:write']).send).toBe(false);
    expect(scopeSummary(['mail:read', 'mail:send'])).toBe('Mail read, Send mail as you');
  });
  test('no preset turns it on', () => {
    for (const p of PRESETS) expect(p.matrix.send).toBe(false);
    for (const p of PRESETS) expect(toScopes(p.matrix)).not.toContain('mail:send');
  });
  test('the warning names the risk', () => expect(SEND_WARNING).toBe('Anyone with this token can send email as you. Agents should draft instead.'));
  test('a rename keeps mail:send; turning it off drops it', () => {
    expect(editScopes(['mail:read', 'mail:send'], fromScopes(['mail:read', 'mail:send']))).toBeUndefined();
    expect(editScopes(['mail:read', 'mail:send'], { ...EMPTY, mail: 'read' })).toEqual(['mail:read']);
  });
});
