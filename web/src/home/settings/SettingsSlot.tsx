/**
 * Card 44: Settings in the new shell. Every /raw category and section at /#settings/<category>/<section>, drawn
 * by the old page's own components (settingsContent), plus the Mail category. A category list, then its sections;
 * one column on the phone. About also holds the way back to the classic UI at /raw.
 */
import '../pages/pages.css';
import './settings.css';
import './settings.quiet.css';
import { useEffect, useState } from 'react';
import { settingsContent } from '../../ui/settings/SettingsPage';
import { Group, Row } from '../../ui/settings/parts';
import { pageData } from '../pages/data';
import { MailSettings } from './MailSettings';
import { SETTINGS, isSettingsHash, settingsAddress, settingsHash } from './route';

export function SettingsSlot() {
  const { store, items } = pageData();
  const [[category, tab], setAddress] = useState(() => settingsAddress(location.hash, location.search));
  const [preset, setPreset] = useState<string | null>(null);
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
  const go = (c: string, t?: string) => { location.hash = settingsHash(c, t ?? SETTINGS.find((x) => x.id === c)?.tabs[0]?.value ?? ''); };
  const current = SETTINGS.find((c) => c.id === category)!;
  const content = category === 'mail' ? <MailSettings api={store.api} tab={tab} />
    : settingsContent({ store, items, category, tab, preset, setPreset, select: go });
  return (
    <section className="pg set" data-page="settings" data-slot="settings" aria-label="Settings">
      <header className="pg-head"><h1>Settings</h1></header>
      <div className="set-body">
        <nav aria-label="Settings categories" className="set-cats">
          {SETTINGS.map((c) => <a key={c.id} href={settingsHash(c.id, c.tabs[0]?.value ?? '')} aria-current={c.id === category ? 'page' : undefined}>{c.label}</a>)}
        </nav>
        <div className="set-main">
          {current.tabs.length > 1 && <nav aria-label={`${current.label} sections`} className="set-tabs">
            {current.tabs.map((t) => <a key={t.value} href={settingsHash(category, t.value)} aria-current={t.value === tab ? 'page' : undefined}>{t.label}</a>)}
          </nav>}
          <div className="set-section space-y-6" data-section={`${category}/${tab}`} key={`${category}/${tab}`}>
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
