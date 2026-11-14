/**
 * Rakazo's own settings as tabs of btd › Settings › Agents (docs/RAKAZO.md, "Settings in btd").
 * One frame shows rakazo's settings page under the name skin.js recognises, which draws only
 * the section; btd draws the tabs. Rakazo reports its live nav, so a section a release adds
 * appears as a tab without a btd change. Links from settings into rakazo itself open the
 * Agents tab there.
 */
import { useEffect, useRef, useState } from 'react';
import {
  RAKAZO_SECTIONS, RAKAZO_SETTINGS_FRAME, rakazoRoute, rakazoSections, rakazoSettingsRoute, rakazoSettingsUrl,
  type RakazoSection, type RakazoStatus,
} from '@btd/shared/rakazo';
import type { BtdClient } from '../../api';
import { RAKAZO_ROUTE_KEY } from '../agents/RakazoTab';

const SECTIONS_KEY = 'btd.rakazo.sections';
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* a private window */ } };
const sectionsEvent = 'btd:rakazo-sections';

/** The tab rakazo's settings section belongs to; a space's own page sits under General. */
export const rakazoTab = (section: string) => section === 'space' ? 'general' : section;

/** Rakazo's settings nav as last reported by the frame, or v0.10.0's until it reports. */
export function useRakazoSections(): RakazoSection[] {
  const [sections, setSections] = useState<RakazoSection[]>(() => {
    try { return rakazoSections({ source: 'btd-rakazo', sections: JSON.parse(read(SECTIONS_KEY) ?? 'null') }) ?? [...RAKAZO_SECTIONS]; } catch { return [...RAKAZO_SECTIONS]; }
  });
  useEffect(() => {
    const changed = (event: Event) => setSections((event as CustomEvent<RakazoSection[]>).detail);
    addEventListener(sectionsEvent, changed);
    return () => removeEventListener(sectionsEvent, changed);
  }, []);
  return sections;
}

/**
 * Whether Settings › Agents can show rakazo's sections: the status when the front is set up and
 * answers, null when it is not, undefined while btd asks.
 */
export function useRakazoReady(store: { api: BtdClient }): RakazoStatus | null | undefined {
  const [status, setStatus] = useState<RakazoStatus | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    store.api.rakazoStatus().then((s) => { if (live) setStatus(s); }, () => { if (live) setStatus(null); });
    return () => { live = false; };
  }, [store]);
  if (status === undefined) return undefined;
  return status?.configured && status.reachable && status.url ? status : null;
}

export function RakazoSettingsFrame({ front, section, space, onSection }: {
  front: string; section: string; space: string | null; onSection: (section: string, space: string | null) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  // Decided once; later sections open inside the frame, so typing in one never reloads another.
  const [src] = useState(() => rakazoSettingsUrl(front, section, space));
  const shown = useRef(section);
  const onSectionRef = useRef(onSection);
  onSectionRef.current = onSection;
  const origin = new URL(front).origin;
  const ask = (id: string) => frame.current?.contentWindow?.postMessage({ source: 'btd', settings: id }, origin);

  // A tab chosen in btd opens in the frame; one the frame reported is already there.
  useEffect(() => {
    if (rakazoTab(section) === rakazoTab(shown.current)) return;
    shown.current = section;
    ask(section);
  }, [section]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (event.origin !== origin || !own || event.source !== own) return;
      const reported = rakazoSections(event.data);
      if (reported) {
        write(SECTIONS_KEY, JSON.stringify(reported));
        dispatchEvent(new CustomEvent(sectionsEvent, { detail: reported }));
        return;
      }
      const route = rakazoRoute(event.data);
      if (!route) return;
      const meaning = rakazoSettingsRoute(route.path);
      if (meaning.kind === 'section') {
        shown.current = meaning.section;
        onSectionRef.current(meaning.section, meaning.space);
      } else if (meaning.kind === 'closed') {
        // Escape closed rakazo's dialog; Settings has no other page to show, so it opens again.
        ask(shown.current);
      } else if (meaning.kind === 'app') {
        write(RAKAZO_ROUTE_KEY, meaning.path);
        location.hash = '#agents';
      }
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, [origin]);

  return <iframe ref={frame} name={RAKAZO_SETTINGS_FRAME} className="btd-rakazo-settings-frame" src={src} title="Agents settings (rakazo)"
    allow="microphone; camera; clipboard-read; clipboard-write; autoplay" />;
}
