/**
 * The signed-in session, kept in the browser for thirty days.
 *
 * The token is a bearer token for a single account. It is stored in
 * localStorage with an expiry thirty days out, so closing the tab does not
 * sign the owner out, and a month of not opening btd does. The endpoint
 * travels with it, so the same browser can point at a staging server and
 * then at production without signing in twice.
 */
import { BtdClient, type Session } from './api';

const STORAGE_KEY = 'btd.session.v1';
/** How long a sign-in lasts in the browser. */
export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 86_400_000;

export type StoredSession = {
  token: string;
  endpoint: string;
  name: string | null;
  /** When the session stops being used, as an epoch milliseconds stamp. */
  expiresAt: number;
};

/** The default server, taken from the page's own origin or the build. */
export function defaultEndpoint(): string {
  const configured = (import.meta as { env?: Record<string, string> }).env?.VITE_BTD_ENDPOINT;
  if (configured) return configured;
  return typeof window === 'undefined' ? 'http://localhost:3000' : window.location.origin;
}

export function readSession(now = Date.now()): StoredSession | null {
  if (typeof localStorage === 'undefined') return null;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let parsed: StoredSession;
  try {
    parsed = JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
  if (!parsed?.token || !parsed.endpoint || !parsed.expiresAt) return null;
  if (parsed.expiresAt <= now) {
    clearSession();
    return null;
  }
  return parsed;
}

export function writeSession(session: StoredSession): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // A browser that refuses storage still works for this tab.
  }
}

export function clearSession(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to do.
  }
}

/** A client built from a stored session, or one without a token. */
export function clientFromSession(session: StoredSession | null): BtdClient {
  const endpoint = session?.endpoint ?? defaultEndpoint();
  return new BtdClient(endpoint, session?.token ?? null);
}

/** A fresh session's storage record, thirty days from now. */
export function newStoredSession(session: Session, endpoint: string, now = Date.now()): StoredSession {
  const expiresAt = session.expiresAt && session.expiresAt > now ? session.expiresAt : now + SESSION_MS;
  return { token: session.token, endpoint, name: session.name, expiresAt };
}

/** The days left in a session, for the settings panel. */
export function daysLeft(session: StoredSession, now = Date.now()): number {
  return Math.max(0, Math.ceil((session.expiresAt - now) / 86_400_000));
}
