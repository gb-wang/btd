/**
 * Server settings: AI day reports (the key, the monthly cap and past reports), Calendar
 * (the Google OAuth client and connection) and the Morning brief. Values saved here win
 * over config/server.env; clearing one falls back to it. Secrets are write only: the page
 * says whether one is set and how it ends.
 */
import { useEffect, useRef, useState } from 'react';
import { confirmAction } from '../banners';
import { CopyButton } from '../geist';
import { ColorPicker } from '../ColorPicker';
import type { AiKeyStatus, AiProvider, BackfillJob, BriefStatus, GoogleStatus, ServerField, ServerSettings } from '../../api';
import type { Store } from '../../store';
import { addDays } from '../calendar/model';
import { localDay } from '../items/model';
import { Button, Group, Input, Note, Row, Toggle, message } from './parts';
import { Select } from '../primitives';
import { askBrowserPermission, nativeNotifications } from '../../notifications';

// ── One server setting ───────────────────────────────────────────────────

type Save = (values: Record<string, string | boolean | number | null>) => Promise<boolean>;
export function useFields(store: Store, group: 'google' | 'brief' | 'rakazo', changed: () => void = () => {}) {
  const [fields, setFields] = useState<Map<string, ServerField> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = (settings: ServerSettings) => setFields(new Map(settings.fields.map((f) => [f.key, f])));
  useEffect(() => { store.api.serverSettings(group).then(load).catch((e) => setError(message(e))); }, [store, group]);
  const save: Save = async (values) => {
    try { load(await store.api.setServerSettings(group, values)); changed(); return true; }
    catch (e) { setError(message(e)); return false; }
  };
  return { fields, save, error };
}

export function Field({ field, save }: { field: ServerField | undefined; save: Save }) {
  const [note, setNote] = useState<{ text: string; tone?: 'ok' | 'error' } | null>(null);
  const [value, setValue] = useState(field?.type === 'secret' ? '' : field?.value ?? '');
  useEffect(() => { if (field && field.type !== 'secret') setValue(field.value ?? ''); }, [field?.value]);
  if (!field) return null;
  const commit = async (values: Record<string, string | boolean | number | null>) => {
    setNote({ text: 'Saving…' });
    const ok = await save(values);
    setNote(ok ? { text: 'Saved', tone: 'ok' } : { text: 'Not saved', tone: 'error' });
    if (ok) setTimeout(() => setNote((n) => n?.text === 'Saved' ? null : n), 2400);
    return ok;
  };
  const id = `btd-field-${field.key}`;
  const badge = field.source === 'server' ? 'from server.env' : null;
  if (field.type === 'toggle') {
    return <Row label={field.label} help={field.help || undefined} badge={badge}><Note text={note?.text ?? null} tone={note?.tone} />
      <Toggle checked={field.value === '1' || field.value === 'true'} label={field.label} onChange={(v) => void commit({ [field.key]: v })} /></Row>;
  }
  if (field.type === 'secret') {
    return (
      <Row label={field.label} help={field.help || undefined} badge={badge} htmlFor={id}>
        <Note text={note?.text ?? null} tone={note?.tone} />
        <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (value.trim() && await commit({ [field.key]: value.trim() })) setValue(''); }}>
          <Input id={id} type="password" autoComplete="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)}
            placeholder={field.preview ? `Set · ends ${field.preview.slice(1)}` : field.placeholder ?? 'Not set'} />
          <Button type="submit">Save</Button>
          {field.source === 'settings' && <Button tone="quiet" onClick={() => void commit({ [field.key]: null })}>Remove</Button>}
        </form>
      </Row>
    );
  }
  const control = field.type === 'textarea'
    ? <textarea id={id} rows={3} value={value} placeholder={field.placeholder ?? ''} onChange={(e) => setValue(e.target.value)} onBlur={() => { if (value !== (field.value ?? '')) void commit({ [field.key]: value.trim() || null }); }}
        className="btd-field btd-textarea w-full" />
    : <Input id={id} type={field.type === 'number' ? 'number' : 'text'} min={field.type === 'number' ? 0 : undefined} max={field.type === 'number' ? 23 : undefined}
        list={field.type === 'zone' ? 'btd-time-zones' : undefined} spellCheck={false} placeholder={field.placeholder ?? ''} value={value}
        className={field.type === 'number' ? 'w-20' : 'w-64'} onChange={(e) => setValue(e.target.value)}
        onBlur={() => { if (value.trim() !== (field.value ?? '')) void commit({ [field.key]: value.trim() || null }); }} />;
  return <Row label={field.label} help={field.help || undefined} badge={badge} htmlFor={id} wide={field.type === 'textarea'}><Note text={note?.text ?? null} tone={note?.tone} />{control}</Row>;
}

