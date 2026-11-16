/** btd's shared control families. Propel owns popovers and menus; ui-sdk owns composite widgets. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject, type ComponentPropsWithRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { TickOutline } from '@makeplane/propel/icons';
import { SegmentedControl as UiSegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { LoadingDots, SearchInput } from './geist';

/**
 * True once `key` has changed since the first render, so a view that swaps by key
 * plays its entrance on a switch but never on page load (docs/DESIGN.md#motion).
 */
export function useSwitched(key: string): boolean {
  const [first] = useState(key);
  const [switched, setSwitched] = useState(false);
  if (!switched && key !== first) setSwitched(true);
  return switched;
}

/**
 * Which way `key` last moved: 'next' when it grew, 'prev' when it shrank. Keys compare as text,
 * so ISO days and zero-padded numbers work.
 */
export function useDirection(key: string): 'next' | 'prev' {
  const last = useRef<{ key: string; direction: 'next' | 'prev' }>({ key, direction: 'next' });
  if (last.current.key !== key) last.current = { key, direction: key > last.current.key ? 'next' : 'prev' };
  return last.current.direction;
}

/**
 * Keeps something on screen a moment after it is gone, so it can leave rather than vanish:
 * `value` is the last one given until `ms` after it became null, and `leaving` is true for
 * that time. Reduced motion lets go at once.
 */
export function usePresence<T>(value: T | null, ms = 180): { value: T | null; leaving: boolean } {
  const [held, setHeld] = useState<T | null>(value);
  if (value !== null && held !== value) setHeld(value);
  useEffect(() => {
    if (value !== null || held === null) return;
    const timer = setTimeout(() => setHeld(null), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms);
    return () => clearTimeout(timer);
  }, [value, held, ms]);
  return { value: value ?? held, leaving: value === null && held !== null };
}

/** True once `active` has lasted `ms`: a wait long enough to say something about. */
export function useSlow(active: boolean, ms = 5000): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return active && slow;
}

const ENTER_EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
/**
 * Content that changes in place without remounting: each time `key` changes after the first
 * render, `ref` fades in and slides `distance` px from the side `from` names ('next' from the
 * right, 'prev' from the left, 'up' from below). Reduced motion keeps the fade alone.
 */
export function useEnter(ref: RefObject<HTMLElement | null>, key: string, from: 'next' | 'prev' | 'up' = 'up', distance = 8) {
  const shown = useRef(key);
  useLayoutEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    const node = ref.current;
    if (!node?.animate) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100 }); return; }
    const start = from === 'up' ? `0 ${distance}px` : `${from === 'next' ? distance : -distance}px 0`;
    node.animate([{ opacity: 0, translate: start }, { opacity: 1, translate: '0 0' }], { duration: 240, easing: ENTER_EASE });
  }, [key]);
}

type Tone = 'primary' | 'secondary' | 'quiet' | 'danger';
/** `busy` keeps the button's width and label and adds Geist's loading dots. */
export function Button({ tone = 'secondary', className = '', type = 'button', busy, children, disabled, ...props }: ComponentPropsWithRef<'button'> & { tone?: Tone; busy?: boolean }) {
  return <button type={type} aria-busy={busy || undefined} disabled={disabled || busy} {...props} className={`btd-button btd-button-${tone} ${className}`}>
    {busy ? <LoadingDots size={3}>{children}</LoadingDots> : children}</button>;
}

export function IconButton({ label, children, className = '', ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & { label: string; children: ReactNode }) {
  return <Button tone="quiet" aria-label={label} title={label} {...props} className={`btd-icon-button ${className}`}>{children}</Button>;
}

export function Input({ className = '', ...props }: ComponentPropsWithRef<'input'>) {
  return <input {...props} className={`btd-field ${className}`} />;
}
export function Select({ className = '', ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`btd-field ${className}`} />;
}
export function Textarea({ className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`btd-field btd-textarea ${className}`} />;
}

/** Geist's SearchInput, focused by the Search shortcut (⌘K by default). */
export function SearchField({ label, value, onChange, className = '', loading }: { label: string; value: string; onChange: (value: string) => void; className?: string; loading?: boolean }) {
  return <SearchInput aria-label={label} placeholder={label} value={value} onChange={onChange} loading={loading} shortcut="search" className={className} />;
}

/** One of a few options: a radio group with one tab stop and an indicator that slides to the choice. */
export function SegmentedControl<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string; icon?: ReactNode }[]; onChange: (value: T) => void }) {
  return (
    <UiSegmentedControl aria-label={label} className="btd-segments" value={value} onValueChange={(next) => { if (next !== null) onChange(next as T); }}>
      <SegmentedControlIndicator />
      {options.map((option) => <SegmentedControlItem key={option.value} value={option.value}
        aria-label={option.icon ? option.label : undefined} title={option.icon ? option.label : undefined}>
        {option.icon ?? option.label}
      </SegmentedControlItem>)}
    </UiSegmentedControl>
  );
}

/** A 16px check square. Put it in a label with its text, which names it. */
export function CheckBox({ checked, onChange, disabled, className = '' }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; className?: string }) {
  return <Checkbox className={`btd-checkbox ${className}`} checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next === true)}>
    <CheckboxIndicator className="btd-checkbox-indicator"><TickOutline aria-hidden /></CheckboxIndicator>
  </Checkbox>;
}

export function EmptyState({ title, children, action, loading = false }: { title: string; children?: ReactNode; action?: ReactNode; loading?: boolean }) {
  const id = useId();
  // A long wait says so, and shows it is still under way.
  const slow = useSlow(loading);
  return <div className="btd-empty" role={loading ? 'status' : undefined} aria-labelledby={id}>
    <p id={id} className="text-body-sm-medium text-primary">{loading ? <LoadingDots>{title.replace(/…$/, '')}</LoadingDots> : title}</p>
    {children && <p className="max-w-sm text-body-sm-regular text-secondary">{children}</p>}
    {slow && <>
      <span className="btd-slow-line" aria-hidden />
      <p className="btd-arrive max-w-sm text-body-sm-regular text-secondary">{typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'This device is offline.' : 'This is taking longer than usual. Still waiting on the server.'}</p>
    </>}
    {action && <div className="mt-2">{action}</div>}
  </div>;
}

/** A figure; with `onClick` it is a button, and `selected` makes it a toggle (aria-pressed). */
export function Metric({ label, value, detail, tone, onClick, selected, onContextMenu }: { label: string; value: ReactNode; detail?: ReactNode; tone?: string; onClick?: () => void; selected?: boolean;
  onContextMenu?: React.MouseEventHandler }) {
  const content = <><span className="btd-metric-label">{label}</span><span className={`btd-metric-value ${tone ?? 'text-primary'}`}>{value}</span>
    {detail && <span className="btd-metric-detail">{detail}</span>}</>;
  return onClick ? <button type="button" className="btd-metric" aria-pressed={selected} onClick={onClick} onContextMenu={onContextMenu}>{content}</button> : <div className="btd-metric" onContextMenu={onContextMenu}>{content}</div>;
}
