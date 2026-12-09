/**
 * Card 44: Settings in the new shell. Every /raw category and section at /#settings/<category>/<section>, drawn
 * by the old page's own components (settingsContent), plus the Mail category. A category list, then its sections;
 * one column on the phone. About also holds the way back to the classic UI at /raw.
 */
import '../pages/pages.css';
import './settings.css';
import './settings.quiet.css';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { settingsContent } from '../../ui/settings/SettingsPage';
import { Group, Row } from '../../ui/settings/parts';
import { pageData } from '../pages/data';
import { isKeyInput, place } from '../quiet';
import { MailSettings } from './MailSettings';
import { SETTINGS, isSettingsHash, settingsAddress, settingsHash } from './route';

export function SettingsSlot() {
  const { store, items } = pageData();
  const [[category, tab], setAddress] = useState(() => settingsAddress(location.hash, location.search));
  const [preset, setPreset] = useState<string | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const catsRef = useRef<HTMLElement>(null);
  const catsIndRef = useRef<HTMLElement>(null);
  const tabsRef = useRef<HTMLElement>(null);
  const tabsIndRef = useRef<HTMLElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Card 51: a hash outside #settings means the shell is leaving Settings; it is not ours to read.
    const read = () => { if (isSettingsHash(location.hash)) setAddress(settingsAddress(location.hash, location.search)); };
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, []);
  // The address always says where Settings is; an old ?settings=&section= query is spent once it is read.
  useEffect(() => {
    if (!isSettingsHash(location.hash)) return; // leaving: never rewrite another slot's address
    const query = new URLSearchParams(location.search); query.delete('settings'); query.delete('section');
    const want = `${location.pathname}${query.toString() ? `?${query}` : ''}${settingsHash(category, tab)}`;
    if (want !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, '', want);
  }, [category, tab]);

  const placeIndicators = useCallback((resetReady = false) => {
    if (resetReady) {
      if (catsIndRef.current) delete catsIndRef.current.dataset.ready;
      if (tabsIndRef.current) delete tabsIndRef.current.dataset.ready;
    }
    place(catsIndRef.current, catsRef.current?.querySelector<HTMLElement>('a[aria-current="page"]') ?? null, 'rail');
    place(tabsIndRef.current, tabsRef.current?.querySelector<HTMLElement>('a[aria-current="page"]') ?? null, 'rail');
  }, []);

  useLayoutEffect(() => {
    placeIndicators(false);
  }, [category, tab, placeIndicators]);

  useEffect(() => {
    const onResize = () => placeIndicators(true);
    addEventListener('resize', onResize);
    let cancelled = false;
    document.fonts?.ready.then(() => { if (!cancelled) placeIndicators(false); });
    return () => {
      cancelled = true;
      removeEventListener('resize', onResize);
    };
  }, [placeIndicators]);

  // Staggered entrance on pointer navigation: --i on each group heading and row in order, cleared after 1.1s.
  useLayoutEffect(() => {
    const sec = sectionRef.current;
    if (!sec) return;
    const indexRows = () => {
      let i = 0;
      sec.querySelectorAll<HTMLElement>('.btd-fieldset-heading, .btd-settings-row').forEach((n) => {
        n.style.setProperty('--i', String(i++));
      });
    };
    indexRows();
    if (!isKeyInput(rootRef.current)) sec.dataset.enter = 'section';
    else delete sec.dataset.enter;
    const obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(indexRows) : null;
    obs?.observe(sec, { childList: true, subtree: true });
    const timer = setTimeout(() => { delete sec.dataset.enter; }, 1100);
    return () => {
      clearTimeout(timer);
      obs?.disconnect();
    };
  }, [category, tab]);

  const go = (c: string, t?: string) => { location.hash = settingsHash(c, t ?? SETTINGS.find((x) => x.id === c)?.tabs[0]?.value ?? ''); };
  const current = SETTINGS.find((c) => c.id === category)!;
  const content = category === 'mail' ? <MailSettings api={store.api} tab={tab} />
    : settingsContent({ store, items, category, tab, preset, setPreset, select: go });
  return (
    <section className="pg set" data-page="settings" data-slot="settings" aria-label="Settings" ref={rootRef}>
      <header className="pg-head"><h1>Settings</h1></header>
      <div className="set-body">
        <nav aria-label="Settings categories" className="set-cats" ref={catsRef}>
          {SETTINGS.map((c) => <a key={c.id} href={settingsHash(c.id, c.tabs[0]?.value ?? '')} aria-current={c.id === category ? 'page' : undefined}>{c.label}</a>)}
          <i className="ind" aria-hidden="true" ref={catsIndRef} />
        </nav>
        <div className="set-main">
          {current.tabs.length > 1 && <nav key={category} aria-label={`${current.label} sections`} className="set-tabs" ref={tabsRef}>
            {current.tabs.map((t) => <a key={t.value} href={settingsHash(category, t.value)} aria-current={t.value === tab ? 'page' : undefined}>{t.label}</a>)}
            <i className="ind" aria-hidden="true" ref={tabsIndRef} />
          </nav>}
          <div className="set-section space-y-6" data-section={`${category}/${tab}`} key={`${category}/${tab}`} ref={sectionRef}>
            {content}
            {category === 'about' && <Group title="Classic btd">
              <Row label="The full btd UI, as it was" help="Every old page, unchanged."><a className="btd-button btd-button-secondary" href="/raw">Open the classic btd (/raw)</a></Row>
            </Group>}
          </div>
        </div>
      </div>
    </section>
  );
}
