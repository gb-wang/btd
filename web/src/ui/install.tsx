/**
 * Installing btd on an iPhone or iPad. Safari has no install prompt, so btd says how:
 * Share, then Add to Home Screen. Once btd runs from the Home Screen it says nothing.
 */
import { useState } from 'react';
import { CloseOutline } from '@makeplane/propel/icons';

const DISMISSED = 'btd.install.dismissed';
export const isIOS = () => typeof navigator !== 'undefined'
  && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
/** From the Home Screen, or in btd's iOS app (its native tab bar's handler is there). */
export const isInstalled = () => typeof window !== 'undefined'
  && ((navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches
    || !!(window as { webkit?: { messageHandlers?: { btdTabs?: unknown } } }).webkit?.messageHandlers?.btdTabs);
const read = () => { try { return localStorage.getItem(DISMISSED) === '1'; } catch { return false; } };

/** The steps, in the More sheet; `banner` is the one-time card above the tab bar. */
export function InstallHint({ banner = false }: { banner?: boolean }) {
  const [dismissed, setDismissed] = useState(read);
  if (!isIOS() || isInstalled() || (banner && dismissed)) return null;
  const dismiss = () => { try { localStorage.setItem(DISMISSED, '1'); } catch { /* the tab remembers */ } setDismissed(true); };
  return <aside className={banner ? 'btd-install btd-install-banner md:hidden' : 'btd-install'} aria-label="Install btd">
    <img src="/icon-180.png" alt="" className="size-9 shrink-0 rounded-lg" />
    <p><b className="block">Install btd on this {/iPhone|iPod/.test(navigator.userAgent) ? 'iPhone' : 'iPad'}</b>
      Tap <ShareGlyph /> Share, then <b className="font-medium">Add to Home Screen</b>. btd then opens full screen, like an app.</p>
    {banner && <button type="button" className="btd-button btd-button-quiet btd-icon-button shrink-0" aria-label="Not now" onClick={dismiss}><CloseOutline aria-hidden /></button>}
  </aside>;
}

/** Safari's share glyph, so the step matches the button the person looks for. */
function ShareGlyph() {
  return <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"
    className="mx-0.5 inline-block -translate-y-px" role="img" aria-label="Share icon">
    <path d="M8 10V1.5M5 4.5 8 1.5l3 3" /><path d="M5.5 7H4a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-1.5" />
  </svg>;
}
