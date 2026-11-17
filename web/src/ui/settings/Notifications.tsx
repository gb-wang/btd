/**
 * Settings › General › Notifications: work items close to their due date, and rakazo's
 * messages. The server keeps the choice for every device (`/api/v1/settings/notifications`);
 * the page schedules the due reminders with the system (web/src/ui/calendar/reminders.ts).
 * Event reminders stay with the calendar, in Settings › Calendar.
 */
import { useEffect, useState } from 'react';
import type { NotificationSettings as Settings } from '../../api';
import type { Store } from '../../store';
import { askBrowserPermission, nativeNotifications, setRakazoNotifications, watchSystemPermission, type SystemPermission } from '../../notifications';
import { Select } from '../primitives';
import { Button, Group, message, Note, Row, Toggle } from './parts';

/** Days before the due date, as the server keeps them (most first). */
const WHEN: [string, string, number[] | null][] = [
  ['off', 'Off', null], ['0', 'On the due day', [0]], ['1', 'The day before', [1]], ['1,0', 'The day before and on the due day', [1, 0]],
];
/** What this device allows, in words. */
const DEVICE: Record<SystemPermission['status'], { badge: string; help: (shell: boolean) => string }> = {
  allowed: { badge: 'On', help: () => 'btd may show notifications here.' },
  denied: { badge: 'Off', help: (shell) => shell ? 'Turned off for btd in System Settings › Notifications. Turn it on there to get them.' : 'This browser blocks btd. Allow notifications in its site settings.' },
  undecided: { badge: 'Not asked', help: (shell) => shell ? 'The system asks the first time btd notifies.' : 'Allow them to get notifications in this browser while btd is open.' },
  refused: { badge: 'Refused', help: () => 'The system will not let this build of btd notify, and does not ask. Install the btd app again from a current build.' },
  unsupported: { badge: 'None', help: () => 'This browser shows no notifications. The btd app for the Mac and iPhone does.' },
  silent: { badge: 'Update', help: () => 'This btd app is too old to say whether it may notify, and on the Mac it cannot. Install the current btd app.' },
};
const HOURS = [6, 7, 8, 9, 10, 12, 14, 17, 18, 20];
const hourLabel = (hour: number) => new Date(2026, 0, 1, hour).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function NotificationSettings({ store }: { store: Store }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { store.api.notificationSettings().then(setSettings).catch((e) => setError(message(e))); }, [store]);
  const [device, setDevice] = useState<SystemPermission | null>(null);
  useEffect(() => watchSystemPermission(setDevice), []);
  const change = async (patch: Partial<Settings>) => {
    setError(null);
    askBrowserPermission();
    try {
      const next = await store.api.setNotificationSettings(patch);
      setSettings(next);
      setRakazoNotifications(next.rakazo);
      dispatchEvent(new Event('btd:reminders-changed'));
    } catch (e) { setError(message(e)); }
  };
  const where = nativeNotifications() ? 'on your Mac and iPhone' : 'on your Mac and iPhone, and in this browser while btd is open';
  const when = settings ? (settings.due ? settings.due.days.join(',') : 'off') : '';
  const hour = settings?.due?.hour ?? 9;
  const shell = nativeNotifications();
  return <>
    <Group title="This device">
      <Row label="Notifications" badge={device ? DEVICE[device.status].badge : null}
        help={device ? DEVICE[device.status].help(shell) + (device.error ? ` (${device.error})` : '') : 'Checking…'}>
        {!shell && device?.status === 'undecided' && <Button onClick={() => { askBrowserPermission(); setTimeout(() => watchSystemPermission(setDevice), 1500); }}>Allow</Button>}
      </Row>
    </Group>
    <Group title="Work items">
      <Row label="Notify before a work item is due" htmlFor="btd-due-when"
        help={`For each open work item with a due date, a notification ${where}. Done and cancelled items get none.`}>
        <Select id="btd-due-when" disabled={!settings} value={when}
          onChange={(e) => { const days = WHEN.find(([value]) => value === e.target.value)?.[2] ?? null; void change({ due: days ? { days, hour } : null }); }}>
          {!settings && <option value="">Loading</option>}
          {WHEN.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </Row>
      {settings?.due && <Row label="At" htmlFor="btd-due-hour" help="Due dates are whole days, so the notification comes at this time of day.">
        <Select id="btd-due-hour" value={String(hour)} onChange={(e) => void change({ due: { days: settings.due!.days, hour: Number(e.target.value) } })}>
          {(HOURS.includes(hour) ? HOURS : [...HOURS, hour].sort((a, b) => a - b)).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
        </Select>
      </Row>}
    </Group>
    <Group title="Agents">
      <Row label="Notify about rakazo's messages"
        help={`Bot replies and messages in other chats, ${where}. Rakazo leaves out the chat you are reading and snoozed chats. On the iPhone they arrive while btd is open or just put away.`}>
        <Toggle checked={settings?.rakazo ?? true} disabled={!settings} label="Notify about rakazo's messages" onChange={(rakazo) => void change({ rakazo })} />
      </Row>
    </Group>
    <Note text={error} tone="error" />
  </>;
}
