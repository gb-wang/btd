/**
 * Server settings pages: Calendar (the Google OAuth client and the
 * connection) and Morning brief. Values saved here win over the server's
 * config/server.env; clearing one falls back to the environment. Secrets are
 * write only: the page says whether one is set and how it ends.
 */
import type { BriefStatus, GoogleStatus, ServerField, ServerSettings } from '../api';
import { keyOf } from '../tasks';
import { el, mount } from '../dom';
import type { Store } from '../store';

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** One surface of rows, with an optional heading and an action beside it. */
export function settingGroup(title: string | null, rows: Node[], action: Node | null = null): HTMLElement {
  return el('section', { class: 'btd-setting-group' }, [
    title || action ? el('div', { class: 'btd-setting-group-head' }, [title ? el('h3', { text: title }) : null, el('div', { class: 'btd-header-spacer' }), action]) : null,
    el('div', { class: 'btd-setting-rows btd-surface' }, rows),
  ]);
}

/** A label and its help on the left, the control on the right. */
export function settingRow(label: string, help: string | null, control: Node | null, options: { badge?: string | null; wide?: boolean; id?: string } = {}): HTMLElement {
  return el('div', { class: `btd-setting${options.wide ? ' is-wide' : ''}` }, [
    el('div', { class: 'btd-setting-text' }, [
      el(options.id ? 'label' : 'span', { class: 'btd-setting-label', for: options.id ?? null }, [label, options.badge ? el('span', { class: 'btd-setting-badge', text: options.badge }) : null]),
      // `code` in help text renders as code.
      help ? el('p', { class: 'btd-setting-help' }, help.split('`').map((part, i) => i % 2 ? el('code', { text: part }) : part)) : null,
    ]),
    control ? el('div', { class: 'btd-setting-control' }, [control]) : null,
  ]);
}

/** A toggle switch on a native checkbox, so keyboard and screen readers work unchanged. */
export function toggle(checked: boolean, label: string, onChange: (value: boolean) => void): HTMLInputElement {
  const input = el('input', { type: 'checkbox', role: 'switch', class: 'btd-switch', 'aria-label': label, checked }) as HTMLInputElement;
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

/** Saves one server settings group a field at a time and shows where each value comes from. */
class FieldForm {
  fields = new Map<string, ServerField>();
  constructor(readonly store: Store, readonly group: 'google' | 'brief', readonly status: HTMLElement, readonly changed: () => void = () => {}) {}
  load(settings: ServerSettings) { this.fields = new Map(settings.fields.map((f) => [f.key, f])); }
  private async save(values: Record<string, string | boolean | number | null>, note: HTMLElement) {
    note.textContent = 'Saving…'; note.className = 'btd-setting-note';
    try {
      this.load(await this.store.api.setServerSettings(this.group, values));
      note.textContent = 'Saved'; note.className = 'btd-setting-note is-ok';
      this.changed();
      setTimeout(() => { if (note.textContent === 'Saved') note.textContent = ''; }, 2400);
      return true;
    } catch (error) { note.textContent = message(error); note.className = 'btd-setting-note is-error'; return false; }
  }
  private badge(field: ServerField) { return field.source === 'server' ? 'from server.env' : null; }

  row(key: string): HTMLElement {
    const field = this.fields.get(key);
    if (!field) return el('div');
    const id = `btd-${this.group}-${key}`;
    const note = el('span', { class: 'btd-setting-note', 'aria-live': 'polite' });
    let control: HTMLElement;
    if (field.type === 'toggle') {
      control = el('div', { class: 'btd-setting-inline' }, [note, toggle(field.value === '1' || field.value === 'true', field.label, (value) => void this.save({ [key]: value }, note))]);
      return settingRow(field.label, field.help || null, control, { badge: this.badge(field) });
    }
    if (field.type === 'secret') {
      const input = el('input', { id, class: 'btd-input btd-setting-input', type: 'password', autocomplete: 'off', spellcheck: 'false',
        placeholder: field.preview ? `Set · ends ${field.preview.slice(1)}` : field.placeholder ?? 'Not set' }) as HTMLInputElement;
      const save = el('button', { class: 'btd-button', type: 'button', text: 'Save' }) as HTMLButtonElement;
      const clear = el('button', { class: 'btd-button is-quiet', type: 'button', text: 'Remove', hidden: field.source !== 'settings' }) as HTMLButtonElement;
      const commit = async () => {
        if (!input.value.trim()) return;
        if (await this.save({ [key]: input.value.trim() }, note)) { input.value = ''; this.refresh(key, input, clear); }
      };
      save.addEventListener('click', () => void commit());
      input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); void commit(); } });
      clear.addEventListener('click', async () => { if (await this.save({ [key]: null }, note)) this.refresh(key, input, clear); });
      control = el('div', { class: 'btd-setting-inline' }, [note, input, save, clear]);
      return settingRow(field.label, field.help || null, control, { badge: this.badge(field), id });
    }
    const input = field.type === 'textarea'
      ? el('textarea', { id, class: 'btd-input btd-setting-textarea', rows: '3', placeholder: field.placeholder ?? '' }) as HTMLTextAreaElement
      : el('input', { id, class: `btd-input btd-setting-input${field.type === 'number' ? ' is-short' : ''}`, type: field.type === 'number' ? 'number' : 'text',
        min: field.type === 'number' ? '0' : null, max: field.type === 'number' ? '23' : null, spellcheck: 'false', placeholder: field.placeholder ?? '',
        list: field.type === 'zone' ? 'btd-time-zones' : null }) as HTMLInputElement;
    input.value = field.value ?? '';
    // Saves when the field is left, only if it changed.
    input.addEventListener('change', () => void this.save({ [key]: input.value.trim() || null }, note));
    control = el('div', { class: 'btd-setting-inline' }, [note, input]);
    return settingRow(field.label, field.help || null, control, { badge: this.badge(field), id, wide: field.type === 'textarea' });
  }
  private refresh(key: string, input: HTMLInputElement, clear: HTMLButtonElement) {
    const field = this.fields.get(key)!;
    input.placeholder = field.preview ? `Set · ends ${field.preview.slice(1)}` : field.placeholder ?? 'Not set';
    clear.hidden = field.source !== 'settings';
  }
}

