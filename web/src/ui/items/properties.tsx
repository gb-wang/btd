/**
 * The controls for a work item's properties: state, priority, labels, dates and parent.
 * Each is a propel menu or popover. Two looks, as in Plane (packages/blocks): `pill` is
 * Plane's `pill-md` chip for rows and cards, `ghost` its borderless `select-ghost-lg`
 * trigger for the detail panel.
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Menu, MenuTrigger, MenuContent, MenuItem, MenuSearch, MenuCheckboxItem, MenuSeparator } from '@makeplane/propel/components/menu';
import { Popover, PopoverTrigger, PopoverContent } from '@makeplane/propel/components/popover';
import { Calendar } from '../Calendar';
import { addDays } from '../calendar/model';
import { StateGroupIcon, PriorityHigh, PriorityLow, PriorityMedium, PriorityNone, PriorityUrgent, LabelsOutline, DueDateOutline, StartDateOutline, ParentOutline, CloseOutline, ProjectsOutline } from '@makeplane/propel/icons';
import { PRIORITIES, isClosedGroup, type Label, type Priority, type State, type WorkItem, type WorkItemProject } from '@btd/shared/work-items';
import { PRIORITY_TITLES, dueLabel, localDay, orderedStates } from './model';

const PRIORITY_ICONS = { urgent: PriorityUrgent, high: PriorityHigh, medium: PriorityMedium, low: PriorityLow, none: PriorityNone } as const;
const PRIORITY_TINT: Record<Priority, string> = {
  urgent: 'text-danger-primary', high: 'text-icon-warning-primary', medium: 'text-icon-warning-secondary', low: 'text-icon-info-primary', none: 'text-tertiary',
};

/** Settles in with a small scale when the state changes, so a toggle reads as heard. */
export function StateIcon({ state }: { state: State | undefined }) {
  const group = state?.group ?? 'backlog';
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(group);
  useLayoutEffect(() => {
    if (shown.current === group) return;
    shown.current = group;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    ref.current?.animate([{ scale: 0.6, opacity: 0.4 }, { scale: 1, opacity: 1 }], { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  }, [group]);
  return <span ref={ref} className="btd-state-change"><StateGroupIcon stateGroup={group} size="md" /></span>;
}
export function PriorityIcon({ priority, className = '' }: { priority: Priority; className?: string }) {
  const Glyph = PRIORITY_ICONS[priority];
  return <Glyph className={`size-3.5 shrink-0 ${PRIORITY_TINT[priority]} ${className}`} />;
}

export type Look = 'pill' | 'ghost';
const LOOKS: Record<Look, string> = {
  // Plane's pill-md (packages/blocks/src/pill-button/helper.tsx).
  pill: 'btd-property-button h-7 gap-1.5 rounded-md border border-transparent bg-transparent px-2 text-body-xs-regular text-secondary hover:border-subtle hover:bg-layer-1-hover',
  // Plane's select-ghost-lg (packages/blocks/src/select/utils.ts).
  ghost: 'min-h-(--control-height-lg) w-full gap-(--control-gap-lg) rounded-(--control-radius-lg) border border-transparent px-(--field-inset-lg) text-body-sm-regular text-primary hover:bg-layer-transparent-hover',
};
/**
 * The trigger every property opens from. The menu or popover passes its own props (click,
 * ref, ARIA state) through `render`; they are forwarded to the button.
 */
function Trigger({ look, label, children, wide, className = '', ...rest }: { look: Look; label: string; children: ReactNode; wide?: boolean } & React.ComponentPropsWithRef<'button'>) {
  return (
    <button type="button" aria-label={label} title={label} {...rest}
      className={`inline-flex min-w-0 cursor-pointer items-center whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent-strong ${LOOKS[look]} ${wide && look === 'pill' ? 'max-w-48' : ''} ${className}`}>
      {children}
    </button>
  );
}
const muted = (on: boolean) => on ? 'text-placeholder' : '';

export function StateMenu({ item, states, onChange, look = 'pill' }: { item: WorkItem; states: State[]; onChange: (id: string) => void; look?: Look }) {
  const own = orderedStates(states.filter((s) => s.project_id === item.project_id));
  const current = own.find((s) => s.id === item.state_id);
  const [query, setQuery] = useState('');
  const shown = own.filter((s) => s.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Menu>
      <MenuTrigger render={<Trigger look={look} label={`State: ${current?.name ?? 'none'}`}><StateIcon state={current} /><span className="truncate">{current?.name}</span></Trigger>} />
      <MenuContent>
        <MenuSearch placeholder="Change state" value={query} onValueChange={setQuery} resetOnClose />
        {shown.map((state) => <MenuItem key={state.id} label={state.name} icon={<StateIcon state={state} />} selected={state.id === item.state_id} onClick={() => onChange(state.id)} />)}
      </MenuContent>
    </Menu>
  );
}

/** The project an item belongs to; moving it gives it a new key in the new project. */
export function ProjectMenu({ item, projects, onChange, look = 'pill' }: { item: WorkItem; projects: WorkItemProject[]; onChange: (id: string) => void; look?: Look }) {
  const current = projects.find((p) => p.id === item.project_id);
  const [query, setQuery] = useState('');
  const text = query.trim().toLowerCase();
  const shown = projects.filter((p) => (!p.archived_on || p.id === item.project_id) && `${p.name} ${p.identifier}`.toLowerCase().includes(text));
  const dot = (p: WorkItemProject) => <span className="size-2 shrink-0 rounded-full" style={{ background: p.color }} />;
  return (
    <Menu>
      <MenuTrigger render={<Trigger look={look} label={`Project: ${current?.name ?? 'none'}`} wide>
        {current ? <>{dot(current)}<span className="truncate">{current.name}</span></> : <><ProjectsOutline className="size-3.5 shrink-0" /><span className={muted(look === 'ghost')}>Project</span></>}
      </Trigger>} />
      <MenuContent>
        <MenuSearch placeholder="Move to project" value={query} onValueChange={setQuery} resetOnClose />
        {shown.map((p) => <MenuItem key={p.id} label={p.name} icon={dot(p)} selected={p.id === item.project_id} onClick={() => { if (p.id !== item.project_id) onChange(p.id); }} />)}
      </MenuContent>
    </Menu>
  );
}

/** On a row the priority is its glyph alone, as in Plane; elsewhere it carries its name. */
export function PriorityMenu({ item, onChange, look = 'pill', showName = look === 'ghost' }: { item: WorkItem; onChange: (p: Priority) => void; look?: Look; showName?: boolean }) {
  return (
    <Menu>
      <MenuTrigger render={<Trigger look={look} label={`Priority: ${PRIORITY_TITLES[item.priority]}`}>
        <PriorityIcon priority={item.priority} />{showName && <span className={muted(item.priority === 'none')}>{item.priority === 'none' ? 'Priority' : PRIORITY_TITLES[item.priority]}</span>}
      </Trigger>} />
      <MenuContent>
        {PRIORITIES.map((p) => <MenuItem key={p} label={PRIORITY_TITLES[p]} icon={<PriorityIcon priority={p} />} selected={p === item.priority} onClick={() => onChange(p)} />)}
      </MenuContent>
    </Menu>
  );
}

export function LabelsMenu({ item, labels, onChange, onCreate, look = 'pill' }: { item: WorkItem; labels: Label[]; onChange: (ids: string[]) => void; onCreate: (name: string) => Promise<Label | null>; look?: Look }) {
  const own = labels.filter((l) => l.project_id === item.project_id).sort((a, b) => a.sort_order - b.sort_order);
  const chosen = own.filter((l) => item.label_ids.includes(l.id));
  const [query, setQuery] = useState('');
  const text = query.trim();
  const shown = own.filter((l) => l.name.toLowerCase().includes(text.toLowerCase()));
  const toggle = (id: string, on: boolean) => onChange(on ? [...item.label_ids, id] : item.label_ids.filter((x) => x !== id));
  const dot = (l: Label) => <span className="size-2 shrink-0 rounded-full" style={{ background: l.color }} />;
  return (
    <Menu>
      <MenuTrigger render={
        <Trigger look={look} label="Labels" wide>
          {chosen.length === 0 ? <><LabelsOutline className="size-3.5 shrink-0" /><span className={look === 'ghost' ? 'text-placeholder' : ''}>{look === 'ghost' ? 'Add labels' : 'Labels'}</span></>
            : chosen.length > 2 && look === 'pill' ? <><LabelsOutline className="size-3.5 shrink-0" /><span>{chosen.length} labels</span></>
            : <span className="flex min-w-0 flex-wrap items-center gap-1.5">{chosen.map((l) => <span key={l.id} className="inline-flex items-center gap-1 truncate">{dot(l)}{l.name}</span>)}</span>}
        </Trigger>} />
      <MenuContent>
        <MenuSearch placeholder="Search or add a label" value={query} onValueChange={setQuery} resetOnClose />
        {shown.map((l) => <MenuCheckboxItem key={l.id} label={l.name} checked={item.label_ids.includes(l.id)} onCheckedChange={(on) => toggle(l.id, on)} icon={dot(l)} />)}
        {text && !own.some((l) => l.name.toLowerCase() === text.toLowerCase()) && (<>
          {shown.length > 0 && <MenuSeparator />}
          <MenuItem label={`Add "${text}"`} variant="accent" onClick={async () => { const label = await onCreate(text); if (label) toggle(label.id, true); setQuery(''); }} />
        </>)}
      </MenuContent>
    </Menu>
  );
}

const asDate = (day: string) => new Date(day + 'T12:00:00');
const short = (day: string) => asDate(day).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
function ClearButton({ onClear }: { onClear: () => void }) {
  return (
    <button type="button" className="mt-1 flex w-full items-center gap-1 rounded-md px-2 py-1 text-caption-sm-regular text-secondary hover:bg-layer-1-hover" onClick={onClear}>
      <CloseOutline className="size-3" />Clear</button>
  );
}

/**
 * A start or due date on propel's calendar. A due date in an open item turns red once it
 * has passed, as Plane's `getIssueDueDateClassName` does.
 */
export function DateMenu({ value, kind, onChange, look = 'pill', closed = false, today = localDay() }: { value: string | null; kind: 'start' | 'target'; onChange: (day: string | null) => void; look?: Look; closed?: boolean; today?: string }) {
  const [open, setOpen] = useState(false);
  const Glyph = kind === 'start' ? StartDateOutline : DueDateOutline;
  const label = value ? dueLabel(value, today) : null;
  const name = kind === 'start' ? 'Start date' : 'Due date';
  const late = !!label?.overdue && kind === 'target' && !closed;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Trigger look={look} label={value ? `${name}: ${value}` : name}>
        <Glyph className={`size-3.5 shrink-0 ${late ? 'text-danger-primary' : ''}`} />
        <span className={late ? 'text-danger-primary' : muted(!value && look === 'ghost')}>{label?.text ?? name}</span>
      </Trigger>} />
      <PopoverContent>
        <div className="btd-date-picker p-3">
          <Calendar mode="single" selected={value ? asDate(value) : undefined} onSelect={(date: Date | undefined) => { onChange(date ? localDay(date) : null); setOpen(false); }} />
          <div className="btd-calendar-presets" role="group" aria-label="Quick dates">
            {[['Today', today], ['Tomorrow', addDays(today, 1)], ['In a week', addDays(today, 7)]].map(([label, date]) =>
              <button key={label} type="button" onClick={() => { onChange(date!); setOpen(false); }}>{label}</button>)}
          </div>
          {value && <ClearButton onClear={() => { onChange(null); setOpen(false); }} />}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Start and due together, as Plane merges them on a row when both are set. */
export function DateRangeMenu({ start, target, onChange, closed = false, today = localDay() }: { start: string; target: string; onChange: (start: string | null, target: string | null) => void; closed?: boolean; today?: string }) {
  const [open, setOpen] = useState(false);
  const late = target < today && !closed;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Trigger look="pill" label={`Dates: ${start} to ${target}`}>
        <StartDateOutline className={`size-3.5 shrink-0 ${late ? 'text-danger-primary' : ''}`} />
        <span className={late ? 'text-danger-primary' : ''}>{start === target ? short(start) : `${short(start)} – ${short(target)}`}</span>
      </Trigger>} />
      <PopoverContent>
        <div className="btd-date-picker p-3">
          <Calendar mode="range" selected={{ from: asDate(start), to: asDate(target) }}
            onSelect={(range: { from?: Date; to?: Date } | undefined) => { if (range?.from && range.to) { onChange(localDay(range.from), localDay(range.to)); setOpen(false); } }} />
          <ClearButton onClear={() => { onChange(null, null); setOpen(false); }} />
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The parent of a sub-item: any other item of the same project that is not below it. */
export function ParentMenu({ item, items, onChange, look = 'pill' }: { item: WorkItem; items: WorkItem[]; onChange: (id: string | null) => void; look?: Look }) {
  const [query, setQuery] = useState('');
  const below = useMemo(() => {
    const children = new Map<string, string[]>();
    for (const i of items) if (i.parent_id) children.set(i.parent_id, [...children.get(i.parent_id) ?? [], i.id]);
    const out = new Set<string>([item.id]);
    const walk = (id: string) => { for (const c of children.get(id) ?? []) if (!out.has(c)) { out.add(c); walk(c); } };
    walk(item.id);
    return out;
  }, [items, item.id]);
  const parent = items.find((i) => i.id === item.parent_id);
  const text = query.trim().toLowerCase();
  const candidates = items.filter((i) => i.project_id === item.project_id && !below.has(i.id) && `${i.key} ${i.name}`.toLowerCase().includes(text)).slice(0, 50);
  return (
    <Menu>
      <MenuTrigger render={<Trigger look={look} label="Parent" wide>
        <ParentOutline className="size-3.5 shrink-0" />
        {parent ? <span className="truncate"><span className="text-tertiary">{parent.key}</span> {parent.name}</span> : <span className={muted(look === 'ghost')}>Add parent</span>}
      </Trigger>} />
      <MenuContent>
        <MenuSearch placeholder="Search work items" value={query} onValueChange={setQuery} resetOnClose />
        {parent && <MenuItem label="Remove parent" variant="danger" onClick={() => onChange(null)} />}
        {candidates.map((i) => <MenuItem key={i.id} label={i.name} secondaryText={i.key} selected={i.id === item.parent_id} onClick={() => onChange(i.id)} />)}
      </MenuContent>
    </Menu>
  );
}

/** Whether an item's state is completed or cancelled. */
export const isClosed = (item: WorkItem, states: State[]) => isClosedGroup(states.find((s) => s.id === item.state_id)?.group ?? 'backlog');
