/**
 * Sign-in.
 *
 * A name and a password, or an access token for a device that already has
 * one. The session that comes out of it is kept in the browser for thirty
 * days.
 */
import { el } from '../dom';
import type { Store } from '../store';
import { defaultEndpoint } from '../session';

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

  const error = el('p', { class: 'btd-error', style: 'display:none' });
  const submit = el('button', { class: 'btd-button is-primary', type: 'submit', text: 'Sign in' }) as HTMLButtonElement;

  const form = el('form', {
    class: 'btd-login-card btd-glass',
    onsubmit: async (event: Event) => {
      event.preventDefault();
      error.style.display = 'none';
      submit.disabled = true;
      submit.textContent = 'Signing in…';
      try {
        await store.signIn(username.value.trim(), password.value, endpoint.value.trim());
        password.value = '';
        if (store.current.session) forms.delete(store);
      } catch {
        error.textContent = store.current.error ?? 'Could not sign in.';
        error.style.display = 'block';
      } finally {
        submit.disabled = false;
        submit.textContent = 'Sign in';
      }
    },
  }, [
    el('h1', { text: 'btd' }),
    el('p', { text: 'Your tasks and screen time, on one dashboard.' }),
    error,
    el('label', { class: 'btd-field' }, [el('span', { text: 'Name' }), username]),
    el('label', { class: 'btd-field' }, [el('span', { text: 'Password' }), password]),
    el('label', { class: 'btd-field' }, [el('span', { text: 'Server' }), endpoint]),
    submit,
    el('p', { class: 'btd-note', text: 'This browser remembers you for thirty days.' }),
  ]);

  const root = el('div', { class: 'btd-login' }, [form]);
  forms.set(store, { root, error, submit });
  return root;
}