function zones(): HTMLElement {
  const list = el('datalist', { id: 'btd-time-zones' });
  try { for (const zone of Intl.supportedValuesOf('timeZone')) list.append(el('option', { value: zone })); } catch {}
  return list;
}

// ── Calendar ───────────────────────────────────────────────────────────────

export function calendarPage(store: Store): HTMLElement {
  const root = el('div', { class: 'btd-settings-stack' }, [el('p', { class: 'btd-muted', text: 'Loading…' })]);
  const error = el('p', { class: 'btd-error', hidden: true });
  const form = new FieldForm(store, 'google', error, () => void refreshConnection());
  const connection = el('div');
  let status: GoogleStatus | null = null, waiting: ReturnType<typeof setInterval> | null = null;

  const copy = (value: string) => {
    const button = el('button', { class: 'btd-button is-quiet', type: 'button', text: 'Copy' });
    button.addEventListener('click', async () => { try { await navigator.clipboard.writeText(value); button.textContent = 'Copied'; } catch {} });
    return el('div', { class: 'btd-setting-inline' }, [el('code', { class: 'btd-setting-code', text: value }), button]);
  };
  const act = async (run: () => Promise<GoogleStatus>) => {
    error.hidden = true;
    try { status = await run(); drawConnection(); } catch (e) { error.textContent = message(e); error.hidden = false; }
  };
  function drawConnection() {
    if (!status) return;
    const rows: Node[] = [];
    if (!status.configured) {
      rows.push(settingRow('Not ready', 'Save the client ID and secret above, then connect.', null));
    } else if (!status.connected) {
      const connect = el('button', { class: 'btd-button is-primary', type: 'button', text: waiting ? 'Waiting for Google…' : 'Connect Google Calendar', disabled: !!waiting });
      connect.addEventListener('click', async () => {
        error.hidden = true;
        try {
          const { url } = await store.api.googleConnect();
          window.open(url, '_blank', 'noopener');
          // The consent page finishes on the server; watch for the connection to appear.
          let tries = 0;
          waiting = setInterval(async () => {
            tries++;
            const next = await store.api.googleStatus().catch(() => null);
            if (next?.connected || tries > 60 || !root.isConnected) { if (waiting) clearInterval(waiting); waiting = null; if (next) status = next; drawConnection(); }
          }, 3000);
          drawConnection();
        } catch (e) { error.textContent = message(e); error.hidden = false; }
      });
      rows.push(settingRow('Not connected', 'Opens Google in a new tab. Approve read-only access, then come back here.', connect));
    } else {
      rows.push(settingRow(status.email ?? 'Connected', status.syncedAt ? `Synced ${new Date(status.syncedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. Refreshes every 15 minutes.` : 'Syncing for the first time…',
        el('div', { class: 'btd-setting-inline' }, [
          el('button', { class: 'btd-button', type: 'button', text: 'Sync now', onclick: () => void act(() => store.api.syncGoogle()) }),
          el('button', { class: 'btd-button is-quiet', type: 'button', text: 'Disconnect', onclick: () => {
            if (confirm('Disconnect Google Calendar? Its events leave btd on every device.')) void act(() => store.api.disconnectGoogle());
          } }),
        ])));
      if (status.error) rows.push(settingRow('Needs attention', status.error, null));
    }
    const groups = [settingGroup('Connection', rows)];
    if (status.connected && status.calendars.length) {
      groups.push(settingGroup('Calendars', status.calendars.map((calendar) => settingRow(calendar.name, calendar.primary ? 'Primary calendar' : null,
        toggle(calendar.enabled, `Show ${calendar.name}`, (value) => void act(() => store.api.setGoogleCalendar(calendar.id, value))),
        { badge: null })).map((row, index) => { row.querySelector('.btd-setting-label')?.prepend(el('span', { class: 'btd-calendar-dot', style: `background:${status!.calendars[index]!.color}` })); return row; })));
    }
    mount(connection, ...groups);
  }
  async function refreshConnection() { status = await store.api.googleStatus().catch(() => status); drawConnection(); }

  void Promise.all([store.api.serverSettings('google'), store.api.googleStatus()]).then(([settings, google]) => {
    form.load(settings); status = google;
    const redirect = google.redirectUri ?? `${location.origin}/api/google/callback`;
    mount(root,
      settingGroup('Google OAuth client', [
        settingRow('Redirect URI', 'Add this exactly under Authorized redirect URIs on the Web application client.', copy(redirect)),
        form.row('clientId'),
        form.row('clientSecret'),
      ]),
      connection,
      error,
      el('p', { class: 'btd-setting-foot' }, ['Set up the client in Google Cloud: enable the Google Calendar API, add the ', el('code', { text: 'calendar.readonly' }),
        ' scope on the consent screen, publish the app so access does not expire after 7 days, then create a Web application client.']),
    );
    drawConnection();
  }).catch((e) => mount(root, el('p', { class: 'btd-error', text: message(e) })));
  return root;
}

