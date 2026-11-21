/**
 * The dashboard's right column, as rakazo's list column and the calendar's day column: the rest
 * of the day beside the feed (docs/DESIGN.md#dashboard). Today's events, today's screen time with
 * its report, this week's time by project, and the tags on open work items, each a way into its
 * page. It gives way to the work item panel, so the page keeps three panels at most.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { isClosedGroup, type WorkItemFeed } from '@btd/shared/work-items';
import { formatScreenDuration } from '@btd/shared/screen-time';
import { projectKey } from '@btd/shared/projects';
import type { BtdClient } from '../../api';
import type { Store } from '../../store';
import { categoryParts } from '../screen/model';
import { ScreenTimeSummary, calendarColor } from '../calendar/CalendarPage';
import type { CalendarDay } from '../calendar/model';
import { Button } from '../primitives';
import { LoadingDots } from '../geist';
import { menu } from '../menu/ContextMenu';
import { copyText } from '../menu/model';

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const time = (instant: string) => new Date(instant).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

type Props = { store: Store; feed: WorkItemFeed; api: () => BtdClient; today: string; onReport: (date: string) => void;
  /** Opens Work items with these filters. */
  inItems: (params: Record<string, string>, projectId?: string | null) => void };

export function DashboardAside({ store, feed, api, today, onReport, inItems }: Props) {
  const [day, setDay] = useState<CalendarDay | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const load = () => api().calendarDays(today, today, ZONE).then((r) => { if (live) setDay(r.days[0] ?? null); }, () => { if (live) setDay((d) => d ?? null); });
    void load();
    // Screen time grows through the day; a quiet refresh every five minutes keeps the figure true.
    const timer = setInterval(load, 5 * 60_000);
    return () => { live = false; clearInterval(timer); };
  }, [api, today]);
  const app = useSyncExternalStore(store.subscribe.bind(store), () => store.current);

  return (
    <aside aria-label="Today at a glance" className="btd-dashboard-aside">
      <Today day={day} />
      <ScreenToday day={day} today={today} onReport={onReport} />
      <ProjectWeek week={app.projectWeek} projects={app.projects?.projects ?? []} />
      <Tags feed={feed} inItems={inItems} />
    </aside>
  );
}

function Section({ title, link, children }: { title: string; link?: { label: string; href: string }; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="btd-aside-section">
      <h2 className="btd-aside-heading"><span>{title}</span>{link && <a href={link.href} className="btd-aside-link">{link.label}</a>}</h2>
      {children}
    </section>
  );
}

function Today({ day }: { day: CalendarDay | null | undefined }) {
  const events = (day?.events ?? []).slice().sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
  const now = Date.now();
  return (
    <Section title="Today" link={{ label: 'Calendar', href: '#calendar' }}>
      {day === undefined ? <p className="btd-aside-quiet"><LoadingDots>Loading events</LoadingDots></p>
        : !events.length ? <p className="btd-aside-quiet">No events today.</p>
        : <ul className="btd-arrive space-y-1">
          {events.map((e) => {
            const past = !e.allDay && Date.parse(e.end) < now;
            return (
              <li key={e.id} className="btd-aside-event" data-past={past || undefined}
                onContextMenu={menu(() => [e.meeting && { label: 'Join Meeting', run: () => { window.open(e.meeting!, '_blank', 'noopener'); } },
                  e.link && { label: 'Open in Google Calendar', run: () => { window.open(e.link!, '_blank', 'noopener'); } },
                  { label: 'Copy Title', run: () => copyText(e.title) }])}>
                <span className="btd-event-dot" style={{ background: calendarColor(e) }} />
                <span className="w-16 shrink-0 tabular-nums text-secondary">{e.kind === 'workingLocation' ? 'Working' : e.allDay ? 'All day' : time(e.start)}</span>
                <span className="min-w-0 truncate text-primary">{e.kind === 'workingLocation' ? `from ${e.title}` : e.title}</span>
                {e.meeting && !past && <a href={e.meeting} target="_blank" rel="noopener noreferrer" className="btd-aside-link ml-auto shrink-0">Join</a>}
              </li>
            );
          })}
        </ul>}
    </Section>
  );
}

