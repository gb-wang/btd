import '../pages/pages.css';
import './settings.css';
import './settings.quiet.css';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { settingsContent } from './SettingsPage';
import { pageData } from '../pages/data';
import { isKeyInput, place } from '../quiet';
import { SETTINGS, findSettings, isSettingsHash, isSettingsIndex, placeOf, settingsAddress, settingsHash } from './route';

function subscribeAddress(notify: () => void) {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
}
const PHONE = '(max-width: 720px)';
const isPhone = () => typeof matchMedia === 'function' && matchMedia(PHONE).matches;
function subscribePhone(notify: () => void) {
  if (typeof matchMedia !== 'function') return () => {};
  const query = matchMedia(PHONE);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

/** The group, row or fold a name belongs to, on the page that is open. */
function settingNamed(section: HTMLElement, name: string) {
  const want = name.toLowerCase();
  const names = [...section.querySelectorAll<HTMLElement>('.btd-settings-row-description > label, .btd-fieldset-heading h3, .set-fold > summary, h4')];
  const hit = names.find((n) => n.textContent!.trim().toLowerCase() === want) ?? names.find((n) => n.textContent!.trim().toLowerCase().startsWith(want));
  return hit?.closest<HTMLElement>('.btd-settings-row, .set-fold, .btd-fieldset, .btd-panel') ?? null;
}

export function SettingsSlot() {
  const { store, items } = pageData();
  const href = useSyncExternalStore(subscribeAddress, () => location.href);
  const phone = useSyncExternalStore(subscribePhone, isPhone, () => false);
  const address = new URL(href);
  const [category, tab, group] = settingsAddress(address.hash, address.search);
  /** A phone has no room for two rows of words above every page: `#settings` alone is the list of areas there. */
  const index = phone && isSettingsIndex(address.hash, address.search);
  const at = index ? 'index' : `${category}/${tab}`;
  const [search, setSearch] = useState('');
  const [preset, setPreset] = useState<string | null>(null);
  const [target, setTarget] = useState<{ at: string; name: string } | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const catsRef = useRef<HTMLElement>(null);
  const catsIndRef = useRef<HTMLElement>(null);
  const tabsRef = useRef<HTMLElement>(null);
  const tabsIndRef = useRef<HTMLElement>(null);
  const sectionRef = useRef<HTMLDivElement>(null);

  // The address always says where Settings is; an old ?settings=&section= query is spent once it is read.
  useEffect(() => {
    if (location.href !== href || !isSettingsHash(location.hash)) return; // leaving: never rewrite another slot's address
    if (index) return;
    if (group) setTarget({ at: `${category}/${tab}`, name: group });
    const query = new URLSearchParams(location.search); query.delete('settings'); query.delete('section');
    const project = category === 'projects' && tab === 'projects' ? location.hash.split('/')[3] : '';
    const want = `${location.pathname}${query.toString() ? `?${query}` : ''}${settingsHash(category, tab)}${project ? `/${project}` : ''}`;
    if (want !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(history.state, '', want);
  }, [category, tab, group, href, index]);

  const placeIndicators = useCallback((resetReady = false) => {
    if (resetReady) {
      if (catsIndRef.current) delete catsIndRef.current.dataset.ready;
      if (tabsIndRef.current) delete tabsIndRef.current.dataset.ready;
    }
    place(catsIndRef.current, catsRef.current?.querySelector<HTMLElement>('a[aria-current="page"]') ?? null, 'rail');
    place(tabsIndRef.current, tabsRef.current?.querySelector<HTMLElement>('a[aria-current="page"]') ?? null, 'rail');
  }, []);

  const query = search.trim();
  useLayoutEffect(() => {
    placeIndicators(false);
  }, [at, query, phone, placeIndicators]);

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
      sec.querySelectorAll<HTMLElement>('.btd-fieldset-heading, .btd-settings-row, .btd-project-setting').forEach((n) => {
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
  }, [at, query]);

  // A setting picked from the search, or an old link whose page joined another one: bring it into view and mark it
  // for a moment. Pages load their values late, so keep looking for three seconds.
  useEffect(() => {
    const sec = sectionRef.current;
    if (!sec || !target || target.at !== at) return;
    let marked: HTMLElement | null = null;
    let clear: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const found = settingNamed(sec, target.name);
      if (!found) return;
      if (found instanceof HTMLDetailsElement) found.open = true;
      const main = sec.closest<HTMLElement>('.set-main')!;
      const top = found.getBoundingClientRect().top - main.getBoundingClientRect().top;
      main.scrollTop += top - (found.offsetHeight > 320 ? 0 : (main.clientHeight - found.offsetHeight) / 2);
      if (marked) return;
      marked = found; found.dataset.found = '';
      clear = setTimeout(() => { delete found.dataset.found; setTarget(null); }, 1600);
    };
    look();
    const obs = new MutationObserver(look);
    obs.observe(sec, { childList: true, subtree: true });
    const stop = setTimeout(() => obs.disconnect(), 3000);
    return () => { obs.disconnect(); clearTimeout(stop); clearTimeout(clear); if (marked) delete marked.dataset.found; };
  }, [target, at]);

  const go = (c: string, t?: string, name?: string) => {
    const page = t ?? SETTINGS.find((x) => x.id === c)?.tabs[0]?.value ?? '';
    if (name) setTarget({ at: `${c}/${page}`, name });
    setSearch('');
    location.hash = settingsHash(c, page);
  };
  const found = findSettings(query);
  const current = SETTINGS.find((c) => c.id === category)!;
  const detail = phone && !index;
  return (
    <section className="pg set" data-page="settings" data-slot="settings" data-view={index ? 'index' : 'page'} aria-label="Settings" ref={rootRef}>
      <header className="pg-head">
        {detail && <a className="set-back" href="#settings" onClick={() => setSearch('')}>Settings</a>}
        <h1>{detail ? current.label : 'Settings'}</h1>
        {!detail && <form role="search" onSubmit={(e) => { e.preventDefault(); const first = found[0]; if (first) go(first.area, first.page, first.label); }}>
          <input type="search" className="pg-search" aria-label="Find a setting" placeholder="Find a setting" enterKeyHint="go" value={search} onChange={e => setSearch(e.target.value)} />
        </form>}
      </header>
      <div className="set-body">
        {!detail && !(index && query) && <nav aria-label="Settings categories" className={index ? 'set-index' : 'set-cats'} ref={catsRef}>
          {SETTINGS.map((c) => <a key={c.id} onClick={() => setSearch('')} href={settingsHash(c.id, c.tabs[0]!.value)} aria-current={!index && c.id === category ? 'page' : undefined}>
            {index ? <><span>{c.label}</span><small>{c.tabs.map((t) => t.label).join(', ')}</small></> : c.label}</a>)}
          {!index && <i className="ind" aria-hidden="true" ref={catsIndRef} />}
        </nav>}
        {query ? <div className="set-main">
          {found.length ? <ul className="set-found" aria-label="Settings found">
            {found.map((f) => <li key={`${f.area}/${f.page}/${f.label}`}><a href={settingsHash(f.area, f.page)} onClick={(e) => { e.preventDefault(); go(f.area, f.page, f.label); }}><span>{f.label}</span><small>{placeOf(f.area, f.page)}</small></a></li>)}
          </ul> : <p className="pg-note" role="status">No settings found.</p>}
        </div> : !index && <div className="set-main">
          <nav key={category} aria-label={`${current.label} sections`} className="set-tabs" ref={tabsRef}>
            {current.tabs.map((t) => <a key={t.value} href={settingsHash(category, t.value)} aria-current={t.value === tab ? 'page' : undefined}>{t.label}</a>)}
            <i className="ind" aria-hidden="true" ref={tabsIndRef} />
          </nav>
          <div className="set-section space-y-6" data-section={`${category}/${tab}`} key={`${category}/${tab}`} ref={sectionRef}>
            {settingsContent({ store, items, category, tab, preset, setPreset, select: go })}
          </div>
        </div>}
      </div>
    </section>
  );
}
