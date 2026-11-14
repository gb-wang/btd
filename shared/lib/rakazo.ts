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
