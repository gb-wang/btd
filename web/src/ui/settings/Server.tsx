/**
 * Server settings: day reports and the Daily Brief (both written by redar on rakazo; btd shows
 * their status and makes redar's token), and Calendar (the Google OAuth client and connection). Values saved here win
 * over config/server.env; clearing one falls back to it. Secrets are write only: the page
 * says whether one is set and how it ends.
 */
import { useEffect, useState } from 'react';
import { confirmAction } from '../banners';
import { CopyButton } from '../geist';
import { ColorPicker } from '../ColorPicker';
import type { BriefStatus, GoogleStatus, RedarStatus, ServerField, ServerSettings } from '../../api';
import { NewTabArrowOutline } from '@makeplane/propel/icons';
import type { Store } from '../../store';
import { Button, Group, Input, Note, Row, Toggle, message } from './parts';
import { Select } from '../primitives';
import { askBrowserPermission, nativeNotifications } from '../../notifications';
import { CalendarFiles, SunPlace } from './CalendarFiles';

// ── One server setting ───────────────────────────────────────────────────

type Save = (values: Record<string, string | boolean | number | null>) => Promise<boolean>;
export function useFields(store: Store, group: 'google' | 'brief' | 'redar' | 'rakazo', changed: () => void = () => {}) {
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

// ── Day reports ──────────────────────────────────────────────────────────

/** What redar's token may do: read a day's facts, post the brief's weather and link its pages. Nothing else. */
const REDAR_SCOPES = ['screentime:read', 'brief:write', 'pages:write'];

const longDay = (date: string) => new Date(date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const pageLink = 'btd-button btd-button-secondary';
/** How long after a request the page keeps looking for redar's pages. */
const WRITING_MS = 20 * 60_000;

/**
 * Yesterday's report and today's brief in one place: open each in btd's viewer, or ask redar to
 * write both now. btd only sends the request (server/src/redar.ts); the pages show up here when
 * redar has published and linked them. `version` changes when the webhook settings do.
 */
export function RedarPages({ store, version = 0 }: { store: Store; version?: number }) {
  const [redar, setRedar] = useState<RedarStatus | null>(null);
  const [report, setReport] = useState<string | null | undefined>(undefined);
  const [brief, setBrief] = useState<BriefStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pages = (status: RedarStatus) => Promise.all([
    // A day with nothing recorded has no report and no page.
    store.api.screenTimeReport(status.reportDate).then((r) => r.page ?? null, () => null).then(setReport),
    store.api.briefStatus(status.briefDate).then(setBrief),
  ]);
  const load = () => store.api.redarStatus().then((status) => { setRedar(status); return pages(status); }).catch((e) => setError(message(e)));
  useEffect(() => { void load(); }, [store, version]);
  const askedAt = redar?.asked ? Date.parse(redar.asked.at) : 0;
  const writing = !!redar?.asked && Date.now() - askedAt < WRITING_MS && !(report && brief?.page);
  // While redar writes, look again every 20 seconds; the pages arrive on their own.
  useEffect(() => {
    if (!writing) return;
    const timer = setInterval(() => void load(), 20_000);
    return () => clearInterval(timer);
  }, [writing, store]);
  const ask = async () => {
    setBusy(true); setError(null);
    try { setRedar(await store.api.askRedar()); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  const noBrief = brief?.latest ? `Not here yet. The last brief was for ${longDay(brief.latest.date)}.` : 'Not here yet.';
  return (<>
    <Group title="Written by redar">
      <Row label="Day report" help={!redar || report === undefined ? 'Checking…' : `${longDay(redar.reportDate)}. ${report ? 'Published.' : 'Not published yet.'}`}>
        {report && <a href={report} target="_blank" rel="noopener noreferrer" className={pageLink}><NewTabArrowOutline className="size-3.5" />Open report</a>}
      </Row>
      <Row label="Daily Brief" help={!redar || !brief ? 'Checking…' : `${longDay(redar.briefDate)}. ${brief.brief?.mood_line ?? noBrief}`}>
        {brief?.page && <a href={brief.page} target="_blank" rel="noopener noreferrer" className={pageLink}><NewTabArrowOutline className="size-3.5" />Open brief</a>}
      </Row>
      <Row label="Write them now" help={!redar ? 'Checking…'
        : !redar.configured ? 'Add redar\'s webhook under Day reports › Redar\'s access, and btd can ask redar to write both.'
        : writing ? `Asked at ${new Date(askedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}. Redar is writing; each page appears here once it is published, usually within a few minutes.`
        : 'Asks redar to write yesterday\'s report and today\'s brief now. btd writes nothing itself.'}>
        <Button tone="primary" busy={busy} disabled={!redar?.configured} onClick={() => void ask()}>Generate both</Button>
      </Row>
    </Group>
    <Note text={error} tone="error" />
  </>);
}

export function DayReports({ store }: { store: Store }) {
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const { fields, save, error: fieldError } = useFields(store, 'redar', () => setVersion((v) => v + 1));
  return (<>
    <RedarPages store={store} version={version} />
    <Group title="What btd computes">
      <Row label="The numbers" help="The score, periods, badges and notes in btd's own report come from the recorded day. No AI runs on this server; redar's page is its own reading of the same facts. Any day's report in btd links to redar's page in its header." />
    </Group>
    <Group title="Redar's access">
      <Row wide label="Access token" help="Redar reads a finished day's facts, posts the Daily Brief's weather and links its pages with this token. It cannot change tasks, settings or recorded time. The token is shown once; give it to redar in rakazo, and revoke it under Access & API.">
        {token
          ? <><code className="min-w-0 flex-1 truncate rounded bg-layer-2 px-2 py-1 font-mono text-caption-sm-regular text-primary">{token}</code><CopyButton value={token} label="Copy token" /></>
          : <Button disabled={busy} onClick={async () => {
              setBusy(true); setError(null);
              try { setToken((await store.api.createToken({ name: 'redar (rakazo)', scopes: REDAR_SCOPES, expiresInDays: null })).token); }
              catch (e) { setError(message(e)); } finally { setBusy(false); }
            }}>{busy ? 'Creating…' : 'Create a token for redar'}</Button>}
      </Row>
      <Field field={fields?.get('webhook')} save={save} />
      <Field field={fields?.get('webhookKey')} save={save} />
    </Group>
    <Note text={error ?? fieldError} tone="error" />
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
          help={`A notification on your Mac and iPhone before each timed event${nativeNotifications() ? '' : ', and in this browser while btd is open'}. All-day events get none. With Google's reminders, each event reminds as Google has it set, as many times as it has; change them in the event. Snooze or dismiss them from the calendar's Reminders menu.`}>
          <Select id="btd-reminder" value={status.reminderSource === 'google' ? 'google' : status.reminderMinutes == null ? 'off' : String(status.reminderMinutes)}
            onChange={(e) => {
              const minutes = e.target.value === 'off' ? null : e.target.value === 'google' ? 'google' as const : Number(e.target.value);
              askBrowserPermission();
              void act(async () => { const next = await store.api.setCalendarReminder(minutes); dispatchEvent(new Event('btd:reminders-changed')); return next; });
            }}>
            <option value="google">Each event's Google reminders</option>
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
    {status?.connected && <CalendarFiles store={store} status={status} />}
    <SunPlace />
    <Note text={error ?? fieldError} tone="error" />
    <p className="text-caption-sm-regular text-secondary">Set up the client in Google Cloud: enable the Google Calendar API, add the <code>calendar</code> scope on the consent screen (btd reads and edits your calendars),
      publish the app so access does not expire after 7 days, then create a Web application client.</p>
  </>);
}

// ── Daily Brief ──────────────────────────────────────────────────────────

export function BriefSettings({ store }: { store: Store }) {
  const [version, setVersion] = useState(0);
  const { fields, save, error } = useFields(store, 'brief', () => setVersion((v) => v + 1));
  const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } })();
  return (<>
    {/* The time zone decides which day is today, so the pages are read again when it changes. */}
    <RedarPages store={store} version={version} />
    <Group title="In the calendar">
      <Row label="Weather and pages" help="Each day shows the brief's weather, and the selected day links to its brief and its report. Redar uses the token under Day reports." />
    </Group>
    <Note text={error} tone="error" />
    <datalist id="btd-time-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
    {fields && <Group title="Days"><Field field={fields.get('timeZone')} save={save} /></Group>}
  </>);
}
