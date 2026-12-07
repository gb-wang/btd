/**
 * Server settings: the owner's time zone, and Calendar (the Google OAuth client and connection). Values saved here win
 * over config/server.env; clearing one falls back to it. Secrets are write only: the page
 * says whether one is set and how it ends.
 */
import { useEffect, useState } from 'react';
import { confirmAction } from '../banners';
import { CopyButton } from '../geist';
import { ColorPicker } from '../ColorPicker';
import type { GoogleStatus, ServerField, ServerSettings } from '../../api';
import { gmailNotice } from '../mail/model';
import { NewTabArrowOutline } from '@makeplane/propel/icons';
import type { Store } from '../../store';
import { Button, Group, Input, Note, Row, Toggle, message } from './parts';
import { Select } from '../primitives';
import { askBrowserPermission, nativeNotifications } from '../../notifications';
import { CalendarFiles, SunPlace } from './CalendarFiles';

// ── One server setting ───────────────────────────────────────────────────

type Save = (values: Record<string, string | boolean | number | null>) => Promise<boolean>;
export function useFields(store: Store, group: 'google' | 'owner', changed: () => void = () => {}) {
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
  const connect = async (options: { gmail?: boolean } = {}) => {
    setError(null);
    try {
      const { url } = await store.api.googleConnect(options);
      window.open(url, '_blank', 'noopener');
      // The consent page finishes on the server; watch for the connection to appear.
      setWaiting(true);
      for (let tries = 0; tries < 60; tries++) {
        await new Promise((r) => setTimeout(r, 3000));
        const next = await store.api.googleStatus().catch(() => null);
        if (next) setStatus(next);
        if (next?.connected && (!options.gmail || (next.gmail?.granted && !next.gmail.needsReconnect))) break;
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
  const gn = status?.gmail ? gmailNotice(status.gmail) : null;
  // Card 23: linked for Gmail only is not a calendar connection.
  const calendarOn = !!status?.connected && (status.calendar?.granted ?? true);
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
          : !calendarOn ? <Row label="Not connected" help={`${status.connected ? 'Google is linked for Gmail only. ' : ''}Opens Google in a new tab. Approve access to your calendars, so btd can show and edit them, then come back here.`}>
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
    {status && (
      <Group title="Gmail">
        <Row label="Gmail" badge={status.gmail?.granted ? (status.gmail.syncing ? 'Syncing' : gn?.paused ? 'Paused' : gn?.problem ? 'Error' : status.gmail.needsReconnect ? 'Reconnect needed' : 'Connected') : 'Not connected'}
          help={status.gmail?.granted ? `${gn?.progress ? `${gn.progress}.` : `${status.gmail.syncedAt ? `Synced ${new Date(status.gmail.syncedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not synced yet'} · ${status.gmail.threads} threads.`} ${[gn?.paused, gn?.problem?.text, gn?.detail].filter(Boolean).map((t) => `${t} `).join('')}${status.gmail.needsReconnect ? 'Read only for now: reconnect to let btd archive, label and send. ' : 'btd can archive, label, trash and send; it never deletes mail for good. '}`
            : 'Adds Gmail to this Google connection: btd can read, archive, label, trash and send. It never deletes mail for good.'}>
          {gn?.problem?.link && <a className="btd-button btd-button-primary" href={gn.problem.link} target="_blank" rel="noreferrer">Open the Gmail API page</a>}
          {(!status.gmail?.granted || status.gmail.needsReconnect || gn?.problem?.reconnect) && <Button tone="primary" disabled={waiting || !status.configured} onClick={() => void connect({ gmail: true })}>{waiting ? 'Waiting for Google…' : status.gmail?.granted ? 'Reconnect Gmail' : 'Connect Gmail'}</Button>}
          {status.gmail?.granted && <a className="btd-button btd-button-secondary" href="#mail">Open Mail</a>}
        </Row>
      </Group>
    )}
    {calendarOn && (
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
    {calendarOn && status.calendars.length > 0 && (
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
    {calendarOn && <CalendarFiles store={store} status={status} />}
    <SunPlace />
    <Note text={error ?? fieldError} tone="error" />
    <p className="text-caption-sm-regular text-secondary">Set up the client in Google Cloud: enable the Google Calendar API, add the <code>calendar</code> scope on the consent screen (btd reads and edits your calendars),
      publish the app so access does not expire after 7 days, then create a Web application client.</p>
  </>);
}

// ── Time zone ────────────────────────────────────────────────────────────

/** The owner's time zone: which day is today for the calendar, MCP and reports. */
export function TimeZoneSetting({ store }: { store: Store }) {
  const { fields, save, error } = useFields(store, 'owner');
  const zones = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } })();
  return (<>
    <Note text={error} tone="error" />
    <datalist id="btd-time-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
    {fields && <Group title="Days"><Field field={fields.get('timeZone')} save={save} /></Group>}
  </>);
}
