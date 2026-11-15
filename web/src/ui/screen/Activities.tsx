/**
 * A day's activities: a tree of where the time went beside a vertical timeline of the
 * day (docs/DESIGN.md#screen-time). The tree reads Unified (app › where › title), By
 * category or Chronological. The timeline shows category, app and activity lanes, plus
 * projects when attribution is on; choosing a block or an hour narrows the tree to it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRightOutline, CloseOutline, LinkOutline, FileOutline } from '@makeplane/propel/icons';
import { formatScreenDuration } from '@btd/shared/screen-time';
import type { DayAttribution } from '@btd/shared/projects';
import { CATEGORY_COLORS } from './colors';
import { Tree, TreeGroup, TreeItem, TreeItemIndicator, TreeItemLabel } from '@ui-sdk/react/tree';
import { SegmentedControl } from '../primitives';
import type { RuleKind } from '@btd/shared/projects';
import { menu } from '../menu/ContextMenu';
import { copyText, groups, type MenuEntries } from '../menu/model';

/** What a rule made from an activity matches. */
export type RuleTarget = { kind: RuleKind; pattern: string };
type Rules = { projects: { tag: string; name: string; color: string }[]; add: (target: RuleTarget, tag: string) => void } | null;

/** "Count toward project ›" for one app, site, file or title. */
function ruleEntries(rules: Rules, target: RuleTarget | null, what: string): MenuEntries {
  if (!rules || !target) return [];
  return [{ kind: 'submenu', label: `Count ${what} Toward`, items: rules.projects.map((p) => ({
    label: p.name, icon: <span className="size-2 rounded-full" style={{ background: p.color }} />, run: () => rules.add(target, p.tag) })) }];
}
/** The rule a tree row would make: an app by bundle, a page by site, a file by path, a window by title. */
function ruleOf(node: ActivityNode): { target: RuleTarget; what: string } | null {
  if (node.kind === 'app' && node.bundleId) return { target: { kind: 'app', pattern: node.bundleId }, what: 'App' };
  if (node.kind === 'place') return /^~|^\//.test(node.label) ? { target: { kind: 'path', pattern: node.label }, what: 'Folder' } : { target: { kind: 'site', pattern: node.label }, what: 'Site' };
  if (node.kind === 'title') return { target: { kind: 'title', pattern: node.label }, what: 'Title' };
  return null;
}
import { activityTree, appRuns, projectSegments, timelineWindow, type ActivityNode, type ActivityView, type Range, type ScreenDay } from './model';

const HOUR_PX = 56;
const LOCALE = typeof navigator === 'undefined' ? 'en-US' : navigator.language;
const clock = (s: number) => new Date(s * 1000).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
const hourLabel = (s: number) => new Date(s * 1000).toLocaleTimeString(LOCALE, { hour: 'numeric' });
const colorOf = (category: string) => CATEGORY_COLORS[category] ?? CATEGORY_COLORS.other!;
const VIEWS = [{ value: 'unified', label: 'Unified' }, { value: 'category', label: 'By category' }, { value: 'chronological', label: 'Chronological' }] as const;

export function Activities({ day, attribution, projectColor, projectName, AppIcon, rules = null }: {
  day: ScreenDay; attribution: DayAttribution | null; rules?: Rules;
  projectColor: (tag: string | null) => string; projectName: (tag: string) => string;
  AppIcon: (props: { bundleId: string }) => React.ReactNode;
}) {
  const [view, setView] = useState<ActivityView>(() => (localStorage.getItem('btd.screen.activities') as ActivityView) || 'unified');
  const [range, setRange] = useState<(Range & { label: string }) | null>(null);
  const [shownAll, setShownAll] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => { localStorage.setItem('btd.screen.activities', view); }, [view]);
  useEffect(() => { setRange(null); setShownAll(new Set()); }, [day.date]);
  const tree = useMemo(() => activityTree(day.blocks, view, range), [day.blocks, view, range?.start, range?.end]);
  const total = tree.reduce((n, t) => n + t.seconds, 0);

  return (
    <section aria-labelledby="activities-title" className="btd-activities">
      <header className="btd-activities-header">
        <h3 id="activities-title">{range ? 'Selected' : 'All activities'}: {formatScreenDuration(total)}</h3>
        {range && (
          <span className="btd-chip" data-ok>
            <span className="btd-chip-kind">Range</span>{range.label}
            <button type="button" aria-label="Show the whole day" onClick={() => setRange(null)}><CloseOutline /></button>
          </span>
        )}
        <span className="flex-1" />
        <SegmentedControl label="Group activities" value={view} onChange={setView} options={VIEWS} />
      </header>
      <div className="btd-activities-body">
        {tree.length === 0
          ? <div className="btd-activity-tree"><p className="p-4 text-body-sm-regular text-secondary">Nothing recorded in this range.</p></div>
          : <Tree key={`${view}|${range?.start ?? ''}|${range?.end ?? ''}`} aria-label="Activities" mode="none" className="btd-activity-tree"
              defaultExpanded={tree.slice(0, 3).map((n) => n.id)}
              onAction={(value) => { if (value.startsWith(MORE)) setShownAll((all) => new Set(all).add(value.slice(MORE.length))); }}>
              {tree.map((node) => <ActivityItem key={node.id} node={node} shownAll={shownAll} AppIcon={AppIcon} rules={rules} onRange={setRange} />)}
            </Tree>}
        <DayLanes day={day} attribution={attribution} projectColor={projectColor} projectName={projectName} AppIcon={AppIcon}
          range={range} onRange={setRange} rules={rules} />
      </div>
    </section>
  );
}

