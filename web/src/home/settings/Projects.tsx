/**
 * Projects & time: projects (each holds work items and collects time), the date-ranged
 * rules that send screen time to them, and rules suggested from repeated hand assignments
 * (docs/PROJECTS.md). The same server state the Mac edits.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { confirmAction } from '../../ui/banners';
import { Menu, MenuTrigger, MenuContent, MenuItem } from '@makeplane/propel/components/menu';
import { isClosedGroup } from '@btd/shared/work-items';
import { projectKey, type ProjectRule, type RuleKind, type RuleSuggestion } from '@btd/shared/projects';
import { formatDuration, type ProjectsState } from '../../api';
import type { Store } from '../../store';
import type { ItemsStore } from '../../ui/items/store';
import { localDay } from '../../ui/items/model';
import { Button, Fold, Group, Input, Note, Row, Toggle, message } from './parts';
import { ColorPicker } from '../../ui/ColorPicker';

const KINDS: { kind: RuleKind; label: string; hint: string }[] = [
  { kind: 'site', label: 'Site', hint: 'webwork.jhu.edu or github.com/jhu-ip/' },
  { kind: 'app', label: 'App', hint: 'com.granola.app or Granola' },
  { kind: 'title', label: 'Title contains', hint: 'Problem set' },
  { kind: 'repo', label: 'Git repo', hint: 'github.com/jhu-ip/' },
  { kind: 'path', label: 'File path', hint: '/Users/you/Vault/Calc III/' },
];
const kindLabel = (kind: RuleKind) => KINDS.find((k) => k.kind === kind)!.label;
const yesterday = (day: string) => new Date(Date.parse(day + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
/** A rule is on today when it has no end, or ends today or later. */
export const ruleOn = (rule: Pick<ProjectRule, 'to'>, today: string) => rule.to === null || rule.to >= today;
const select = 'btd-field';
/** The project `#settings/projects/projects/<tag>` names, as Tasks' Project settings links to it. */
const isNamed = (tag: string) => location.hash.toLowerCase() === `#settings/projects/projects/${encodeURIComponent(tag)}`.toLowerCase();
type Project = ProjectsState['projects'][number];

