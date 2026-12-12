/**
 * Projects & time: projects (each holds work items and collects time), the date-ranged
 * rules that send screen time to them, and rules suggested from repeated hand assignments
 * (docs/PROJECTS.md). The same server state the Mac edits.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { confirmAction } from '../../ui/banners';
import { Menu, MenuTrigger, MenuContent, MenuItem } from '@makeplane/propel/components/menu';
import { projectKey, type ProjectRule, type RuleKind, type RuleSuggestion } from '@btd/shared/projects';
import { formatDuration, type ProjectsState } from '../../api';
import type { Store } from '../../store';
import type { ItemsStore } from '../../ui/items/store';
import { localDay } from '../../ui/items/model';
import { Button, Group, Input, Note, Row, Toggle, message } from './parts';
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

export function ProjectsSettings({ store, items, view = 'projects' }: { store: Store; items: ItemsStore; view?: 'projects' | 'rules' }) {
  const state: ProjectsState = useSyncExternalStore(store.subscribe.bind(store), () => store.current).projects ?? { projects: [], rules: [] };
  const [suggestions, setSuggestions] = useState<RuleSuggestion[]>([]);
  const [note, setNote] = useState<{ text: string; tone?: 'error' } | null>(null);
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

  const [tag, setTag] = useState('');
  const [editing, setEditing] = useState<{ tag: string; kind: 'name' | 'tag'; value: string } | null>(null);
  const [rule, setRule] = useState({ kind: 'site' as RuleKind, pattern: '', project: '', from: today, idle: false });
  const open = state.projects.filter((p) => !p.archivedOn);
  const rowId = (tag: string) => 'settings-project-' + projectKey(tag);
  const finishEdit = (tag: string) => {
    setEditing(null);
    requestAnimationFrame(() => document.getElementById(rowId(tag))?.focus());
  };
  const ruleProject = rule.project || open[0]?.tag || '';

  return (<>
    {note && <Note text={note.text} tone={note.tone} />}
    {view === 'projects' && <>
    {[{title:'Projects', projects:open}, {title:'Archived', projects:state.projects.filter(p => p.archivedOn)}]
      .filter(group => group.projects.length || group.title === 'Projects')
      .map(group => <Group key={group.title} title={group.title}>
      {group.projects.map((project) => {
        const count = state.rules.filter((r) => projectKey(r.project) === projectKey(project.tag)).length;
        return (
          <div key={project.tag} id={rowId(project.tag)} className="btd-project-setting" tabIndex={-1} ref={row => {
            if (row && location.hash.toLowerCase() === ('#settings/projects/projects/' + encodeURIComponent(project.tag)).toLowerCase()
              && !row.contains(document.activeElement) && document.activeElement === document.body) row.focus();
          }}>
            <div className="btd-project-overview">
              <div className="btd-project-identity">
                <ColorPicker quiet label={`Colour of #${project.tag}`} value={project.color} onChange={(color) => void write('update', { tag: project.tag, color })} />
                <div><h4>{project.name ?? `#${project.tag}`}</h4><p>#{project.tag} · {count === 1 ? '1 rule' : `${count} rules`}</p></div>
              </div>
              <div className="btd-project-actions">
                <Menu>
                  <MenuTrigger render={<Button aria-label={`More actions for ${project.name ?? project.tag}`}>•••</Button>} />
                  <MenuContent align="end" data-set-project-menu="">
                    <MenuItem label="Rename" onClick={() => setEditing({ tag: project.tag, kind: 'name', value: project.name ?? '' })} />
                    <MenuItem label="Change color" onClick={() => requestAnimationFrame(() =>
                      document.getElementById(rowId(project.tag))?.querySelector<HTMLButtonElement>('.btd-swatch-button')?.click())} />
                    <MenuItem label="Edit identifier" onClick={() => setEditing({ tag: project.tag, kind: 'tag', value: project.tag })} />
                    <MenuItem label={project.archivedOn ? 'Unarchive project' : 'Archive project'} onClick={() => void write('update', project.archivedOn ? { tag: project.tag, archived: false } : { tag: project.tag, archived: true, date: today })} />
                    <MenuItem label="Remove project" onClick={async () => {
                      if (await confirmAction({ label: `Remove ${project.name ?? '#' + project.tag}? Its rules are deleted and its recorded time becomes unassigned.`, confirm: 'Remove Project' })) void write('demote', { tag: project.tag });
                    }} />
                  </MenuContent>
                </Menu>
              </div>
            </div>
            {editing?.tag === project.tag && <form className="btd-project-editor" onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); finishEdit(project.tag); } }} onSubmit={async (e) => {
              e.preventDefault(); const value = editing.value.trim();
              if (editing.kind === 'tag' && !value.replace(/^#/, '')) return;
              const ok = editing.kind === 'name' ? await write('update', { tag: project.tag, name: value || null })
                : await write('rename', { tag: project.tag, to: value.replace(/^#/, '') });
              if (ok) finishEdit(editing.kind === 'tag' ? value.replace(/^#/, '') : project.tag);
            }}>
              <label htmlFor={`project-edit-${project.tag}`}>{editing.kind === 'name' ? 'Project name' : 'Project identifier'}</label>
              <Input id={`project-edit-${project.tag}`} autoFocus value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })} />
              {editing.kind === 'tag' && <p>Changing the identifier also updates work item keys and time attribution rules.</p>}
              <div><Button tone="primary" type="submit">Save</Button><Button tone="quiet" onClick={() => finishEdit(project.tag)}>Cancel</Button></div>
            </form>}
          </div>
        );
      })}
      {group.title === 'Projects' && <Row wide label="Add a project" help="A project holds work items and collects time. Its tag is one word and prefixes its work item keys.">
        <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); const t = tag.trim().replace(/^#/, ''); if (t && await write('promote', { tag: t })) setTag(''); }}>
          <Input aria-label="Tag of the new project" placeholder="reading" value={tag} onChange={(e) => setTag(e.target.value)} />
          <Button type="submit">Add</Button>
        </form>
      </Row>}
    </Group>)}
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
          <span className="text-secondary">→</span>
          <select aria-label="Project" value={ruleProject} onChange={(e) => setRule({ ...rule, project: e.target.value })} className={select}>
            {open.map((p) => <option key={p.tag} value={p.tag}>#{p.tag}</option>)}
          </select>
        </Row>
        <Row label="Applies from">
          <Input type="date" aria-label="Applies from" value={rule.from} onChange={(e) => setRule({ ...rule, from: e.target.value })} />
          <label className="flex items-center gap-1.5 text-body-sm-regular text-secondary"><Toggle label="Counts while idle" checked={rule.idle} onChange={(idle) => setRule({ ...rule, idle })} />Counts while idle</label>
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
