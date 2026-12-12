/**
 * The pieces every settings page is made of: a group of rows on one surface, a row with
 * its label and help on the left and its control on the right, a switch, inputs and
 * buttons in propel's tokens, and a note that says what happened to a change.
 */
import { useEffect, useState, type ComponentPropsWithRef, type ReactNode } from 'react';
export { Input } from '../../ui/primitives';
import { Badge, Fieldset, GeistToggle, LoadingDots } from '../../ui/geist';

export const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function Group({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return <Fieldset title={title} action={action}>{children}</Fieldset>;
}

/** `code` in help text renders as code. */
export function Help({ text }: { text: string }) {
  return <>{text.split('`').map((part, i) => i % 2 ? <code key={i} className="rounded bg-layer-2 px-1 font-mono text-caption-sm-regular">{part}</code> : part)}</>;
}

export function Row({ label, help, badge, children, wide, htmlFor }: { label: ReactNode; help?: ReactNode; badge?: string | null; children?: ReactNode; wide?: boolean; htmlFor?: string }) {
  return (
    <div className={`btd-settings-row${wide ? ' is-wide' : ''}`}>
      <div className="btd-settings-row-description">
        <label htmlFor={htmlFor} className="flex flex-wrap items-center gap-2 text-body-sm-medium text-primary">{label}
          {badge && <Badge>{badge}</Badge>}</label>
        {help && <p className="btd-settings-help">{typeof help === 'string' ? <Help text={help} /> : help}</p>}
      </div>
      {children && <div className="btd-settings-row-controls">{children}</div>}
    </div>
  );
}

export function Toggle({ checked, label, onChange, disabled }: { checked: boolean; label: string; onChange: (value: boolean) => void; disabled?: boolean }) {
  return <GeistToggle checked={checked} disabled={disabled} label={label} onChange={onChange} />;
}

export function Note({ text, tone }: { text: string | null; tone?: 'ok' | 'error' }) {
  if (!text) return null;
  return <span role={tone === 'error' ? 'alert' : 'status'} className="btd-note" data-tone={tone ?? 'info'}>{text}</span>;
}

type Tone = 'primary' | 'secondary' | 'quiet' | 'danger';

export function Button({ tone = 'secondary', className = '', type = 'button', busy, children, disabled, ...props }: ComponentPropsWithRef<'button'> & { tone?: Tone; busy?: boolean }) {
  return <button type={type} aria-busy={busy || undefined} disabled={disabled || busy} {...props} className={`set-action set-action-${tone} ${className}`}>
    {busy ? <LoadingDots size={3}>{children}</LoadingDots> : children}</button>;
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => { if (state === 'idle') return; const timer = setTimeout(() => setState('idle'), 2500); return () => clearTimeout(timer); }, [state]);
  return <Button aria-live="polite" onClick={async () => {
    try { await navigator.clipboard.writeText(value); setState('copied'); } catch { setState('failed'); }
  }}>{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}</Button>;
}

/** Things you rarely need, folded behind one quiet line: archived projects, the long list of agent tools. */
export function Fold({ label, count, open, children }: { label: string; count?: number; open?: boolean; children: ReactNode }) {
  return <details className="set-fold" open={open}><summary>{label}{count !== undefined && <span>{count}</span>}</summary><div className="btd-fieldset-body">{children}</div></details>;
}