// ── AI day reports ───────────────────────────────────────────────────────

const PROVIDERS: Record<AiProvider, { label: string; placeholder: string; site: string }> = {
  anthropic: { label: 'Anthropic', placeholder: 'sk-ant-…', site: 'console.anthropic.com' },
  openrouter: { label: 'OpenRouter', placeholder: 'sk-or-v1-…', site: 'openrouter.ai/keys' },
};

export function AiReports({ store }: { store: Store }) {
  const [status, setStatus] = useState<AiKeyStatus | null>(null);
  const [provider, setProvider] = useState<AiProvider>('anthropic');
  const [key, setKey] = useState('');
  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  const [cap, setCap] = useState('2');
  const [error, setError] = useState<string | null>(null);
  const [job, setJob] = useState<BackfillJob | null>(null);
  const [range, setRange] = useState({ from: addDays(localDay(), -30), to: addDays(localDay(), -1) });
  const polling = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadSettings = async () => {
    const value = await store.api.screenTimeSettings();
    setSettings(value); setCap(String(Number(value?.aiMonthlyCapCents ?? 200) / 100));
  };
  const show = (value: AiKeyStatus) => { setStatus(value); if (value.provider) setProvider(value.provider); };
  const poll = async () => {
    try {
      const { job } = await store.api.backfill();
      setJob(job);
      polling.current = job?.running ? setTimeout(() => void poll(), 2000) : null;
      if (!job?.running) void loadSettings();
    } catch (e) { setError(message(e)); }
  };
  useEffect(() => {
    store.api.aiKey().then(show).catch((e) => setError(message(e)));
    loadSettings().catch((e) => setError(message(e)));
    void poll();
    return () => { if (polling.current) clearTimeout(polling.current); };
  }, [store]);
  const update = async (change: Record<string, unknown>) => { try { await store.api.updateScreenTimeSettings(change); await loadSettings(); } catch (e) { setError(message(e)); } };
  const describe = (j: BackfillJob | null) => {
    if (!j) return 'Writes a report for each recorded day in the range that has none yet. About $0.002 a day, within the monthly cap.';
    const counts = `${j.written} written, ${j.skipped} already had one${j.failed ? `, ${j.failed} failed (${j.failedDates.join(', ')})` : ''}`;
    return j.running ? `Writing ${j.current ?? '…'}: ${j.written + j.failed} of ${j.total} days done. ${counts}. You can leave this page.`
      : j.stopped === 'cap' ? `Stopped at the monthly cap: ${counts}. Raise the cap or wait for next month.` : `Done for ${j.from} to ${j.to}: ${counts}.`;
  };
  return (<>
    <Group title="Provider">
      <Row wide label="API key" help={<>{status ? status.configured
        ? `${status.provider ? PROVIDERS[status.provider].label + ' key' : 'A key'} ending ${status.preview} is set${status.source === 'server' ? ' in the server environment' : ''}. It is never shown again or sent to apps.`
        : 'No key yet. Without one, reports are computed and no AI is used.' : 'Checking…'} Get a key at {PROVIDERS[provider].site}.</>}>
        <form className="flex w-full flex-wrap gap-2" onSubmit={async (e) => {
          e.preventDefault(); setError(null);
          if (!key.trim()) return;
          try { show(await store.api.setAiKey(key.trim(), provider)); setKey(''); await loadSettings(); } catch (err) { setError(message(err)); }
        }}>
          <select aria-label="Provider" value={provider} onChange={(e) => setProvider(e.target.value as AiProvider)} className="btd-field">
            {(Object.keys(PROVIDERS) as AiProvider[]).map((p) => <option key={p} value={p}>{PROVIDERS[p].label}</option>)}
          </select>
          {/* A pasted key picks its own provider when the prefix says which. */}
          <Input type="password" aria-label="API key" autoComplete="off" spellCheck={false} className="min-w-0 flex-1" placeholder={PROVIDERS[provider].placeholder} value={key}
            onChange={(e) => { setKey(e.target.value); if (e.target.value.startsWith('sk-or-')) setProvider('openrouter'); else if (e.target.value.startsWith('sk-ant-')) setProvider('anthropic'); }} />
          <Button type="submit" tone="primary">Save key</Button>
          {status?.source === 'settings' && <Button tone="quiet" onClick={async () => {
            if (!await confirmAction({ label: 'Remove the AI key? Day reports go back to computed words only.', confirm: 'Remove Key' })) return;
            try { show(await store.api.clearAiKey()); await loadSettings(); } catch (e) { setError(message(e)); }
          }}>Remove key</Button>}
        </form>
      </Row>
    </Group>
    <Group title="Daily reports">
      <Row label="Write a report every day" help="Claude Haiku 5.5 writes each finished day's report after 4 am. Scores and badges stay computed.">
        <Toggle checked={settings?.aiReports !== false} label="Write a report every day" onChange={(v) => void update({ aiReports: v })} />
      </Row>
      <Row label="Monthly cap" help={`Spent this month: $${(Number(settings?.aiSpentCents ?? 0) / 100).toFixed(2)}${settings?.aiModel ? ` · ${settings.aiModel}` : ''}`}>
        <span className="text-secondary">$</span>
        <Input type="number" min={0} max={100} step={0.5} aria-label="Monthly cap in dollars" className="w-20" value={cap} onChange={(e) => setCap(e.target.value)}
          onBlur={() => void update({ aiMonthlyCapCents: Math.round(Math.max(0, Math.min(100, Number(cap) || 0)) * 100) })} />
      </Row>
    </Group>
    <Group title="Past days">
      <Row wide label="Write past reports" help={describe(job)}>
        <Input type="date" aria-label="From" value={range.from} max={addDays(localDay(), -1)} onChange={(e) => setRange({ ...range, from: e.target.value })} />
        <span className="text-secondary">to</span>
        <Input type="date" aria-label="To" value={range.to} max={addDays(localDay(), -1)} onChange={(e) => setRange({ ...range, to: e.target.value })} />
        <Button disabled={!!job?.running} onClick={async () => {
          setError(null);
          try { setJob((await store.api.startBackfill(range.from, range.to)).job); if (!polling.current) polling.current = setTimeout(() => void poll(), 2000); }
          catch (e) { setError(message(e)); }
        }}>Write past reports</Button>
      </Row>
    </Group>
    <Note text={error} tone="error" />
  </>);
}

