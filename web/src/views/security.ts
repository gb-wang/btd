/**
 * Security & API: access tokens for apps and scripts, and the Anthropic or
 * OpenRouter key for daily AI reports.
 *
 * Passwords only sign in here, in the browser. Every other client (the Mac
 * and iPhone apps, Raycast, a script) uses an access token made on this page.
 * A token's secret is shown once, right after it is created.
 */
import type { AccessToken, AiKeyStatus, AiProvider, BackfillJob } from '../api';
import { keyOf } from '../tasks';
import { el, mount, panel } from '../dom';
import { settingGroup, settingRow } from './serversettings';
import type { Store } from '../store';

const EXPIRY: { label: string; value: 30 | 90 | 365 | null }[] = [
  { label: '30 days', value: 30 }, { label: '90 days', value: 90 }, { label: '1 year', value: 365 }, { label: 'Never', value: null },
];
const date = (value: string | null) => value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function securityView(store: Store): HTMLElement {
  const root = el('div', { class: 'btd-settings-stack' });
  root.append(tokensPanel(store), aiPanel(store));
  return root;
}

export function tokensPanel(store: Store): HTMLElement {
  const list = el('div', { class: 'btd-panel-body' }, [el('div', { class: 'btd-muted has-padding', text: 'Loading tokens…' })]);
  const created = el('div', { class: 'btd-token-created', hidden: true });
  const { root, header } = panel('Access tokens');
  const count = el('span', { class: 'btd-panel-count' });
  header.insertBefore(count, header.children[1] ?? null);

  async function load() {
    try {
      const tokens = await store.api.tokens();
      count.textContent = String(tokens.length);
      mount(list, ...tokens.map((token) => tokenRow(token)));
    } catch (error) { mount(list, el('div', { class: 'btd-empty', text: message(error) })); }
  }
  function tokenRow(token: AccessToken) {
    const revoke = el('button', { class: 'btd-button', type: 'button', text: token.current ? 'Sign out' : 'Revoke' }) as HTMLButtonElement;
    revoke.addEventListener('click', async () => {
      if (!confirm(token.current ? 'Revoke this browser session and sign out?' : `Revoke "${token.name}"? Apps using it stop syncing.`)) return;
      revoke.disabled = true;
      try { await store.api.revokeToken(token.id); if (token.current) await store.signOut(); else await load(); }
      catch (error) { revoke.disabled = false; alert(message(error)); }
    });
    const all = token.scopes.length >= 12;
    return el('div', { class: 'btd-token-row' }, [
      el('div', { class: 'btd-token-main' }, [
        el('div', {}, [el('strong', { text: token.name }), token.current ? el('span', { class: 'btd-token-badge', text: 'This browser' }) : null,
          token.kind === 'session' ? el('span', { class: 'btd-token-badge is-quiet', text: 'Web session' }) : null]),
        el('div', { class: 'btd-muted', text: `${token.preview} · created ${date(token.createdAt)} · last used ${token.lastUsedAt ? date(token.lastUsedAt) : 'never'} · ${token.expiresAt ? 'expires ' + date(token.expiresAt) : 'never expires'}` }),
        el('div', { class: 'btd-token-scopes' }, all ? [el('code', { text: 'all scopes' })] : token.scopes.map((s) => el('code', { text: s }))),
      ]),
      revoke,
    ]);
  }

  // Create form.
  const name = el('input', { class: 'btd-input', type: 'text', placeholder: 'Token name, e.g. "MacBook Air", "iPhone", "Raycast"', maxlength: '80' }) as HTMLInputElement;
  const scopesBox = el('div', { class: 'btd-scope-grid' });
  const expiry = el('select', { class: 'btd-input' }, EXPIRY.map((e) => el('option', { value: String(e.value), text: e.label }))) as HTMLSelectElement;
  expiry.value = '365';
  const error = el('p', { class: 'btd-error', style: 'display:none' });
  const submit = el('button', { class: 'btd-button is-primary', type: 'submit', text: 'Create token' }) as HTMLButtonElement;
  const presets = el('div', { class: 'btd-row' }, [
    el('span', { class: 'btd-muted', text: 'Presets' }),
    preset('Mac or iPhone app', null), preset('Read only', (s) => s.endsWith(':read')), preset('Tasks only', (s) => s.startsWith('tasks:')),
  ]);
  function preset(label: string, pick: ((scope: string) => boolean) | null) {
    return el('button', { class: 'btd-button is-quiet', type: 'button', text: label, onclick: () => {
      for (const box of scopesBox.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) box.checked = pick ? pick(box.value) : true;
    } });
  }
  void store.api.tokenScopes().then((scopes) => mount(scopesBox, ...scopes.map((scope) => el('label', { class: 'btd-scope' }, [
    el('input', { type: 'checkbox', value: scope.name, checked: true }),
    el('span', {}, [el('code', { text: scope.name }), el('span', { class: 'btd-muted', text: scope.description })]),
  ])))).catch((e) => mount(scopesBox, el('div', { class: 'btd-error', text: message(e) })));

  const form = el('form', { class: 'btd-token-form', onsubmit: async (event: Event) => {
    event.preventDefault();
    error.style.display = 'none';
    const scopes = [...scopesBox.querySelectorAll<HTMLInputElement>('input:checked')].map((box) => box.value);
    if (!name.value.trim() || !scopes.length) { error.textContent = 'Name the token and choose at least one scope.'; error.style.display = 'block'; return; }
    submit.disabled = true;
    try {
      const token = await store.api.createToken({ name: name.value.trim(), scopes, expiresInDays: expiry.value === 'null' ? null : Number(expiry.value) as 30 | 90 | 365 });
      name.value = '';
      showCreated(token.name, token.token);
      await load();
    } catch (e) { error.textContent = message(e); error.style.display = 'block'; }
    finally { submit.disabled = false; }
  } }, [
    el('h3', { class: 'btd-subhead', text: 'Create access token' }),
    name, presets, scopesBox,
    el('div', { class: 'btd-row' }, [el('span', { class: 'btd-muted', text: 'Expires' }), expiry, el('div', { class: 'btd-header-spacer' }), submit]),
    error,
  ]);

  function showCreated(label: string, secret: string) {
    const value = el('input', { class: 'btd-input btd-token-secret', type: 'text', readonly: true, value: secret }) as HTMLInputElement;
    const copy = el('button', { class: 'btd-button', type: 'button', text: 'Copy' });
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(secret); copy.textContent = 'Copied'; } catch { value.select(); }
    });
    mount(created,
      el('strong', { text: `"${label}" is ready. Copy it now: it is not shown again.` }),
      el('div', { class: 'btd-row' }, [value, copy]),
      el('p', { class: 'btd-muted', text: `On the Mac or iPhone: Settings → Sign in, enter ${location.origin} and paste this token. Scripts send it as Authorization: Bearer <token>.` }),
      el('button', { class: 'btd-button is-quiet', type: 'button', text: 'Done', onclick: () => { created.hidden = true; mount(created); } }),
    );
    created.hidden = false;
    value.select();
  }

  root.append(list, el('div', { class: 'btd-panel-body has-padding' }, [created, form]));
  void load();
  return root;
}

