/**
 * Geist components btd uses, rebuilt on Propel's tokens (docs/DESIGN.md#components):
 * Kbd, LoadingDots, PieGauge, Banner (Geist's Project Banner), ClearableInput,
 * SearchInput and the URL-backed FilterBar. Behaviour follows the Geist pages
 * linked beside each component; styling lives in components.css.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxItemIndicator, ComboboxList, ComboboxTrigger } from '@ui-sdk/react/combobox';
import { AddFilterOutline, TickOutline as CheckOutline, CloseOutline, InfoOutline, SearchOutline, WarningTriangleOutline, AlertCircleOutline, ShieldOutline } from '@makeplane/propel/icons';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { Tabs as UiTabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useShortcut, shortcutKeys, type ShortcutId } from './shortcuts';

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Geist Fieldset: one rounded surface for a related set of controls. */
export function Fieldset({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  const id = useId();
  return <section className="btd-fieldset" aria-labelledby={title ? id : undefined}>
    {(title || action) && <header className="btd-fieldset-heading">{title && <h3 id={id}>{title}</h3>}{action}</header>}
    <div className="btd-fieldset-body">{children}</div>
  </section>;
}

export function Badge({ children }: { children: ReactNode }) {
  return <span className="btd-badge">{children}</span>;
}

/** Geist's boolean Toggle, a switch that takes effect as soon as it changes. */
export function GeistToggle({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <Switch className="btd-toggle" aria-label={label} checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next)}>
    <SwitchThumb />
  </Switch>;
}

/**
 * Sibling settings views; the selected tab's panel holds `children`. There is one panel, which
 * follows the selected tab, so what it holds stays mounted when the tab changes (Settings ›
 * Agents keeps one rakazo frame across its sections).
 */
export function Tabs({ label, value, options, onChange, children, className }: { label: string; value: string; options: readonly { value: string; label: string }[]; onChange: (value: string) => void; children: ReactNode; className?: string }) {
  return <UiTabs value={value} onValueChange={(next) => { if (next !== null) onChange(next); }} className={className}>
    <TabsList className="btd-tabs" aria-label={label}>
      <TabsIndicator className="btd-tabs-indicator" />
      {options.map((o) => <TabsTab key={o.value} value={o.value}>{o.label}</TabsTab>)}
    </TabsList>
    <TabsPanel value={value} className="btd-settings-panel">{children}</TabsPanel>
  </UiTabs>;
}

/** Geist Copy Button: reports both success and clipboard refusal. */
export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => { if (state === 'idle') return; const timer = setTimeout(() => setState('idle'), 2500); return () => clearTimeout(timer); }, [state]);
  return <button type="button" className="btd-button btd-button-secondary" aria-live="polite" onClick={async () => {
    try { await navigator.clipboard.writeText(value); setState('copied'); } catch { setState('failed'); }
  }}>{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : label}</button>;
}

// ───────────── Kbd (vercel.com/geist/keyboard-input) ─────────────

export type KeyCombo = { meta?: boolean; shift?: boolean; alt?: boolean; ctrl?: boolean; key?: string };
const NAMED: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', Enter: 'Enter', ' ': 'Space', Backspace: '⌫' };
/** The glyphs for a combo, with ⌘ swapped for Ctrl off the Mac. */
export function comboParts({ meta, shift, alt, ctrl, key }: KeyCombo): string[] {
  const parts: string[] = [];
  if (ctrl) parts.push(MAC ? '⌃' : 'Ctrl');
  if (alt) parts.push(MAC ? '⌥' : 'Alt');
  if (shift) parts.push(MAC ? '⇧' : 'Shift');
  if (meta) parts.push(MAC ? '⌘' : 'Ctrl');
  if (key) parts.push(NAMED[key] ?? (key.length === 1 ? key.toUpperCase() : key));
  return parts;
}
export function comboLabel(combo: KeyCombo): string {
  const words: Record<string, string> = { '⌘': 'Command', '⇧': 'Shift', '⌥': 'Option', '⌃': 'Control', '←': 'Left arrow', '→': 'Right arrow', '↑': 'Up arrow', '↓': 'Down arrow' };
  return comboParts(combo).map((p) => words[p] ?? p).join(' ');
}

