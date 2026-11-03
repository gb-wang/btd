/**
 * Sign-in, or registration on a fresh server.
 *
 * Passwords only work here, in the browser. The session that comes out of it
 * is kept for thirty days; Mac and iPhone apps sign in with an access token
 * created in Settings → Security & API.
 */
import { el } from '../dom';
import type { Store } from '../store';
import { defaultEndpoint } from '../session';
import { BtdClient } from '../api';

const forms = new WeakMap<Store, { root: HTMLElement; error: HTMLElement; submit: HTMLButtonElement }>();

export function loginView(store: Store): HTMLElement {
  const existing = forms.get(store);
  if (existing) {
    existing.error.textContent = store.current.error;
    existing.error.style.display = store.current.error ? 'block' : 'none';
    existing.submit.disabled = store.current.loading;
    return existing.root;
  }
  const username = el('input', {
    type: 'text',
    name: 'username',
    autocomplete: 'username',
    spellcheck: 'false',
  }) as HTMLInputElement;

  const password = el('input', {
    type: 'password',
    name: 'password',
    autocomplete: 'current-password',
  }) as HTMLInputElement;

  const endpoint = el('input', {
    type: 'url',
    name: 'endpoint',
    value: defaultEndpoint(),
    spellcheck: 'false',
  }) as HTMLInputElement;

  const confirm = el('input', { type: 'password', name: 'confirm', autocomplete: 'new-password' }) as HTMLInputElement;
  const confirmField = el('label', { class: 'btd-field', style: 'display:none' }, [el('span', { text: 'Confirm password' }), confirm]);
  const error = el('p', { class: 'btd-error', style: 'display:none' });
  const submit = el('button', { class: 'btd-button is-primary', type: 'submit', text: 'Sign in' }) as HTMLButtonElement;
  const heading = el('p', { text: 'Your tasks and screen time, on one dashboard.' });
  const note = el('p', { class: 'btd-note', text: 'This browser remembers you for thirty days. Mac and iPhone sign in with an access token from Settings → Security & API.' });
  let registering = false;
  const label = () => registering ? 'Create account' : 'Sign in';
  // A fresh server has no owner yet: the first visit registers it, then registration closes.
  const checkRegistration = async () => {
    try {
      registering = (await new BtdClient(endpoint.value.trim() || defaultEndpoint()).authStatus()).registrationOpen;
    } catch { registering = false; }
    heading.textContent = registering ? 'Create the owner account. Registration closes once it exists.' : 'Your tasks and screen time, on one dashboard.';
    confirmField.style.display = registering ? '' : 'none';
    password.autocomplete = registering ? 'new-password' : 'current-password';
    submit.textContent = label();
  };
  endpoint.addEventListener('change', () => void checkRegistration());
  void checkRegistration();

  const form = el('form', {
    class: 'btd-login-card btd-glass',
    onsubmit: async (event: Event) => {
      event.preventDefault();
      error.style.display = 'none';
      if (registering && password.value !== confirm.value) {
        error.textContent = 'The passwords do not match.';
        error.style.display = 'block';
        return;
      }
      if (registering && password.value.length < 10) {
        error.textContent = 'Use at least 10 characters.';
        error.style.display = 'block';
        return;
      }
      submit.disabled = true;
      submit.textContent = registering ? 'Creating…' : 'Signing in…';
      try {
        if (registering) await store.register(username.value.trim(), password.value, endpoint.value.trim());
        else await store.signIn(username.value.trim(), password.value, endpoint.value.trim());
        password.value = ''; confirm.value = '';
        if (store.current.session) forms.delete(store);
      } catch {
        error.textContent = store.current.error ?? 'Could not sign in.';
        error.style.display = 'block';
      } finally {
        submit.disabled = false;
        submit.textContent = label();
      }
    },
  }, [
    el('h1', { text: 'btd' }),
    heading,
    error,
    el('label', { class: 'btd-field' }, [el('span', { text: 'Name' }), username]),
    el('label', { class: 'btd-field' }, [el('span', { text: 'Password' }), password]),
    confirmField,
    el('label', { class: 'btd-field' }, [el('span', { text: 'Server' }), endpoint]),
    submit,
    note,
  ]);

  const root = el('div', { class: 'btd-login' }, [form]);
  forms.set(store, { root, error, submit });
  return root;
}