const SHOWN = 8;
const MORE = 'more:';
function ActivityItem({ node, shownAll, AppIcon, rules, onRange }: { node: ActivityNode; shownAll: ReadonlySet<string>; AppIcon: (p: { bundleId: string }) => React.ReactNode;
  rules: Rules; onRange: (r: (Range & { label: string }) | null) => void }) {
  const rule = ruleOf(node);
  const onContextMenu = menu(() => groups(
    [node.kind === 'block' && node.start != null && { label: 'Show This Range', run: () => onRange({ start: node.start!, end: node.end!, label: `${clock(node.start!)} – ${clock(node.end!)}` }) }],
    ruleEntries(rules, rule?.target ?? null, rule?.what ?? ''),
    [{ label: node.kind === 'place' ? (/^~|^\//.test(node.label) ? 'Copy Path' : 'Copy Address') : 'Copy Name', run: () => copyText(node.label) },
      { label: 'Copy Time', detail: formatScreenDuration(node.seconds), run: () => copyText(formatScreenDuration(node.seconds)) }],
  ));
  const all = shownAll.has(node.id);
  const kids = all ? node.children : node.children.slice(0, SHOWN);
  const icon = node.kind === 'category' || node.kind === 'block'
    ? <span className="btd-activity-swatch" style={{ background: colorOf(node.category) }} />
    : node.kind === 'app' ? <AppIcon bundleId={node.bundleId!} />
    : node.kind === 'place' ? (/^~|^\//.test(node.label) ? <FileOutline className="size-3.5 text-tertiary" /> : <LinkOutline className="size-3.5 text-tertiary" />)
    : <span className="btd-activity-dot" />;
  return (
    <TreeItem value={node.id} label={node.label}>
      <TreeItemLabel className="btd-activity-row" onContextMenu={onContextMenu}>
        <span className="btd-activity-time">{formatScreenDuration(node.seconds)}</span>
        {node.children.length > 0
          ? <TreeItemIndicator className="btd-activity-chevron"><ChevronRightOutline aria-hidden /></TreeItemIndicator>
          : <span className="btd-activity-chevron" />}
        <span className="btd-activity-icon" aria-hidden>{icon}</span>
        <span className={`btd-activity-label${node.kind === 'title' || node.kind === 'place' ? ' is-detail' : ''}`}>{node.label}</span>
        {node.kind === 'block' && node.start != null && <span className="btd-activity-when">{clock(node.start)} – {clock(node.end!)}</span>}
      </TreeItemLabel>
      {node.children.length > 0 && (
        <TreeGroup>
          {kids.map((c) => <ActivityItem key={c.id} node={c} shownAll={shownAll} AppIcon={AppIcon} rules={rules} onRange={onRange} />)}
          {!all && node.children.length > SHOWN && (
            <TreeItem value={MORE + node.id}>
              <TreeItemLabel className="btd-activity-row btd-activity-more">Show {node.children.length - SHOWN} more</TreeItemLabel>
            </TreeItem>
          )}
        </TreeGroup>
      )}
    </TreeItem>
  );
}

/** The day top to bottom: hour rules, then category, app, activity and project lanes. */
function DayLanes({ day, attribution, projectColor, projectName, AppIcon, range, onRange, rules }: {
  day: ScreenDay; attribution: DayAttribution | null; projectColor: (tag: string | null) => string; projectName: (tag: string) => string;
  AppIcon: (p: { bundleId: string }) => React.ReactNode; range: Range | null; onRange: (r: (Range & { label: string }) | null) => void; rules: Rules;
}) {
  const summary = day.summary!;
  const window = timelineWindow(day.dayStart!, day.dayEnd!, summary.first, summary.last);
  const hours: number[] = [];
  for (let t = window.start; t < window.end; t += 3600) hours.push(t);
  const height = ((window.end - window.start) / 3600) * HOUR_PX;
  const y = (t: number) => ((Math.min(Math.max(t, window.start), window.end) - window.start) / 3600) * HOUR_PX;
  const box = (s: { start: number; end: number }) => ({ top: y(s.start), height: Math.max(2, y(s.end) - y(s.start)) });
  const runs = useMemo(() => appRuns(day.blocks), [day.blocks]);
  const projects = attribution ? projectSegments(attribution.pieces) : [];
  const scroller = useRef<HTMLDivElement>(null);
  // Open at the first activity rather than the top of the window.
  useEffect(() => { if (scroller.current && summary.first) scroller.current.scrollTop = Math.max(0, y(summary.first) - 16); }, [day.date]);
  const now = Date.now() / 1000;
  const same = (r: Range) => range?.start === r.start && range?.end === r.end;

  return (
    <div className="btd-lanes" ref={scroller}>
      <div className="btd-lanes-head" aria-hidden>
        <span /><span /><span /><span>Activities</span>{attribution && <span>Projects</span>}
      </div>
      <div className="btd-lanes-grid" data-projects={attribution ? true : undefined} style={{ height }}>
        <div className="btd-lane-hours">
          {hours.map((t) => (
            <button key={t} type="button" style={{ top: y(t), height: HOUR_PX }} aria-pressed={same({ start: t, end: t + 3600 })}
              aria-label={`Show ${hourLabel(t)} to ${hourLabel(t + 3600)}`}
              onContextMenu={menu(() => [same({ start: t, end: t + 3600 })
                ? { label: 'Show the Whole Day', run: () => onRange(null) }
                : { label: 'Show This Hour', run: () => onRange({ start: t, end: t + 3600, label: `${clock(t)} – ${clock(t + 3600)}` }) }])}
              onClick={() => onRange(same({ start: t, end: t + 3600 }) ? null : { start: t, end: t + 3600, label: `${clock(t)} – ${clock(t + 3600)}` })}>
              {hourLabel(t)}
            </button>
          ))}
        </div>
        <div className="btd-lane btd-lane-rules" aria-hidden>{hours.map((t) => <i key={t} style={{ top: y(t) }} />)}</div>
        <div className="btd-lane btd-lane-category" aria-hidden>
          {runs.map((r) => <span key={r.start} style={{ ...box(r), background: colorOf(r.category) }} />)}
        </div>
        <div className="btd-lane btd-lane-apps" aria-hidden>
          {runs.filter((r) => r.end - r.start >= 120).map((r) => (
            <span key={r.start} style={box(r)} title={`${r.appName} · ${clock(r.start)} – ${clock(r.end)}`}><AppIcon bundleId={r.bundleId} /></span>
          ))}
        </div>
        <div className="btd-lane btd-lane-activities">
          {day.blocks.map((b) => {
            const pos = box(b);
            const selected = same(b);
            return (
              <button key={b.start} type="button" className="btd-activity-block" aria-pressed={selected}
                style={{ ...pos, ['--c' as string]: colorOf(b.category) }}
                title={`${clock(b.start)} – ${clock(b.end)} · ${b.summary}`}
                aria-label={`${clock(b.start)} to ${clock(b.end)}, ${formatScreenDuration(b.activeSeconds)}: ${b.summary}`}
                onContextMenu={menu(() => groups(
                  [selected ? { label: 'Show the Whole Day', run: () => onRange(null) } : { label: 'Show This Range', run: () => onRange({ start: b.start, end: b.end, label: `${clock(b.start)} – ${clock(b.end)}` }) }],
                  ruleEntries(rules, { kind: 'app', pattern: b.bundleId }, 'App'),
                  [{ label: 'Copy Summary', run: () => copyText(b.summary) },
                    { label: 'Copy Time', detail: `${clock(b.start)} – ${clock(b.end)}`, run: () => copyText(`${clock(b.start)} – ${clock(b.end)}`) }],
                ))}
                onClick={() => onRange(selected ? null : { start: b.start, end: b.end, label: `${clock(b.start)} – ${clock(b.end)}` })}>
                {pos.height >= 18 && <span>{b.summary}</span>}
              </button>
            );
          })}
        </div>
        {attribution && (
          <div className="btd-lane btd-lane-projects">
            {projects.map((p) => {
              const pos = box(p);
              return (
                <span key={p.key + p.start} style={{ ...pos, ['--c' as string]: projectColor(p.key || null) }} title={`${clock(p.start)} – ${clock(p.end)} · ${p.key ? projectName(p.key) : 'Unassigned'}`}>
                  {pos.height >= 18 && (p.key ? projectName(p.key) : 'Unassigned')}
                </span>
              );
            })}
          </div>
        )}
        {now > window.start && now < window.end && <div className="btd-lane-now" style={{ top: y(now) }} aria-hidden />}
      </div>
    </div>
  );
}
