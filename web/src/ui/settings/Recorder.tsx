/**
 * The Mac recorder (docs/adr/0004-stable-recorder.md): a small headless app that holds
 * Accessibility and Automation and rarely changes. It reads these settings from the
 * server about once a minute, so everything it records is chosen here, on the web.
 */
import { useEffect, useState } from 'react';
import { CopyButton } from '../geist';
import type { Store } from '../../store';
import { Button, Group, Input, Note, Row, Toggle, message } from './parts';
import { Textarea } from '../primitives';

type RecorderSettings = {
  recording: boolean | null; idleMinutes: number; excludedApps: string[];
  recordTitles: boolean; recordFocusedElement: boolean; recordObsidianNotes: boolean; findOpenDocuments: boolean; matchGitRepos: boolean;
  recordWebsites: boolean; recordFullURLs: boolean; recordPagePaths: boolean;
};
type Flag = keyof { [K in keyof RecorderSettings as RecorderSettings[K] extends boolean ? K : never]: true };

const SIGNALS: { key: Flag; label: string; help: string; needs?: Flag }[] = [
  { key: 'recordTitles', label: 'Window titles', help: 'The front window\'s title, read through Accessibility.' },
  { key: 'recordFocusedElement', label: 'Focused control', help: 'The focused control\'s role and name, such as a text field\'s label.', needs: 'recordTitles' },
  { key: 'recordObsidianNotes', label: 'Obsidian notes', help: 'The open note\'s path inside its vault.', needs: 'recordTitles' },
  { key: 'findOpenDocuments', label: 'Open documents', help: 'The file behind the front window, for project rules on folders.', needs: 'recordTitles' },
  { key: 'matchGitRepos', label: 'Git repositories', help: 'Which repository an open file or page belongs to.', needs: 'recordTitles' },
  { key: 'recordWebsites', label: 'Websites', help: 'The site in the front browser tab. Each browser asks once for Automation.' },
  { key: 'recordFullURLs', label: 'Whole page addresses', help: 'Query and fragment included; sign-in details are always removed.', needs: 'recordWebsites' },
  { key: 'recordPagePaths', label: 'Page paths', help: 'Host and path only, for project rules on parts of a site.', needs: 'recordWebsites' },
];

export function RecorderSettingsPage({ store }: { store: Store }) {
  const [settings, setSettings] = useState<RecorderSettings | null>(null);
  const [idle, setIdle] = useState('');
  const [excluded, setExcluded] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const show = (value: Record<string, unknown> | null) => {
    if (!value) return;
    const next = value as RecorderSettings;
    setSettings(next); setIdle(String(next.idleMinutes)); setExcluded((next.excludedApps ?? []).join('\n'));
  };
  useEffect(() => { store.api.screenTimeSettings().then(show).catch((e) => setError(message(e))); }, [store]);
  const update = async (change: Partial<RecorderSettings>) => {
    setError(null);
    if (settings) setSettings({ ...settings, ...change });
    try { show(await store.api.updateScreenTimeSettings(change)); } catch (e) { setError(message(e)); }
  };

  return (<>
    <Group title="Recording">
      <Row label="Record screen time" help={settings?.recording === null
        ? 'Each Mac keeps the choice made in its recorder until you set it here.'
        : 'Applies to every Mac running btd Recorder, within a minute.'}>
        <Toggle checked={settings?.recording === true} disabled={!settings} label="Record screen time" onChange={(v) => void update({ recording: v })} />
      </Row>
      <Row label="Idle after" help="Time without keyboard or mouse input that counts as away.">
        <Input type="number" min={1} max={60} aria-label="Idle minutes" className="w-20" value={idle} disabled={!settings}
          onChange={(e) => setIdle(e.target.value)}
          onBlur={() => { const minutes = Math.round(Number(idle)); if (minutes >= 1 && minutes <= 60 && minutes !== settings?.idleMinutes) void update({ idleMinutes: minutes }); else setIdle(String(settings?.idleMinutes ?? '')); }} />
        <span className="text-secondary">minutes</span>
      </Row>
    </Group>
    <Group title="What is recorded">
      {SIGNALS.map((signal) => {
        const blocked = !!signal.needs && settings?.[signal.needs] !== true;
        return (
          <Row key={signal.key} label={signal.label} help={blocked ? `${signal.help} Needs ${SIGNALS.find((s) => s.key === signal.needs)!.label.toLowerCase()}.` : signal.help}>
            <Toggle checked={settings?.[signal.key] === true} disabled={!settings || blocked} label={signal.label} onChange={(v) => void update({ [signal.key]: v })} />
          </Row>
        );
      })}
      <Row wide label="Never record" help="Bundle ids, one per line, such as com.apple.Passwords.">
        <Textarea aria-label="Apps never recorded" className="min-h-24 w-full font-mono" value={excluded} disabled={!settings} spellCheck={false}
          onChange={(e) => setExcluded(e.target.value)}
          onBlur={() => {
            const apps = [...new Set(excluded.split('\n').map((line) => line.trim()).filter(Boolean))].slice(0, 100);
            if (apps.join('\n') !== (settings?.excludedApps ?? []).join('\n')) void update({ excludedApps: apps });
          }} />
      </Row>
    </Group>
    <Group title="Connect a Mac">
      <Row wide label="Recorder token" help="A token that can only upload screen time and read these settings. Paste it into btd Recorder when it asks. It is shown once.">
        {token
          ? <><code className="min-w-0 flex-1 truncate rounded bg-layer-2 px-2 py-1 font-mono text-caption-sm-regular text-primary">{token}</code><CopyButton value={token} label="Copy token" /></>
          : <Button busy={busy} onClick={async () => {
              setBusy(true); setError(null);
              try { setToken((await store.api.createToken({ name: 'Mac recorder', scopes: ['recorder'], expiresInDays: null })).token); }
              catch (e) { setError(message(e)); }
              finally { setBusy(false); }
            }}>Create recorder token</Button>}
      </Row>
    </Group>
    <Note text={error} tone="error" />
  </>);
}
