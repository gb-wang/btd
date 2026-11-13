/**
 * Sign-in, or registration on a fresh server. A password makes a thirty-day session; an
 * access token from Settings › Access & API can be pasted in its place, and then the
 * name is not needed. A fresh server has no owner yet: the first visit registers it,
 * then registration closes.
 */
import { useEffect, useState } from 'react';
import { BtdClient, isAccessToken } from '../api';
import type { Store } from '../store';
import { defaultEndpoint } from '../session';
import { Button, Input } from './primitives';

export function Login({ store }: { store: Store }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [endpoint, setEndpoint] = useState(defaultEndpoint());
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const check = (address: string) => new BtdClient(address.trim() || defaultEndpoint()).authStatus()
    .then((s) => setRegistering(s.registrationOpen)).catch(() => setRegistering(false));
  useEffect(() => { void check(endpoint); }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (registering && password !== confirm) { setError('The passwords do not match.'); return; }
    if (registering && password.length < 10) { setError('Use at least 10 characters.'); return; }
    setBusy(true);
    try {
      if (registering) await store.register(name.trim(), password, endpoint.trim());
      else await store.signIn(name.trim(), password, endpoint.trim());
    } catch { setError(store.current.error ?? 'Could not sign in.'); }
    finally { setBusy(false); }
  };
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-4">
      <form onSubmit={submit} className="btd-login btd-panel w-full max-w-sm space-y-5 p-7">
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="" className="size-10 rounded-lg" />
          <div>
            <h1 className="text-h4-semibold text-primary">btd</h1>
            <p className="text-body-sm-regular text-secondary">{registering ? 'Create the owner account. Registration closes once it exists.' : 'Work items and screen time, in one place.'}</p>
          </div>
        </div>
        {error && <p role="alert" className="rounded-md border border-danger-subtle bg-danger-subtle px-3 py-2 text-body-sm-regular text-danger-primary">{error}</p>}
        <label className="block space-y-1"><span className="text-caption-sm-medium text-secondary">Name</span>
          <Input name="username" autoComplete="username" spellCheck={false} required={registering || !isAccessToken(password)} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="block space-y-1"><span className="text-caption-sm-medium text-secondary">{registering ? 'Password' : 'Password or access token'}</span>
          <Input name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {registering && <label className="block space-y-1"><span className="text-caption-sm-medium text-secondary">Confirm password</span>
          <Input name="confirm" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>}
        <label className="block space-y-1"><span className="text-caption-sm-medium text-secondary">Server</span>
          <Input name="endpoint" type="url" spellCheck={false} value={endpoint} onChange={(e) => setEndpoint(e.target.value)} onBlur={() => void check(endpoint)} /></label>
        <Button type="submit" tone="primary" busy={busy} disabled={busy} className="w-full">
          {busy ? (registering ? 'Creating…' : 'Signing in…') : registering ? 'Create account' : 'Sign in'}</Button>
        <p className="text-caption-sm-regular text-tertiary">{registering ? 'This browser remembers you for thirty days.'
          : 'This browser remembers you for thirty days. An access token from Settings › Access & API works in place of the password.'}</p>
      </form>
    </main>
  );
}