/** One shortcut: modifiers as flags, one key as children. */
export function Kbd({ meta, shift, alt, ctrl, small, children }: Omit<KeyCombo, 'key'> & { small?: boolean; children?: string }) {
  const combo = { meta, shift, alt, ctrl, key: children };
  return <kbd className={`btd-kbd${small ? ' btd-kbd-small' : ''}`} aria-label={comboLabel(combo)}>{comboParts(combo).join(MAC ? '' : '+')}</kbd>;
}
export function KbdCombo({ combo, small }: { combo: KeyCombo; small?: boolean }) {
  return <Kbd meta={combo.meta} shift={combo.shift} alt={combo.alt} ctrl={combo.ctrl} small={small}>{combo.key}</Kbd>;
}

// ───────────── LoadingDots (vercel.com/geist/loading-dots) ─────────────

/** Three pulsing dots after a specific label ("Saving", "Loading events"). */
export function LoadingDots({ children, size = 4 }: { children?: ReactNode; size?: number }) {
  return (
    <span className="btd-loading-dots" aria-live="polite" style={{ ['--dot' as string]: `${size}px` }}>
      {children}
      <span aria-hidden className="btd-dots"><i /><i /><i /></span>
    </span>
  );
}

// ───────────── PieGauge (vercel.com/geist/pie-gauge) ─────────────

/** A percentage as a pie inside a ring; inherits the text colour unless `color` is set. */
export function PieGauge({ value, size = 16, color, label }: { value: number; size?: number; color?: string; label?: string }) {
  const v = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  const r = 4.5, c = 8, angle = (v / 100) * 2 * Math.PI;
  const x = c + r * Math.sin(angle), y = c - r * Math.cos(angle);
  const pie = v >= 100 ? <circle cx={c} cy={c} r={r} /> : v <= 0 ? null
    : <path d={`M${c} ${c} L${c} ${c - r} A${r} ${r} 0 ${v > 50 ? 1 : 0} 1 ${x.toFixed(3)} ${y.toFixed(3)} Z`} />;
  return (
    <svg className="btd-pie" width={size} height={size} viewBox="0 0 16 16" fill="currentColor" style={color ? { color } : undefined}
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <circle cx={c} cy={c} r={7} fill="none" stroke="currentColor" strokeOpacity={0.35} strokeWidth={1.5} />
      {pie}
    </svg>
  );
}

// ───────────── Banner (vercel.com/geist/project-banner) ─────────────

export type BannerVariant = 'gray' | 'success' | 'warning' | 'error';
export type BannerAction = { label: string; onClick?: () => void; href?: string; busy?: boolean };
const BANNER_ICONS: Record<BannerVariant, ReactNode> = {
  gray: <InfoOutline />, success: <ShieldOutline />, warning: <WarningTriangleOutline />, error: <AlertCircleOutline />,
};
/**
 * A state that needs resolving, with the action that resolves it. Not dismissible:
 * if a message can be ignored, it is a Note or toast instead. `secondary` is for a
 * confirmation's Cancel.
 */
export function Banner({ variant = 'gray', icon, label, action, secondary, leaving }: { variant?: BannerVariant; icon?: ReactNode; label: ReactNode; action: BannerAction; secondary?: BannerAction
  /** On its way out (usePresence): it fades and lifts away. */
  leaving?: boolean }) {
  const button = (a: BannerAction, primary: boolean) => a.href
    ? <a href={a.href} className={`btd-banner-action${primary ? '' : ' btd-banner-secondary'}`}>{a.label}</a>
    : <button type="button" disabled={a.busy} onClick={a.onClick} className={`btd-banner-action${primary ? '' : ' btd-banner-secondary'}`}>{a.busy ? <LoadingDots>{a.label}</LoadingDots> : a.label}</button>;
  return (
    <div className="btd-banner" data-variant={variant} data-leaving={leaving || undefined} role={variant === 'error' || variant === 'warning' ? 'alert' : 'status'}>
      <span className="btd-banner-icon" aria-hidden>{icon ?? BANNER_ICONS[variant]}</span>
      <p className="btd-banner-label">{label}</p>
      <span className="btd-banner-actions">{secondary && button(secondary, false)}{button(action, true)}</span>
    </div>
  );
}

// ───────────── ClearableInput (vercel.com/geist/clearable-input) ─────────────

type ClearableProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'prefix'> & {
  value: string; onChange: (value: string) => void; onClear?: () => void;
  /** A visible label above the field; otherwise pass aria-label. */
  label?: string; prefix?: ReactNode; suffix?: ReactNode;
  /** A shortcut that focuses the field, shown as a hint while it is empty. */
  shortcut?: ShortcutId;
  /** Drawn behind the text, aligned with it (TaskInput's highlighting). */
  underlay?: ReactNode;
  inputRef?: Ref<HTMLInputElement>; className?: string;
};
/** A field with a clear button; Escape clears it before anything else hears the key. */
export function ClearableInput({ value, onChange, onClear, label, prefix, suffix, shortcut, underlay, inputRef, className = '', disabled, onKeyDown, ...rest }: ClearableProps) {
  const id = useId();
  const own = useRef<HTMLInputElement | null>(null);
  const setRef = useCallback((node: HTMLInputElement | null) => {
    own.current = node;
    if (typeof inputRef === 'function') inputRef(node); else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = node;
  }, [inputRef]);
  useShortcut(shortcut ?? null, () => { own.current?.focus(); own.current?.select(); });
  const combo = shortcutKeys(shortcut ?? null);
  const clear = () => { onChange(''); onClear?.(); own.current?.focus(); };
  const field = (
    <div className={`btd-clearable${disabled ? ' is-disabled' : ''} ${className}`}>
      {prefix && <span className="btd-clearable-prefix" aria-hidden>{prefix}</span>}
      <span className="btd-clearable-body">
        {underlay && <span className="btd-clearable-underlay" aria-hidden>{underlay}</span>}
        <input id={id} ref={setRef} value={value} disabled={disabled} {...rest}
          className={underlay ? 'has-underlay' : undefined}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && value) { e.preventDefault(); e.stopPropagation(); clear(); return; }
            onKeyDown?.(e);
          }} />
      </span>
      {value && !disabled
        ? <button type="button" className="btd-clearable-clear" aria-label={`Clear ${(label ?? rest['aria-label'] ?? 'field').toLowerCase()}`} onClick={clear}><CloseOutline /></button>
        : combo && !disabled ? <span className="btd-clearable-hint"><KbdCombo combo={combo} small /></span> : null}
      {suffix}
    </div>
  );
  return label ? <div className="btd-field-group"><label htmlFor={id} className="btd-field-label">{label}</label>{field}</div> : field;
}

// ───────────── SearchInput (vercel.com/geist/search-input) ─────────────

/** ClearableInput with a magnifier, a loading state and an optional focus shortcut. */
export function SearchInput({ loading, prefix, ...props }: ClearableProps & { loading?: boolean }) {
  return <ClearableInput type="search" autoComplete="off" spellCheck={false} {...props} className={`btd-search-input ${props.className ?? ''}`}
    prefix={loading ? <LoadingDots size={3} /> : prefix ?? <SearchOutline />} aria-busy={loading || undefined} />;
}

// ───────────── URL search params ─────────────

