/**
 * Settings › General › Downloads. The Mac shell saves every download, including files and
 * Markdown from the Agents tab, straight to one folder without asking: ~/Downloads unless the
 * owner picks another here. The shell keeps the choice; the page asks for it with
 * btd-shell://downloads links and hears back through the `btd:downloads` event
 * (shell/src-tauri/src/downloads.rs). A browser decides for itself where downloads go.
 */
import { useEffect, useState } from 'react';
import { Button, Group, Note, Row } from './parts';

type State = { folder: string; defaultFolder: string; custom: boolean; error: string | null };
declare global { interface Window { btdShell?: { downloads?: boolean; notifications?: boolean; menuBar?: boolean } } }

export const inShell = () => typeof window !== 'undefined' && !!window.btdShell?.downloads;
const ask = (query = '') => { location.href = `btd-shell://downloads${query}`; };
/** A home folder reads as ~, as the Finder's path bar would show it. */
const shown = (path: string, home: string) => {
  const base = home.replace(/\/Downloads\/?$/, '');
  return base && (path === base || path.startsWith(`${base}/`)) ? `~${path.slice(base.length)}` : path;
};

export function DownloadSettings() {
  const shell = inShell();
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    if (!shell) return;
    const heard = (event: Event) => setState((event as CustomEvent<State>).detail);
    window.addEventListener('btd:downloads', heard);
    ask();
    return () => window.removeEventListener('btd:downloads', heard);
  }, [shell]);
  if (!shell) return <Group title="Downloads">
    <Row label="Save downloads to" help="In a browser, downloads go where the browser saves them. The btd app for the Mac saves to ~/Downloads, or a folder you choose here." />
  </Group>;
  return <Group title="Downloads">
    <Row label="Save downloads to" help="Files and Markdown from Agents save here straight away, without asking each time. A name that is taken gets a number."
      badge={state && !state.custom ? 'Default' : null}>
      <span className="font-mono text-caption-sm-regular text-secondary" title={state?.folder}>{state ? shown(state.folder, state.defaultFolder) : 'Checking'}</span>
      <Button onClick={() => ask('?choose')}>Choose…</Button>
      {state?.custom && <Button tone="quiet" onClick={() => ask('?reset')}>Use ~/Downloads</Button>}
      <Note text={state?.error ?? null} tone="error" />
    </Row>
  </Group>;
}