export function aiPanel(store: Store): HTMLElement {
  const root = el('div', { class: 'btd-settings-stack' });
  const status = el('span', { text: 'Checking…' });
  const PROVIDERS: Record<AiProvider, { label: string; placeholder: string; site: string }> = {
    anthropic: { label: 'Anthropic', placeholder: 'sk-ant-…', site: 'console.anthropic.com' },
    openrouter: { label: 'OpenRouter', placeholder: 'sk-or-v1-…', site: 'openrouter.ai/keys' },
  };
  const provider = el('select', { class: 'btd-input', 'aria-label': 'Provider' },
    (Object.keys(PROVIDERS) as AiProvider[]).map((p) => el('option', { value: p, text: PROVIDERS[p].label }))) as HTMLSelectElement;
  const key = el('input', { class: 'btd-input', type: 'password', placeholder: 'sk-ant-…', autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
  const where = el('span', { class: 'btd-muted' });
  const choose = (value: AiProvider) => { provider.value = value; key.placeholder = PROVIDERS[value].placeholder; where.textContent = 'Get a key at ' + PROVIDERS[value].site + '.'; };
  provider.addEventListener('change', () => choose(provider.value as AiProvider));
  // A pasted key picks its own provider when the prefix says which.
  key.addEventListener('input', () => { if (key.value.startsWith('sk-or-')) choose('openrouter'); else if (key.value.startsWith('sk-ant-')) choose('anthropic'); });
  choose('anthropic');
  const save = el('button', { class: 'btd-button is-primary', type: 'submit', text: 'Save key' }) as HTMLButtonElement;
  const remove = el('button', { class: 'btd-button', type: 'button', text: 'Remove key', hidden: true }) as HTMLButtonElement;
  const enabled = el('input', { type: 'checkbox', role: 'switch', class: 'btd-switch', 'aria-label': 'Write a report every day' }) as HTMLInputElement;
  const cap = el('input', { class: 'btd-input btd-input-short', type: 'number', min: '0', max: '100', step: '0.5' }) as HTMLInputElement;
  const spend = el('span');
  const error = el('p', { class: 'btd-error', style: 'display:none' });
  const fail = (e: unknown) => { error.textContent = message(e); error.style.display = 'block'; };
  const show = (value: AiKeyStatus) => {
    status.textContent = value.configured
      ? `${value.provider ? PROVIDERS[value.provider].label + ' key' : 'A key'} ending ${value.preview} is set${value.source === 'server' ? ' in the server environment' : ''}. It is never shown again or sent to apps.`
      : 'No key yet. Without one, reports are computed and no AI is used.';
    if (value.provider) choose(value.provider);
    remove.hidden = value.source !== 'settings';
  };
  const loadSettings = async () => {
    const settings = await store.api.screenTimeSettings() as Record<string, unknown> | null;
    enabled.checked = settings?.aiReports !== false;
    cap.value = String(Number(settings?.aiMonthlyCapCents ?? 200) / 100);
    spend.textContent = `Spent this month: $${(Number(settings?.aiSpentCents ?? 0) / 100).toFixed(2)} · Claude Haiku 5.5${settings?.aiModel ? ' (' + settings.aiModel + ')' : ''}`;
  };
  void store.api.aiKey().then(show).catch(fail);
  void loadSettings().catch(fail);

  const form = el('form', { class: 'btd-setting-inline', onsubmit: async (event: Event) => {
    event.preventDefault(); error.style.display = 'none';
    if (!key.value.trim()) return;
    save.disabled = true;
    try { show(await store.api.setAiKey(key.value.trim(), provider.value as AiProvider)); key.value = ''; await loadSettings(); }
    catch (e) { fail(e); } finally { save.disabled = false; }
  } }, [provider, key, save, remove]);
  remove.addEventListener('click', async () => {
    if (!confirm('Remove the AI key? Reports go back to computed words only.')) return;
    try { show(await store.api.clearAiKey()); await loadSettings(); } catch (e) { fail(e); }
  });
  const update = async (change: Record<string, unknown>) => { try { await store.api.updateScreenTimeSettings(change); await loadSettings(); } catch (e) { fail(e); } };
  enabled.addEventListener('change', () => void update({ aiReports: enabled.checked }));
  cap.addEventListener('change', () => void update({ aiMonthlyCapCents: Math.round(Math.max(0, Math.min(100, Number(cap.value) || 0)) * 100) }));

  // Past reports: a range the server works through in the background.
  const day = (offset: number) => keyOf(new Date(Date.now() + offset * 86400000));
  const from = el('input', { class: 'btd-input', type: 'date', value: day(-30), max: day(-1), 'aria-label': 'From' }) as HTMLInputElement;
  const to = el('input', { class: 'btd-input', type: 'date', value: day(-1), max: day(-1), 'aria-label': 'To' }) as HTMLInputElement;
  const start = el('button', { class: 'btd-button', type: 'button', text: 'Write past reports' }) as HTMLButtonElement;
  const progress = el('span');
  let polling: ReturnType<typeof setTimeout> | null = null;
  const describe = (job: BackfillJob | null) => {
    if (!job) { progress.textContent = 'Writes a report for each recorded day in the range that has none yet. About $0.002 a day, within the monthly cap.'; return; }
    const counts = `${job.written} written, ${job.skipped} already had one${job.failed ? `, ${job.failed} failed (${job.failedDates.join(', ')})` : ''}`;
    progress.textContent = job.running
      ? `Writing ${job.current ?? '…'}: ${job.written + job.failed} of ${job.total} days done. ${counts}. You can leave this page.`
      : job.stopped === 'cap' ? `Stopped at the monthly cap: ${counts}. Raise the cap or wait for next month.`
      : `Done for ${job.from} to ${job.to}: ${counts}.`;
    start.disabled = job.running;
  };
  const poll = async () => {
    if (!root.isConnected && polling !== null) { polling = null; return; }
    try {
      const { job } = await store.api.backfill();
      describe(job);
      if (job?.running) polling = setTimeout(() => void poll(), 2000);
      else { polling = null; void loadSettings(); }
    } catch (e) { fail(e); polling = null; }
  };
  start.addEventListener('click', async () => {
    error.style.display = 'none';
    if (!from.value || !to.value) return;
    try { describe((await store.api.startBackfill(from.value, to.value)).job); if (polling === null) polling = setTimeout(() => void poll(), 2000); }
    catch (e) { fail(e); }
  });
  void poll();

  const help = (...parts: (Node | string)[]) => el('p', { class: 'btd-setting-help' }, parts);
  key.classList.add('btd-setting-input');
  cap.classList.add('btd-setting-input', 'is-short');
  const keyRow = settingRow('API key', null, form, { wide: true });
  keyRow.querySelector('.btd-setting-text')?.append(help(status, ' ', where));
  const capRow = settingRow('Monthly cap', null, el('div', { class: 'btd-setting-inline' }, [el('span', { class: 'btd-muted', text: '$' }), cap]));
  capRow.querySelector('.btd-setting-text')?.append(help(spend));
  const pastRow = settingRow('Write past reports', null, el('div', { class: 'btd-setting-inline' }, [from, el('span', { class: 'btd-muted', text: 'to' }), to, start]), { wide: true });
  pastRow.querySelector('.btd-setting-text')?.append(help(progress));
  root.append(
    settingGroup('Provider', [keyRow]),
    settingGroup('Daily reports', [
      settingRow('Write a report every day', 'Claude Haiku 5.5 writes each finished day\'s report after 4 am. Scores and badges stay computed.', enabled),
      capRow,
    ]),
    settingGroup('Past days', [pastRow]),
    error,
  );
  return root;
}