function ScreenToday({ day, today, onReport }: { day: CalendarDay | null | undefined; today: string; onReport: (date: string) => void }) {
  const total = day?.screenTime?.total ?? 0;
  const categories = useMemo(() => categoryParts(day?.screenTime?.categories ?? {}).sort((a, b) => b.seconds - a.seconds), [day]);
  return (
    <Section title="Screen time">
      {day === undefined ? <p className="btd-aside-quiet"><LoadingDots>Loading screen time</LoadingDots></p>
        : total > 0 ? <div className="btd-arrive"><ScreenTimeSummary total={total} categories={categories} score={day?.score ?? null} /></div>
        : <p className="btd-aside-quiet">Nothing recorded yet today. The Mac records screen time.</p>}
      <div className="mt-3 flex gap-2">
        <Button onClick={() => onReport(today)}>Day report</Button>
        <a href="#screentime" className="btd-button btd-button-quiet">Screen time</a>
      </div>
    </Section>
  );
}

function ProjectWeek({ week, projects }: { week: Store['current']['projectWeek']; projects: { tag: string; name?: string | null; color: string }[] }) {
  if (!week) return null;
  const unassigned = week.unassigned.reduce((n, u) => n + u.seconds, 0);
  const rows = week.projects.map((p) => {
    const own = projects.find((x) => projectKey(x.tag) === projectKey(p.project));
    return { key: p.project, name: own?.name ?? '#' + p.project, color: own?.color ?? 'var(--geist-gray-500)', seconds: p.seconds };
  }).sort((a, b) => b.seconds - a.seconds);
  if (!rows.length && !unassigned) return null;
  const max = Math.max(1, ...rows.map((r) => r.seconds), unassigned);
  const bar = (key: string, name: string, color: string, seconds: number) => (
    <li key={key} className="btd-aside-bar">
      <span className="flex items-center gap-2"><span className="size-2 shrink-0 rounded-full" style={{ background: color }} /><span className="min-w-0 flex-1 truncate text-secondary">{name}</span>
        <span className="tabular-nums text-tertiary">{formatScreenDuration(seconds)}</span></span>
      <span className="btd-aside-track"><span style={{ width: `${(seconds / max) * 100}%`, background: color }} /></span>
    </li>
  );
  return (
    <Section title="This week by project" link={{ label: 'Screen time', href: '#screentime' }}>
      <ul className="space-y-2">
        {rows.map((r) => bar(r.key, r.name, r.color, r.seconds))}
        {unassigned > 0 && bar('', 'Unassigned', 'var(--geist-gray-500)', unassigned)}
      </ul>
    </Section>
  );
}

/**
 * Tags on open work items: projects first, as the add row's #tag names them (#ip, #calc), then
 * labels by name across projects. A project opens Work items on that project; a label opens
 * Work items filtered to it.
 */
function Tags({ feed, inItems }: { feed: WorkItemFeed; inItems: (params: Record<string, string>, projectId?: string | null) => void }) {
  const tags = useMemo(() => {
    const open = feed.items.filter((i) => !isClosedGroup(feed.states.find((s) => s.id === i.state_id)?.group ?? 'backlog'));
    type Tag = { key: string; name: string; color: string; count: number; open: () => void };
    const projects: Tag[] = feed.projects.filter((p) => !p.archived_on).map((p) => ({
      key: 'project:' + p.id, name: projectKey(p.identifier), color: p.color,
      count: open.filter((i) => i.project_id === p.id).length, open: () => inItems({}, p.id) }));
    const byName = new Map<string, Tag>();
    for (const label of feed.labels) {
      const key = label.name.trim().toLowerCase();
      const count = open.filter((i) => i.label_ids.includes(label.id)).length;
      const seen = byName.get(key);
      if (seen) seen.count += count;
      else byName.set(key, { key: 'label:' + key, name: label.name.trim(), color: label.color, count, open: () => inItems({ label: key }) });
    }
    const order = (a: Tag, b: Tag) => b.count - a.count || a.name.localeCompare(b.name);
    return [...projects.sort(order), ...[...byName.values()].sort(order)];
  }, [feed, inItems]);
  return (
    <Section title="Tags" link={{ label: 'Work items', href: '#items' }}>
      {!tags.length ? <p className="btd-aside-quiet">No tags yet. Add one with #tag in the add row.</p> : (
        <ul className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <li key={t.key}>
              <button type="button" className="btd-aside-tag" onClick={t.open} title={`Open work items tagged #${t.name}`}
                onContextMenu={menu(() => [{ label: 'Open in Work Items', run: t.open }, { label: 'Copy Tag', detail: '#' + t.name, run: () => copyText('#' + t.name) }])}>
                <span className="size-2 shrink-0 rounded-full" style={{ background: t.color }} />#{t.name}<span className="text-tertiary tabular-nums">{t.count}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
