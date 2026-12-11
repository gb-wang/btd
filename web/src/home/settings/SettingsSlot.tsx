import '../pages/pages.css';
import './settings.css';
import './settings.quiet.css';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CATEGORIES, settingsContent } from './SettingsPage';
import { pageData } from '../pages/data';
import { isKeyInput, place } from '../quiet';
import { Views } from './Views';
import { MailSettings } from './MailSettings';
import { SETTINGS, isSettingsHash, settingsAddress, settingsHash } from './route';

function subscribeAddress(notify: () => void) {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
}

export function SettingsSlot() {
  const { store, items } = pageData();
  const href = useSyncExternalStore(subscribeAddress, () => location.href);
  const address = new URL(href);
  const [category, tab] = settingsAddress(address.hash, address.search);
  const [search, setSearch] = useState('');
  const [preset, setPreset] = useState<string | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const catsRef = useRef<HTMLElement>(null);
  const catsIndRef = useRef<HTMLElement>(null);
  const tabsRef = useRef<HTMLElement>(null);
  const tabsIndRef = useRef<HTMLElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);

  // The address always says where Settings is; an old ?settings=&section= query is spent once it is read.
  useEffect(() => {
    if (location.href !== href || !isSettingsHash(location.hash)) return; // leaving: never rewrite another slot's address
    const query = new URLSearchParams(location.search); query.delete('settings'); query.delete('section');
    const project = category === 'projects' && tab === 'projects' ? location.hash.split('/')[3] : '';
    const want = `${location.pathname}${query.toString() ? `?${query}` : ''}${settingsHash(category, tab)}${project ? `/${project}` : ''}`;
    if (want !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, '', want);
  }, [category, tab, href]);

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
  const matching = SETTINGS.filter(c => {
    const keywords = CATEGORIES.find(old => old.id === c.id)?.keywords ?? '';
    return [c.label, keywords, ...c.tabs.map(t => t.label)].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  });
  const current = SETTINGS.find((c) => c.id === category)!;
  const content = category === 'views' ? <Views tab={tab} /> : category === 'mail' ? <MailSettings api={store.api} tab={tab} />
    : settingsContent({ store, items, category, tab, preset, setPreset, select: go });
  return (
    <section className="pg set" data-page="settings" data-slot="settings" aria-label="Settings" ref={rootRef}>
      <header className="pg-head"><h1>Settings</h1><input type="search" className="pg-search" aria-label="Find a setting" placeholder="Find a setting" value={search} onChange={e => setSearch(e.target.value)} /></header>
      <div className="set-body">
        <nav aria-label="Settings categories" className="set-cats" ref={catsRef}>
          {!matching.length && <p role="status">No settings found.</p>}
          {matching.map((c) => <a key={c.id} onClick={() => setSearch('')} href={settingsHash(c.id, c.tabs[0]?.value ?? '')} aria-current={c.id === category ? 'page' : undefined}>{c.label}</a>)}
          <i className="ind" aria-hidden="true" ref={catsIndRef} />
        </nav>
        <div className="set-main">
          {current.tabs.length > 1 && <nav key={category} aria-label={`${current.label} sections`} className="set-tabs" ref={tabsRef}>
            {current.tabs.map((t) => <a key={t.value} href={settingsHash(category, t.value)} aria-current={t.value === tab ? 'page' : undefined}>{t.label}</a>)}
            <i className="ind" aria-hidden="true" ref={tabsIndRef} />
          </nav>}
          <div className="set-section space-y-6" data-section={`${category}/${tab}`} key={`${category}/${tab}`} ref={sectionRef}>
            {content}
          </div>
        </div>
      </div>
    </section>
  );
}
