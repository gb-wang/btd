/**
 * System notifications: event reminders, work items close to due, and rakazo's messages.
 *
 * In btd's Mac and iOS shells the page asks the shell with btd-shell://notify links
 * (shell/src-tauri/src/notify.rs), which posts them through the system's notification centre.
 * Reminders are handed over ahead of time, so they arrive even when the page is asleep or the
 * iPhone app is in the background. A click opens btd at the notification's route and fires
 * `btd:notification-click` with its id. In a plain browser the page uses the web's own
 * Notification API while it is open, if the browser allows it.
 */
export type Note = { id: string; title: string; body: string; hash?: string };
export type Reminder = Note & { at: number };

export const nativeNotifications = () => typeof window !== 'undefined' && !!window.btdShell?.notifications;

/**
 * Sends a btd-shell:// link. One link at a time: a second navigation in the same moment can
 * replace the first. A link whose `latest` prefix is already waiting replaces it, since only the
 * newest of those matters.
 */
const queue: string[] = [];
let sending = false;
export function shellLink(url: string, latest?: string) {
  if (latest) { const i = queue.findIndex((u) => u.startsWith(latest)); if (i >= 0) queue.splice(i, 1); }
  queue.push(url);
  pump();
}
function send(kind: 'show' | 'schedule' | 'status', value: unknown) {
  shellLink(`btd-shell://notify?${kind}=${encodeURIComponent(JSON.stringify(value))}`, kind === 'schedule' ? 'btd-shell://notify?schedule=' : undefined);
}
function pump() {
  if (sending) return;
  const next = queue.shift();
  if (!next) return;
  sending = true;
  location.href = next;
  setTimeout(() => { sending = false; pump(); }, 80);
}

function clicked(note: Note) {
  if (note.hash && location.hash !== note.hash) location.hash = note.hash;
  window.dispatchEvent(new CustomEvent('btd:notification-click', { detail: { id: note.id } }));
}
function browserShow(note: Note) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const shown = new Notification(note.title, { body: note.body, tag: note.id });
    shown.onclick = () => { window.focus(); clicked(note); shown.close(); };
  } catch { /* Some browsers only notify from a service worker. */ }
}

/** Shows a notification now. */
export function showNotification(note: Note) {
  if (nativeNotifications()) send('show', note); else browserShow(note);
}

const timers: ReturnType<typeof setTimeout>[] = [];
/** Replaces every scheduled reminder with these. */
export function scheduleReminders(reminders: Reminder[]) {
  if (nativeNotifications()) { send('schedule', reminders); return; }
  for (const t of timers.splice(0)) clearTimeout(t);
  const now = Date.now();
  // A browser timer only fires while the tab is open; a day ahead is plenty.
  for (const r of reminders) if (r.at > now && r.at - now < 86_400_000) timers.push(setTimeout(() => browserShow(r), r.at - now));
}

/**
 * Whether this device may notify, as `listener` hears it: now, and again when the owner answers
 * the system's prompt. The shells answer `btd:notification-status`; "refused" means the system
 * would not even ask, as it does for a build signed under the wrong identifier. A shell from
 * before November 17, 2026 never answers, which shows as "silent" after a few seconds.
 */
export type SystemPermission = { status: 'allowed' | 'denied' | 'undecided' | 'refused' | 'unsupported' | 'silent'; error: string | null };
export function watchSystemPermission(listener: (permission: SystemPermission) => void): () => void {
  if (!nativeNotifications()) {
    const status = typeof Notification === 'undefined' ? 'unsupported'
      : Notification.permission === 'granted' ? 'allowed' : Notification.permission === 'denied' ? 'denied' : 'undecided';
    listener({ status, error: null });
    return () => {};
  }
  let answered = false;
  const heard = (event: Event) => { answered = true; listener((event as CustomEvent<SystemPermission>).detail); };
  addEventListener('btd:notification-status', heard);
  const silent = setTimeout(() => { if (!answered) listener({ status: 'silent', error: null }); }, 4000);
  send('status', 1);
  return () => { clearTimeout(silent); removeEventListener('btd:notification-status', heard); };
}

// Settings › General › Notifications can mute rakazo's messages; on until the setting is known.
let rakazoOn = true;
export function setRakazoNotifications(on: boolean) { rakazoOn = on; }
export const rakazoNotificationsOn = () => rakazoOn;

/** Asks the browser once, from a click; the shells ask the system themselves. */
export function askBrowserPermission() {
  if (!nativeNotifications() && typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission();
}