export function ProjectsSettings({ store, items, view = 'projects' }: { store: Store; items: ItemsStore; view?: 'projects' | 'rules' }) {
  const state: ProjectsState = useSyncExternalStore(store.subscribe.bind(store), () => store.current).projects ?? { projects: [], rules: [] };
  const [suggestions, setSuggestions] = useState<RuleSuggestion[]>([]);
  const [note, setNote] = useState<{ text: string; tone?: 'error' } | null>(null);
  const feed = useSyncExternalStore(items.subscribe, items.snapshot).feed;
  const today = localDay();
  useEffect(() => {
    void store.refreshProjects();
    store.api.projectSuggestions(today).then(setSuggestions).catch(() => setSuggestions([]));
  }, [store, today]);
  const write = async (route: string, body: unknown) => {
    setNote({ text: 'Saving…' });
    try { await store.writeProjects(route, body); setNote(null); void items.refresh(); return true; }
    catch (e) { setNote({ text: message(e), tone: 'error' }); return false; }
  };

  const [adding, setAdding] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ tag: string; kind: 'name' | 'tag'; value: string } | null>(null);
  const [rule, setRule] = useState({ kind: 'site' as RuleKind, pattern: '', project: '', from: today, idle: false });
  const open = state.projects.filter((p) => !p.archivedOn);
  const archived = state.projects.filter((p) => p.archivedOn);
  const rowId = (tag: string) => 'settings-project-' + projectKey(tag);
  const finishEdit = (tag: string) => {
    setEditing(null);
    requestAnimationFrame(() => document.getElementById(rowId(tag))?.focus());
  };
  const ruleProject = rule.project || open[0]?.tag || '';

  const closed = new Set(feed?.states.filter((x) => isClosedGroup(x.group)).map((x) => x.id));
  const openTasks = (project: Project) => {
    const id = feed?.projects.find((p) => projectKey(p.identifier) === projectKey(project.tag))?.id;
    return id ? feed!.items.filter((i) => i.project_id === id && !closed.has(i.state_id)).length : 0;
  };
  /** One quiet line per project: its dot, its name and what it holds. Everything you can do to it is in one menu. */
  const projectRow = (project: Project) => {
    const name = project.name ?? project.tag;
    const rules = state.rules.filter((r) => projectKey(r.project) === projectKey(project.tag)).length;
    const tasks = openTasks(project);
    const facts = [`#${project.tag}`, tasks && `${tasks} open`, rules && (rules === 1 ? '1 time rule' : `${rules} time rules`)].filter(Boolean).join(' · ');
    const edit = editing?.tag === project.tag ? editing : null;
    return (
      <div key={project.tag} id={rowId(project.tag)} className="btd-project-setting" tabIndex={-1} ref={row => {
        if (row && isNamed(project.tag) && !row.contains(document.activeElement) && document.activeElement === document.body) row.focus();
      }}>
        {edit ? <form className="btd-project-editor" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); finishEdit(project.tag); } }} onSubmit={async (e) => {
          e.preventDefault(); const value = edit.value.trim();
          if (edit.kind === 'tag' && !value.replace(/^#/, '')) return;
          const ok = edit.kind === 'name' ? await write('update', { tag: project.tag, name: value || null })
            : await write('rename', { tag: project.tag, to: value.replace(/^#/, '') });
          if (ok) finishEdit(edit.kind === 'tag' ? value.replace(/^#/, '') : project.tag);
        }}>
          <label htmlFor={`project-edit-${project.tag}`}>{edit.kind === 'name' ? 'Project name' : 'Project identifier'}</label>
          <Input id={`project-edit-${project.tag}`} autoFocus value={edit.value} onChange={(e) => setEditing({ ...edit, value: e.target.value })} />
          {edit.kind === 'tag' && <p>Changing the identifier also updates work item keys and time attribution rules.</p>}
          <div><Button tone="primary" type="submit">Save</Button><Button tone="quiet" onClick={() => finishEdit(project.tag)}>Cancel</Button></div>
        </form> : <div className="btd-project-overview">
          <ColorPicker quiet label={`Color of ${name}`} value={project.color} onChange={(color) => void write('update', { tag: project.tag, color })} />
          <div className="btd-project-identity"><h4>{name}</h4><p>{facts}</p></div>
          <Menu>
            <MenuTrigger render={<Button aria-label={`More actions for ${name}`} className="set-dots">•••</Button>} />
            <MenuContent data-set-project-menu="" align="end">
              <MenuItem label="Rename" onClick={() => setEditing({ tag: project.tag, kind: 'name', value: project.name ?? '' })} />
              <MenuItem label="Change color" onClick={() => requestAnimationFrame(() => document.getElementById(rowId(project.tag))?.querySelector<HTMLButtonElement>(".btd-swatch-button")?.click())} />
              <MenuItem label="Edit identifier" onClick={() => setEditing({ tag: project.tag, kind: 'tag', value: project.tag })} />
              <MenuItem label={project.archivedOn ? 'Unarchive' : 'Archive'} onClick={() => void write('update', project.archivedOn ? { tag: project.tag, archived: false } : { tag: project.tag, archived: true, date: today })} />
              <MenuItem label="Remove" onClick={async () => {
                if (await confirmAction({ label: `Remove ${name}? Its rules are deleted and its recorded time becomes unassigned.`, confirm: 'Remove Project' })) void write('demote', { tag: project.tag });
              }} />
            </MenuContent>
          </Menu>
        </div>}
      </div>
    );
  };

  return (<>
    {note && <Note text={note.text} tone={note.tone} />}
    {view === 'projects' && <>
      <Group title={open.length === 1 ? '1 project' : `${open.length} projects`}>
        {open.map(projectRow)}
        {!open.length && <p className="set-none">No projects yet. A project holds tasks and collects time.</p>}
        {adding === null ? <p className="set-more"><Button onClick={() => setAdding('')}>Add a project</Button></p>
          : <form className="btd-project-editor" onSubmit={async (e) => { e.preventDefault(); const t = adding.trim().replace(/^#/, ''); if (t && await write('promote', { tag: t })) setAdding(null); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(null); } }}>
            <label htmlFor="project-add">New project</label>
            <Input id="project-add" autoFocus autoCapitalize="none" placeholder="reading" aria-describedby="project-add-help" value={adding} onChange={(e) => setAdding(e.target.value)} />
            <p id="project-add-help">One word. It starts the project's task keys, like READING-12.</p>
            <div><Button tone="primary" type="submit" disabled={!adding.trim()}>Add</Button><Button tone="quiet" onClick={() => setAdding(null)}>Cancel</Button></div>
          </form>}
      </Group>
      {archived.length > 0 && <Fold label="Archived" count={archived.length} open={archived.some((p) => isNamed(p.tag)) || undefined}>{archived.map(projectRow)}</Fold>}
    </>}

    {view === 'rules' && <>
    {suggestions.length > 0 && state.projects.length > 0 && (
      <Group title="Suggested rules">
        {suggestions.map((s) => (
          <Row key={s.kind + s.pattern + s.project} label={`${kindLabel(s.kind)} ${s.pattern} → #${s.project}`}
            help={`You put this into #${s.project} by hand ${s.periods} times (${formatDuration(s.seconds)}). The rule would start ${s.from}.`}>
            <Button onClick={async () => { if (await write('rules/create', { kind: s.kind, pattern: s.pattern, project: s.project, from: s.from })) setSuggestions((l) => l.filter((x) => x !== s)); }}>Create rule</Button>
            <Button tone="quiet" onClick={() => store.api.dismissProjectSuggestion(s).then(() => setSuggestions((l) => l.filter((x) => x !== s))).catch((e) => setNote({ text: message(e), tone: 'error' }))}>Not now</Button>
          </Row>
        ))}
      </Group>
    )}

    <Group title="Attribution rules">
      {state.rules.length === 0 && <Row label="No rules yet" help="Rules send matching screen time to a project, for example Site webwork.jhu.edu → #calc. A running timer or time you assign by hand always wins." />}
      {state.projects.flatMap((project) => state.rules.filter((r) => projectKey(r.project) === projectKey(project.tag)).map((r) => {
        const on = ruleOn(r, today);
        const dates = r.to === null ? `from ${r.from}` : r.to < r.from ? 'off' : `${r.from} to ${r.to}${on ? '' : ' · off'}`;
        return (
          <Row key={r.id} label={`${kindLabel(r.kind)} ${r.pattern}`} help={`→ #${r.project} · ${dates}${r.countsWhileIdle ? ' · counts while idle' : ''}`}>
            <Toggle checked={on} disabled={!!project.archivedOn} label={`${kindLabel(r.kind)} ${r.pattern}`} onChange={(value) => void write('rules/update', { id: r.id, to: value ? null : yesterday(today) })} />
            <Button tone="quiet" title="Removes it from past days too" onClick={async () => { if (await confirmAction({ label: 'Delete this rule, including from past days? Turning it off keeps past days.', confirm: 'Delete Rule' })) void write('rules/delete', { id: r.id }); }}>Delete</Button>
          </Row>
        );
      }))}
    </Group>

    {open.length > 0 && (
      <Group title="Add a rule">
        <Row wide label="Match" help="Plain text, case-insensitive, never a regular expression. An earlier start applies the rule to past days.">
          <select aria-label="Match" value={rule.kind} onChange={(e) => setRule({ ...rule, kind: e.target.value as RuleKind })} className={select}>
            {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
          <Input aria-label="Pattern" className="min-w-0 flex-1" placeholder={KINDS.find((k) => k.kind === rule.kind)!.hint} value={rule.pattern} onChange={(e) => setRule({ ...rule, pattern: e.target.value })} />
          </Row>
        <Row label="Project">
          <select aria-label="Project" value={ruleProject} onChange={(e) => setRule({ ...rule, project: e.target.value })} className={select}>
            {open.map((p) => <option key={p.tag} value={p.tag}>#{p.tag}</option>)}
          </select>
        </Row>
        <Row label="Applies from">
          <Input type="date" aria-label="Applies from" value={rule.from} onChange={(e) => setRule({ ...rule, from: e.target.value })} />
          </Row>
        <Row label="Counts while idle"><Toggle label="Counts while idle" checked={rule.idle} onChange={(idle) => setRule({ ...rule, idle })} /></Row>
        <Row label="Create rule">
          <Button tone="primary" onClick={async () => {
            if (!rule.pattern.trim()) return;
            if (await write('rules/create', { id: crypto.randomUUID(), kind: rule.kind, pattern: rule.pattern.trim(), project: ruleProject, from: rule.from || today, countsWhileIdle: rule.idle })) setRule({ ...rule, pattern: '' });
          }}>Add rule</Button>
        </Row>
      </Group>
    )}
    </>}
  </>);
}
