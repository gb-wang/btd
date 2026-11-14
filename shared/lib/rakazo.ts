/**
 * The Agents tab is the owner's rakazo instance framed in btd's skin (server/src/rakazo,
 * docs/RAKAZO.md). These shapes are shared by the server's status route and the tab.
 */
export type RakazoStatus = {
  configured: boolean;
  /** Where the browser frames the app (btd's rakazo front), or null when rakazo is not set up. */
  url: string | null;
  /** The instance's host, for labels. */
  instance: string | null;
  reachable: boolean;
  /** The instance's web build (`YYYYMMDDHHMMSS`), from its /build-id. */
  build: string | null;
  /** The release btd's skin was last checked against. */
  verified: { version: string; build: string };
  /** The instance runs a newer build than the skin was checked against. */
  newer: boolean;
  error: string | null;
};

/** What the skin's script in the frame posts to btd: the app's route and title. */
export type RakazoRoute = { path: string; title: string };

/**
 * A route message from the frame, or null. Only same-origin paths pass, so a stored route can
 * never send the frame to another site.
 */
export function rakazoRoute(data: unknown): RakazoRoute | null {
  if (!data || typeof data !== 'object') return null;
  const { source, path, title } = data as Record<string, unknown>;
  if (source !== 'btd-rakazo' || typeof path !== 'string' || typeof title !== 'string') return null;
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\') || path.length > 2000 || /[\u0000-\u001f]/.test(path)) return null;
  return { path, title: title.slice(0, 200) };
}

/** The frame's address for a stored route: the front with the route, or the front's root. */
export function rakazoFrameUrl(front: string, path: string | null): string {
  const base = new URL(front);
  if (!path || !rakazoRoute({ source: 'btd-rakazo', path, title: '' })) return base.toString();
  const url = new URL(path, base);
  return url.origin === base.origin ? url.toString() : base.toString();
}

/**
 * Rakazo's settings, shown inside btd › Settings › Agents (docs/RAKAZO.md, "Settings in btd").
 * Rakazo opens a settings section from its URL (`/app?settings=models`); btd frames that page
 * under the window name below, and the skin's script then draws only the section, without
 * rakazo's own modal, nav and close button.
 */
export const RAKAZO_SETTINGS_FRAME = 'btd-rakazo-settings';

export type RakazoSection = { id: string; label: string };

/** Rakazo v0.10.0's settings nav for this instance, until the frame reports the live one. */
export const RAKAZO_SECTIONS: readonly RakazoSection[] = [
  { id: 'general', label: 'General' }, { id: 'models', label: 'Models' }, { id: 'confirmations', label: 'Approvals' },
  { id: 'vault', label: 'Vault' }, { id: 'memory', label: 'Memory' }, { id: 'voice', label: 'Voice' },
  { id: 'usage', label: 'Usage' }, { id: 'organization', label: 'Organization' },
];

const SECTION_ID = /^[a-z][a-z0-9-]{0,39}$/;
export const isRakazoSectionId = (id: unknown): id is string => typeof id === 'string' && SECTION_ID.test(id);

/** The settings nav the frame reports (`{ source, sections }`), or null. */
export function rakazoSections(data: unknown): RakazoSection[] | null {
  if (!data || typeof data !== 'object') return null;
  const { source, sections } = data as Record<string, unknown>;
  if (source !== 'btd-rakazo' || !Array.isArray(sections) || !sections.length || sections.length > 30) return null;
  const out: RakazoSection[] = [];
  for (const s of sections) {
    if (!s || typeof s !== 'object') return null;
    const { id, label } = s as Record<string, unknown>;
    if (!isRakazoSectionId(id) || typeof label !== 'string' || !label.trim()) return null;
    out.push({ id, label: label.trim().slice(0, 40) });
  }
  return out;
}

/** Rakazo's overlays that live in the URL besides settings; they belong to the Agents tab. */
const OTHER_OVERLAYS = ['integrations', 'skills', 'templates', 'mcp', 'messaging'];

/**
 * What a route the settings frame reports means for btd:
 * - `section`: a settings section is showing (a space's page reports its space too);
 * - `closed`: rakazo closed its settings and the bare shell shows, so btd opens them again;
 * - `app`: the viewer followed a link into rakazo itself, which the Agents tab should show;
 * - `other`: anything else, such as rakazo's sign-in, which stays in the frame.
 */
export type RakazoSettingsRoute =
  | { kind: 'section'; section: string; space: string | null }
  | { kind: 'closed' }
  | { kind: 'app'; path: string }
  | { kind: 'other' };

export function rakazoSettingsRoute(path: string): RakazoSettingsRoute {
  const url = new URL(path, 'https://rakazo.invalid');
  const section = url.searchParams.get('settings');
  if (section !== null) return { kind: 'section', section: isRakazoSectionId(section) ? section : 'general', space: url.searchParams.get('space') || null };
  if (OTHER_OVERLAYS.some((key) => url.searchParams.has(key))) return { kind: 'app', path };
  if (url.pathname === '/app' || url.pathname === '/app/') return { kind: 'closed' };
  if (url.pathname.startsWith('/app/')) return { kind: 'app', path };
  return { kind: 'other' };
}

/** The settings frame's address for a section (and a space's own page). */
export function rakazoSettingsUrl(front: string, section: string, space: string | null = null): string {
  const url = new URL('/app', front);
  url.searchParams.set('settings', isRakazoSectionId(section) ? section : 'general');
  if (space && section === 'space') url.searchParams.set('space', space);
  return url.toString();
}

/** A route with rakazo's settings taken out, for the Agents tab to reopen without them. */
export function withoutRakazoSettings(path: string): string {
  const url = new URL(path, 'https://rakazo.invalid');
  url.searchParams.delete('settings'); url.searchParams.delete('space');
  const query = url.searchParams.toString().replace(/=(?=&|$)/g, '');
  return `${url.pathname}${query ? `?${query}` : ''}${url.hash}`;
}