// ── Morning brief ──────────────────────────────────────────────────────────

const BRIEF_SECTIONS: { title: string; help?: string; keys: string[] }[] = [
  { title: 'Schedule', keys: ['enabled', 'buildHour', 'timeZone'] },
  { title: 'Writer', help: 'The brief is researched and written by the Claude Code CLI on the server.', keys: ['claudeToken', 'model', 'claudeBin', 'reader'] },
  { title: 'Weather', keys: ['lat', 'lon', 'userAgent'] },
  { title: 'Feeds', keys: ['freshRssUrl', 'freshRssUser', 'freshRssPassword'] },
  { title: 'Music', keys: ['spotifyClientId', 'spotifyClientSecret', 'spotifyFallbackTrack'] },
  { title: 'Failure alerts', keys: ['ntfyUrl', 'ntfyToken'] },
];

export function briefPage(store: Store): HTMLElement {
  const root = el('div', { class: 'btd-settings-stack' }, [el('p', { class: 'btd-muted', text: 'Loading…' })]);
  const error = el('p', { class: 'btd-error', hidden: true });
  const today = keyOf(new Date());
  const state = el('div');
  let polling: ReturnType<typeof setTimeout> | null = null;
  const form = new FieldForm(store, 'brief', error, () => void loadStatus());

  const describe = (status: BriefStatus) => {
    const build = status.lastBuild;
    if (status.brief) return `Today's brief is written. ${status.brief.mood_line}`;
    if (build?.status === 'running') return `Writing ${build.date}: ${build.stage === 'claude' ? 'researching and writing' : build.stage}. This takes a few minutes.`;
    if (build?.status === 'failed' && build.date === today) return `Today's build failed at ${build.stage}: ${build.detail}`;
    if (!status.enabled) return 'Off. Turn it on below once the writer is set up.';
    return `Written each morning at ${status.buildHour}:00, ${status.timeZone}.`;
  };
  async function loadStatus() {
    try {
      const status = await store.api.briefStatus(today);
      const write = el('button', { class: 'btd-button is-primary', type: 'button', text: status.lastBuild?.status === 'running' ? 'Writing…' : "Write today's brief",
        disabled: !status.enabled || status.lastBuild?.status === 'running' });
      write.addEventListener('click', async () => {
        error.hidden = true;
        try { await store.api.buildBrief(); await loadStatus(); } catch (e) { error.textContent = message(e); error.hidden = false; }
      });
      mount(state, settingGroup(null, [settingRow(status.lastBuild?.status === 'failed' && status.lastBuild.date === today ? 'Needs attention' : 'Today', describe(status), write)]));
      if (polling) clearTimeout(polling);
      polling = status.lastBuild?.status === 'running' && root.isConnected ? setTimeout(() => void loadStatus(), 5000) : null;
    } catch (e) { mount(state, el('p', { class: 'btd-error', text: message(e) })); }
  }

  void store.api.serverSettings('brief').then((settings) => {
    form.load(settings);
    mount(root, state, error, zones(), ...BRIEF_SECTIONS.map((section) => settingGroup(section.title, section.keys.map((key) => form.row(key)))),
      el('p', { class: 'btd-setting-foot', text: 'Values marked "from server.env" come from the server\'s environment. Saving one here overrides it; Remove or an empty field goes back to it.' }));
    void loadStatus();
  }).catch((e) => mount(root, el('p', { class: 'btd-error', text: message(e) })));
  return root;
}
