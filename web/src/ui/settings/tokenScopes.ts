/**
 * Token scopes as people think of them: one None, Read or Read and write choice per kind of
 * data, plus the recorder's upload only switch. Pure functions, so the mapping is tested.
 */
import type { AccessToken } from '../../api';

export type Level = 'none' | 'read' | 'write';
export type ScopeArea = 'tasks' | 'calendar' | 'mail' | 'screentime' | 'settings' | 'goals' | 'notes' | 'importance';
/** `send` is the separate "Send mail as you" switch (mail:send, cards/20.md 6). */
export type Matrix = Record<ScopeArea, Level> & { recorder: boolean; send: boolean };
export const SEND_WARNING = 'Anyone with this token can send email as you. Agents should draft instead.';

export const LEVELS: { value: Level; label: string }[] = [{ value: 'none', label: 'None' }, { value: 'read', label: 'Read' }, { value: 'write', label: 'Read and write' }];
/** Card 34: importance has only a write scope (importance:write). */
const WRITE_ONLY: { value: Level; label: string }[] = [{ value: 'none', label: 'None' }, { value: 'write', label: 'Write' }];
export const AREAS: { id: ScopeArea; label: string; levels?: { value: Level; label: string }[] }[] = [
  { id: 'tasks', label: 'Work items and projects' }, { id: 'calendar', label: 'Calendar' }, { id: 'mail', label: 'Mail' },
  { id: 'screentime', label: 'Screen time' }, { id: 'settings', label: 'Settings and tokens' },
  { id: 'goals', label: 'Goals' }, { id: 'notes', label: 'Notes' }, { id: 'importance', label: 'Importance marks', levels: WRITE_ONLY },
];
const SHORT: Record<ScopeArea, string> = { tasks: 'Work items', calendar: 'Calendar', mail: 'Mail', screentime: 'Screen time', settings: 'Settings',
  goals: 'Goals', notes: 'Notes', importance: 'Importance marks' };

export const EMPTY: Matrix = { tasks: 'none', calendar: 'none', mail: 'none', screentime: 'none', settings: 'none', goals: 'none', notes: 'none', importance: 'none', recorder: false, send: false };

export const PRESETS: { id: string; label: string; matrix: Matrix }[] = [
  { id: 'agent-read', label: 'Agent, read only', matrix: { ...EMPTY, tasks: 'read', calendar: 'read', mail: 'read', screentime: 'read' } },
  { id: 'agent-write', label: 'Agent, read and write', matrix: { ...EMPTY, tasks: 'write', calendar: 'write', mail: 'read', screentime: 'read' } },
  { id: 'app', label: 'Mac or iPhone app', matrix: { ...EMPTY, tasks: 'write', calendar: 'write', mail: 'write', screentime: 'write', settings: 'write' } },
  { id: 'recorder', label: 'Recording app', matrix: { ...EMPTY, recorder: true } },
];

/** The scope names a matrix grants; Read and write holds read too. */
export function toScopes(matrix: Matrix): string[] {
  const out: string[] = [];
  for (const { id, levels } of AREAS) {
    if (matrix[id] !== 'none' && !levels) out.push(`${id}:read`);
    if (matrix[id] === 'write') out.push(`${id}:write`);
  }
  if (matrix.send) out.push('mail:send');
  if (matrix.recorder) out.push('recorder');
  return out;
}

/** The matrix for stored scopes; `all` (older tokens) is everything, a lone write counts as Read and write. */
export function fromScopes(scopes: readonly string[]): Matrix {
  const all = scopes.includes('all');
  const out: Matrix = { ...EMPTY, recorder: all || scopes.includes('recorder'), send: all || scopes.includes('mail:send') };
  for (const { id } of AREAS) out[id] = all || scopes.includes(`${id}:write`) ? 'write' : scopes.includes(`${id}:read`) ? 'read' : 'none';
  return out;
}

export function scopeSummary(scopes: readonly string[]): string {
  const m = fromScopes(scopes);
  const parts = AREAS.filter((a) => m[a.id] !== 'none').map((a) => `${SHORT[a.id]} ${a.levels ? 'write' : m[a.id] === 'write' ? 'read and write' : 'read'}`);
  if (m.send) parts.push('Send mail as you');
  if (m.recorder) parts.push('Recording app upload');
  return parts.length ? parts.join(', ') : 'No scopes';
}

/** "just now", "5 min ago", "3 h ago", "2 days ago", else the date. */
export function relative(value: string | null, now = Date.now()): string {
  const at = value ? Date.parse(value) : NaN;
  if (Number.isNaN(at)) return 'never';
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86400);
  if (days < 30) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export const VIA: Record<string, string> = { web: 'web', api: 'API', mcp: 'MCP', recorder: 'Recording app' };

const NEVER_YEAR = 9000;
export function tokenSummary(token: AccessToken, now = Date.now()) {
  const exp = token.expiresAt ? Date.parse(token.expiresAt) : NaN;
  const never = Number.isNaN(exp) || new Date(exp).getUTCFullYear() >= NEVER_YEAR;
  const day = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return {
    scopes: scopeSummary(token.scopes),
    lastUsed: token.lastUsedAt ? `Last used ${relative(token.lastUsedAt, now)}${token.lastUsedVia ? ` via ${VIA[token.lastUsedVia] ?? token.lastUsedVia}` : ''}` : 'Never used',
    expiry: never ? 'Never expires' : exp <= now ? 'Expired' : `Expires ${day(exp)}`,
    expiresSoon: !never && exp > now && exp - now < 7 * 86400_000,
    hint: token.hint ?? (token.kind === 'token' ? 'Made before hints' : null),
  };
}

/** The scopes an edit sends: none when the matrix still reads the same, so a lone write scope survives a rename. */
export function editScopes(original: readonly string[], matrix: Matrix): string[] | undefined {
  const next = toScopes(matrix);
  return next.join() === toScopes(fromScopes(original)).join() ? undefined : next;
}

/** Ready to paste setup lines for an MCP client; `token` may be the `<token>` placeholder. */
export function snippets(mcpUrl: string, token: string) {
  return [
    { id: 'claude', label: 'Claude Code', text: `claude mcp add --transport http btd ${mcpUrl} --header "Authorization: Bearer ${token}"` },
    { id: 'json', label: 'MCP JSON config', text: JSON.stringify({ mcpServers: { btd: { type: 'http', url: mcpUrl, headers: { Authorization: `Bearer ${token}` } } } }) },
    { id: 'curl', label: 'curl header', text: `-H "Authorization: Bearer ${token}"` },
  ];
}