// ── Calendar ─────────────────────────────────────────────────────────────

const REMINDER_CHOICES: [string, string][] = [['off', 'Off'], ['0', 'At the start'], ['5', '5 minutes before'], ['10', '10 minutes before'],
  ['15', '15 minutes before'], ['30', '30 minutes before'], ['60', '1 hour before'], ['120', '2 hours before'], ['1440', '1 day before']];

export function CalendarSettings({ store }: { store: Store }) {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => store.api.googleStatus().then(setStatus).catch(() => {});
  const { fields, save, error: fieldError } = useFields(store, 'google', () => void refresh());
  useEffect(() => { void refresh(); }, [store]);
  const act = async (run: () => Promise<GoogleStatus>) => { setError(null); try { setStatus(await run()); } catch (e) { setError(message(e)); } };
  const connect = async () => {
    setError(null);
    try {
      const { url } = await store.api.googleConnect();
      window.open(url, '_blank', 'noopener');
      // The consent page finishes on the server; watch for the connection to appear.
      setWaiting(true);
      for (let tries = 0; tries < 60; tries++) {
        await new Promise((r) => setTimeout(r, 3000));
        const next = await store.api.googleStatus().catch(() => null);
        if (next) setStatus(next);
        if (next?.connected) break;
      }
    } catch (e) { setError(message(e)); }
    finally { setWaiting(false); }
  };
  const redirect = status?.redirectUri ?? `${location.origin}/api/google/callback`;
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const createCalendar = async () => {
    const name = newName.trim();
    if (!name) return;
    setCreating(true); setError(null);
    try { setStatus((await store.api.createGoogleCalendar(name)).status); setNewName(''); } catch (e) { setError(message(e)); }
    finally { setCreating(false); }
  };
  return (<>
    <Group title="Google OAuth client">
      <Row label="Redirect URI" help="Add this exactly under Authorized redirect URIs on the Web application client.">
        <code className="max-w-xs truncate rounded bg-layer-2 px-2 py-1 font-mono text-caption-sm-regular text-secondary">{redirect}</code>
        <CopyButton value={redirect} />
      </Row>
      <Field field={fields?.get('clientId')} save={save} />
      <Field field={fields?.get('clientSecret')} save={save} />
    </Group>
    {status && (
      <Group title="Connection">
        {!status.configured ? <Row label="Not ready" help="Save the client ID and secret above, then connect." />
          : !status.connected ? <Row label="Not connected" help="Opens Google in a new tab. Approve access to your calendars, so btd can show and edit them, then come back here.">
              <Button tone="primary" disabled={waiting} onClick={() => void connect()}>{waiting ? 'Waiting for Google…' : 'Connect Google Calendar'}</Button></Row>
          : <>
              <Row label={status.email ?? 'Connected'} help={status.syncedAt ? `Synced ${new Date(status.syncedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. Refreshes every 15 minutes.` : 'Syncing for the first time…'}>
                <Button onClick={() => void act(() => store.api.syncGoogle())}>Sync now</Button>
                <Button tone="quiet" onClick={async () => { if (await confirmAction({ label: 'Disconnect Google Calendar? Its events leave btd on every device.', confirm: 'Disconnect Calendar' })) void act(() => store.api.disconnectGoogle()); }}>Disconnect</Button>
              </Row>
              {status.error && <Row label="Needs attention" help={status.error} />}
              {!status.canWrite && <Row label="Read only" badge="Connect again" help="btd was connected when it could only read your calendars. Connect again and approve editing to create calendars and add or change events from btd.">
                <Button tone="primary" disabled={waiting} onClick={() => void connect()}>{waiting ? 'Waiting for Google…' : 'Allow Editing'}</Button></Row>}
            </>}
      </Group>
    )}
    {status?.connected && (
      <Group title="Reminders">
        <Row label="Notify before events" htmlFor="btd-reminder"
          help={`A notification on your Mac and iPhone before each timed event${nativeNotifications() ? '' : ', and in this browser while btd is open'}. All-day events get none.`}>
          <Select id="btd-reminder" value={status.reminderMinutes == null ? 'off' : String(status.reminderMinutes)}
            onChange={(e) => {
              const minutes = e.target.value === 'off' ? null : Number(e.target.value);
              askBrowserPermission();
              void act(async () => { const next = await store.api.setCalendarReminder(minutes); dispatchEvent(new Event('btd:reminders-changed')); return next; });
            }}>
            {REMINDER_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Row>
      </Group>
    )}
    {status?.connected && status.calendars.length > 0 && (
      <Group title="Calendars">
        {status.calendars.map((c) => (
          <Row key={c.id} label={<><ColorPicker label={`Colour of ${c.name}`} value={c.color} onChange={(color) => void act(() => store.api.setGoogleCalendarColor(c.id, color))}
              reset={{ label: "Use Google's colour", active: !c.custom, run: () => void act(() => store.api.setGoogleCalendarColor(c.id, null)) }} />{c.name}</>}
            help={[c.primary ? 'Primary calendar' : null, c.writable === false ? 'Read only in Google' : null, c.custom ? 'Your colour in btd' : null].filter(Boolean).join(' · ') || undefined}>
            <Toggle checked={c.enabled} label={`Show ${c.name}`} onChange={(v) => void act(() => store.api.setGoogleCalendar(c.id, v))} />
          </Row>
        ))}
        {status.canWrite && <Row label="New calendar" htmlFor="btd-new-calendar" help="Made in your Google account, in this time zone, and shown here at once.">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void createCalendar(); }}>
            <Input id="btd-new-calendar" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Study" maxLength={200} />
            <Button type="submit" busy={creating} disabled={!newName.trim()}>Create</Button>
          </form>
        </Row>}
      </Group>
    )}
    <Note text={error ?? fieldError} tone="error" />
    <p className="text-caption-sm-regular text-secondary">Set up the client in Google Cloud: enable the Google Calendar API, add the <code>calendar</code> scope on the consent screen (btd reads and edits your calendars),
      publish the app so access does not expire after 7 days, then create a Web application client.</p>
  </>);
}