export const PARAMS_EVENT = 'btd:params';
const readParams = () => typeof location === 'undefined' ? '' : location.search;
/** location.search as state; writes replace the entry so Back still leaves the page. */
export function useSearchParams(): [URLSearchParams, (next: URLSearchParams) => void] {
  const search = useSyncExternalStore((notify) => {
    window.addEventListener(PARAMS_EVENT, notify); window.addEventListener('popstate', notify);
    return () => { window.removeEventListener(PARAMS_EVENT, notify); window.removeEventListener('popstate', notify); };
  }, readParams, () => '');
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const set = useCallback((next: URLSearchParams) => {
    const query = next.toString();
    history.replaceState(history.state, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
    window.dispatchEvent(new Event(PARAMS_EVENT));
  }, []);
  return [params, set];
}

// ───────────── FilterBar (vercel.com/geist/filter-params) ─────────────

export type FilterOption = { value: string; label: string; icon?: ReactNode; detail?: string };
export type FilterParam = {
  /** The URL parameter, and the pill's id. */
  key: string;
  /** The filter's short name: "State", "Due". */
  name: string;
  type: 'select' | 'multi-select';
  options: FilterOption[];
  /** Always shown and never removable; give it a default. */
  persistent?: boolean;
  default?: string[];
  /** Offered as a one-click pill until chosen. */
  suggestion?: string[];
  /** Pill text for a value, e.g. "2 states". */
  summary?: (values: string[], options: FilterOption[]) => string;
};

export function readFilter(params: URLSearchParams, filter: Pick<FilterParam, 'key' | 'default'>): string[] {
  const raw = params.get(filter.key);
  return raw ? raw.split(',').filter(Boolean) : filter.default ?? [];
}

/** Pills for the active filters and an Add filter menu that searches filters, then their values. */
export function FilterBar({ filters, label = 'Filters' }: { filters: FilterParam[]; label?: string }) {
  const [params, setParams] = useSearchParams();
  const [openPill, setOpenPill] = useState<string | null>(null);
  const write = (key: string, values: string[]) => {
    const next = new URLSearchParams(params);
    if (values.length) next.set(key, values.join(',')); else next.delete(key);
    setParams(next);
  };
  const active = filters.filter((f) => f.persistent || params.has(f.key));
  const suggested = filters.filter((f) => !f.persistent && !params.has(f.key) && f.suggestion?.length);
  const available = filters.filter((f) => !f.persistent && !params.has(f.key));
  return (
    <div className="btd-filter-bar" role="group" aria-label={label}>
      {active.map((f) => (
        <FilterPill key={f.key} filter={f} values={readFilter(params, f)}
          open={openPill === f.key} onOpenChange={(open) => setOpenPill(open ? f.key : null)}
          onChange={(next) => write(f.key, f.persistent && !next.length ? f.default ?? [] : next)}
          onRemove={() => { write(f.key, []); if (openPill === f.key) setOpenPill(null); }} />
      ))}
      {suggested.map((f) => (
        <button key={f.key} type="button" className="btd-filter-suggestion" onClick={() => write(f.key, f.suggestion!)}
          aria-label={`Add suggested filter ${f.name}: ${summaryOf(f, f.suggestion!)}`}>
          <span className="btd-filter-name">{f.name}</span><span className="btd-filter-value">{summaryOf(f, f.suggestion!)}</span>
        </button>
      ))}
      {available.length > 0 && (
        <AddFilter filters={available} onPick={(f, value) => { write(f.key, [value]); if (f.type === 'multi-select') setOpenPill(f.key); }} />
      )}
      {active.some((f) => !f.persistent) && (
        <button type="button" className="btd-filter-clear" onClick={() => { const next = new URLSearchParams(params); for (const f of filters) if (!f.persistent) next.delete(f.key); setParams(next); setOpenPill(null); }}>Clear filters</button>
      )}
    </div>
  );
}

function summaryOf(f: FilterParam, values: string[]): string {
  if (f.summary) return f.summary(values, f.options);
  if (!values.length) return 'Any';
  const labels = values.map((v) => f.options.find((o) => o.value === v)?.label ?? v);
  return labels.length <= 2 ? labels.join(', ') : `${labels[0]} and ${labels.length - 1} more`;
}

/**
 * An anchor that measures `ref` on every check. With the input inside the popup, a
 * combobox otherwise anchors to that input and walks itself off the screen.
 */
function useAnchor<T extends Element>() {
  const ref = useRef<T | null>(null);
  const anchor = useMemo(() => ({ getBoundingClientRect: () => ref.current?.getBoundingClientRect() ?? new DOMRect() }), []);
  return [ref, anchor] as const;
}

function FilterItems({ options, multi }: { options: FilterOption[]; multi?: boolean }) {
  return <>
    <ComboboxEmpty className="btd-popover-empty">No matches</ComboboxEmpty>
    <ComboboxList className="btd-popover-list">
      {options.map((o) => (
        <ComboboxItem key={o.value} value={o.value} label={o.label} keywords={o.detail ? [o.detail] : undefined}>
          {multi && <span className="btd-check" aria-hidden><CheckOutline /></span>}
          {o.icon && <span className="btd-popover-icon" aria-hidden>{o.icon}</span>}
          <span className="truncate">{o.label}</span>
          {o.detail && <span className="btd-popover-detail">{o.detail}</span>}
          {!multi && <ComboboxItemIndicator className="btd-popover-tick"><CheckOutline aria-hidden /></ComboboxItemIndicator>}
        </ComboboxItem>
      ))}
    </ComboboxList>
  </>;
}

function FilterSearch({ label }: { label: string }) {
  return <div className="btd-popover-search">
    <SearchOutline aria-hidden />
    <ComboboxInput autoFocus aria-label={label} placeholder={label} />
  </div>;
}

function FilterPill({ filter: f, values, open, onOpenChange, onChange, onRemove }: {
  filter: FilterParam; values: string[]; open: boolean; onOpenChange: (open: boolean) => void;
  onChange: (values: string[]) => void; onRemove: () => void;
}) {
  const [pill, anchor] = useAnchor<HTMLSpanElement>();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [query, setQuery] = useState('');
  const text = summaryOf(f, values);
  const labelOf = (v: string) => f.options.find((o) => o.value === v)?.label ?? v;
  const shared = {
    itemToLabel: labelOf, query, onQueryChange: (q: string) => setQuery(q), open,
    onOpenChange: (next: boolean) => { if (next) setQuery(''); onOpenChange(next); },
    onOpenChangeComplete: (next: boolean) => { if (!next) trigger?.focus(); },
  };
  const parts = <>
    <ComboboxTrigger ref={setTrigger} className="btd-filter-pill-main" aria-label={`${f.name}: ${text}. Change`}>
      <span className="btd-filter-name">{f.name}</span><span className="btd-filter-value">{text}</span>
    </ComboboxTrigger>
    <ComboboxContent anchor={anchor} align="start" sideOffset={6} className="btd-popover">
      <FilterSearch label={`Filter by ${f.name.toLowerCase()}…`} />
      <FilterItems options={f.options} multi={f.type === 'multi-select'} />
    </ComboboxContent>
  </>;
  return (
    <span ref={pill} className="btd-filter-pill">
      {f.type === 'multi-select'
        ? <Combobox multiple keepQuery value={values} onValueChange={(next) => onChange(next)} {...shared}>{parts}</Combobox>
        : <Combobox value={values[0] ?? null} onValueChange={(next) => onChange(next === null ? [] : [next])} {...shared}>{parts}</Combobox>}
      {!f.persistent && <button type="button" className="btd-filter-remove" aria-label={`Remove ${f.name} filter`} onClick={onRemove}><CloseOutline /></button>}
    </span>
  );
}

/**
 * Lists filters; choosing one swaps the list for that filter's values without closing.
 * A multi-select pick opens the new pill, which keeps focus.
 */
function AddFilter({ filters, onPick }: { filters: FilterParam[]; onPick: (filter: FilterParam, value: string) => void }) {
  const [button, anchor] = useAnchor<HTMLButtonElement>();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<FilterParam | null>(null);
  const [query, setQuery] = useState('');
  const handedOff = useRef(false);
  return (
    <span className="btd-filter-add-wrap">
      <Combobox value={null} open={open} query={query}
        onOpenChange={(next, details) => {
          if (!next && !chosen && details.reason === 'item-press') return;
          if (next) { setChosen(null); setQuery(''); }
          setOpen(next);
        }}
        onOpenChangeComplete={(next) => { if (!next && !handedOff.current) button.current?.focus(); handedOff.current = false; }}
        onQueryChange={(q, details) => { if (details.reason !== 'item-press') setQuery(q); }}
        onValueChange={(value, details) => {
          details.cancel();
          if (value === null) return;
          if (!chosen) { setChosen(filters.find((f) => f.key === value) ?? null); setQuery(''); return; }
          handedOff.current = chosen.type === 'multi-select';
          setOpen(false); onPick(chosen, value);
        }}>
        <ComboboxTrigger ref={button} className="btd-filter-add">
          <AddFilterOutline aria-hidden /><span>Filter</span>
        </ComboboxTrigger>
        <ComboboxContent anchor={anchor} align="start" sideOffset={6} className="btd-popover">
          {/* One input for both steps: remounting ui-sdk's ComboboxInput leaves the old one in the DOM. */}
          <FilterSearch label={chosen ? `Filter by ${chosen.name.toLowerCase()}…` : 'Filter by…'} />
          <FilterItems key={chosen?.key ?? 'filters'} options={chosen ? chosen.options : filters.map((f) => ({ value: f.key, label: f.name }))} />
        </ComboboxContent>
      </Combobox>
    </span>
  );
}