// ── Morning brief ────────────────────────────────────────────────────────

const BRIEF_SECTIONS: { title: string; keys: string[] }[] = [
  { title: 'Schedule', keys: ['enabled', 'buildHour', 'timeZone'] },
  { title: 'Writer', keys: ['claudeToken', 'model', 'claudeBin', 'reader'] },
  { title: 'Weather', keys: ['lat', 'lon', 'userAgent'] },
  { title: 'Feeds', keys: ['freshRssUrl', 'freshRssUser', 'freshRssPassword'] },
  { title: 'Music', keys: ['spotifyClientId', 'spotifyClientSecret', 'spotifyFallbackTrack'] },
  { title: 'Failure alerts', keys: ['ntfyUrl', 'ntfyToken'] },
];

export function BriefSettings({ store }: { store: Store }) {
  const today = localDay();
  const [status, setStatus] = useState<BriefStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const polling = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadStatus = async () => {
    try {
      const value = await store.api.briefStatus(today);
      setStatus(value);
      if (polling.current) clearTimeout(polling.current);
      polling.current = value.lastBuild?.status === 'running' ? setTimeout(() => void loadStatus(), 5000) : null;
    } catch (e) { setError(message(e)); }
  };
  const { fields, save, error: fieldError } = useFields(store, 'brief', () => void loadStatus());
  useEffect(() => { void loadStatus(); return () => { if (polling.current) clearTimeout(polling.current); }; }, [store]);
  const build = status?.lastBuild;
  const failedToday = build?.status === 'failed' && build.date === today;
  const describe = !status ? 'Checking…' : status.brief ? `Today's brief is written. ${status.brief.mood_line}`
    : build?.status === 'running' ? `Writing ${build.date}: ${build.stage === 'claude' ? 'researching and writing' : build.stage}. This takes a few minutes.`
    : failedToday ? `Today's build failed at ${build!.stage}: ${build!.detail}`
    : !status.enabled ? 'Off. Turn it on below once the writer is set up.' : `Written each morning at ${status.buildHour}:00, ${status.timeZone}.`;
  const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } })();
  return (<>
    <Group>
      <Row label={failedToday ? 'Needs attention' : 'Today'} help={describe}>
        <Button tone="primary" disabled={!status?.enabled || build?.status === 'running'} onClick={async () => {
          setError(null);
          try { await store.api.buildBrief(); await loadStatus(); } catch (e) { setError(message(e)); }
        }}>{build?.status === 'running' ? 'Writing…' : "Write today's brief"}</Button>
      </Row>
    </Group>
    <Note text={error ?? fieldError} tone="error" />
    <datalist id="btd-time-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
    {fields && BRIEF_SECTIONS.map((section) => (
      <Group key={section.title} title={section.title}>{section.keys.map((key) => <Field key={key} field={fields.get(key)} save={save} />)}</Group>
    ))}
    <p className="text-caption-sm-regular text-secondary">Values marked "from server.env" come from the server's environment. Saving one here overrides it; Remove or an empty field goes back to it.</p>
  </>);
}
