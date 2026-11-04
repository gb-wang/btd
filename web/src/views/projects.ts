/**
 * Settings › Projects: projects (promoted tags), the rules that send screen time to
 * them, and rules suggested from repeated hand assignments. The same server state the
 * Mac edits in Settings › Screen time (docs/PROJECTS.md).
 */
import { projectKey, type ProjectRule, type RuleKind, type RuleSuggestion } from '@btd/shared/projects';
import { el, mount } from '../dom';
import { formatDuration, type ProjectsState } from '../api';
import type { Store } from '../store';
import { keyOf } from '../tasks';
import { settingGroup, settingRow, toggle } from './serversettings';

const KINDS: { kind: RuleKind; label: string; hint: string }[] = [
  { kind: 'site', label: 'Site', hint: 'webwork.jhu.edu or github.com/jhu-ip/' },
  { kind: 'app', label: 'App', hint: 'com.granola.app or Granola' },
  { kind: 'title', label: 'Title contains', hint: 'Problem set' },
  { kind: 'repo', label: 'Git repo', hint: 'github.com/jhu-ip/' },
  { kind: 'path', label: 'File path', hint: '/Users/you/Vault/Calc III/' },
];
const COLORS = ['#4F6BED', '#E0803A', '#2E9E6B', '#B4529E', '#C9A227', '#3A9BB8', '#D0564B', '#7A6FD0'];
const label = (kind: RuleKind) => KINDS.find((k) => k.kind === kind)!.label;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const yesterday = (day: string) => new Date(Date.parse(day + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);

/** Rules on today when they have no end, or end today or later. */
export const ruleOn = (rule: Pick<ProjectRule, 'to'>, today: string) => rule.to === null || rule.to >= today;

export function projectsPage(store: Store): HTMLElement {
  const root = el('div', { class: 'btd-settings-stack' });
  const note = el('p', { class: 'btd-setting-note', 'aria-live': 'polite' });
  let suggestions: RuleSuggestion[] = [];
  const today = () => keyOf(new Date());

  const write = async (route: string, body: unknown) => {
    note.textContent = 'Saving…'; note.className = 'btd-setting-note';
    try {
      await store.writeProjects(route, body);
      note.textContent = ''; render();
      return true;
    } catch (error) { note.textContent = message(error); note.className = 'btd-setting-note is-error'; return false; }
  };

  const render = () => {
    const state: ProjectsState = store.current.projects ?? { projects: [], rules: [], taskProjects: [] };
    mount(root, note, projectsGroup(state), suggestionsGroup(state), rulesGroup(state), addRuleGroup(state));
  };

  const projectsGroup = (state: ProjectsState) => {
    const rows = state.projects.map((project) => {
      const color = el('select', { class: 'btd-input btd-setting-input', 'aria-label': `Color of #${project.tag}` },
        COLORS.map((c) => el('option', { value: c, text: c, selected: c === project.color }))) as HTMLSelectElement;
      color.style.borderLeft = `6px solid ${project.color}`;
      color.addEventListener('change', () => void write('update', { tag: project.tag, color: color.value }));
      const rename = el('button', { class: 'btd-button is-quiet', type: 'button', text: 'Rename', onclick: () => {
        const to = prompt(`Rename #${project.tag} and its tag on every task to:`, project.tag)?.trim().replace(/^#/, '');
        if (to && to !== project.tag) void write('rename', { tag: project.tag, to });
      } });
      const archive = el('button', { class: 'btd-button is-quiet', type: 'button', text: project.archivedOn ? 'Unarchive' : 'Archive',
        title: project.archivedOn ? 'Show it in pickers again' : 'Ends its rules today; history stays',
        onclick: () => void write('update', project.archivedOn ? { tag: project.tag, archived: false } : { tag: project.tag, archived: true, date: today() }) });
      const demote = el('button', { class: 'btd-button is-quiet', type: 'button', text: 'Make plain tag', onclick: () => {
        if (confirm(`Make #${project.tag} a plain tag? Its rules are deleted; the tag stays on its tasks.`)) void write('demote', { tag: project.tag });
      } });
      const count = state.rules.filter((r) => projectKey(r.project) === projectKey(project.tag)).length;
      return settingRow(`#${project.tag}`, `${count === 1 ? '1 rule' : `${count} rules`}${project.archivedOn ? ` · archived ${project.archivedOn}` : ''}`,
        el('div', { class: 'btd-setting-inline' }, [color, rename, archive, demote]));
    });
    const input = el('input', { class: 'btd-input btd-setting-input', placeholder: 'calc', 'aria-label': 'Tag to promote', list: 'btd-project-tags' }) as HTMLInputElement;
    const promote = () => { const tag = input.value.trim().replace(/^#/, ''); if (tag) void write('promote', { tag }); };
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); promote(); } });
    rows.push(settingRow('Promote a tag', 'A project is a tag that collects time: tasks with it, matching screen time and time you assign.',
      el('div', { class: 'btd-setting-inline' }, [input, el('datalist', { id: 'btd-project-tags' }, tagsFor().map((t) => el('option', { value: t }))),
        el('button', { class: 'btd-button', type: 'button', text: 'Promote', onclick: promote })])));
    return settingGroup('Projects', rows);
  };
  const tagsFor = () => {
    const state = store.current.projects;
    return [...new Set(store.current.tasks.filter((t) => !t.deletedAt).flatMap((t) => t.tags))]
      .filter((tag) => !state?.projects.some((p) => projectKey(p.tag) === projectKey(tag))).sort();
  };

  const suggestionsGroup = (state: ProjectsState) => {
    if (!suggestions.length || !state.projects.length) return null;
    return settingGroup('Suggested rules', suggestions.map((s) => settingRow(`${label(s.kind)} ${s.pattern} → #${s.project}`,
      `You put this into #${s.project} by hand ${s.periods} times (${formatDuration(s.seconds)}). The rule would start ${s.from}.`,
      el('div', { class: 'btd-setting-inline' }, [
        el('button', { class: 'btd-button', type: 'button', text: 'Create rule', onclick: async () => {
          if (await write('rules/create', { kind: s.kind, pattern: s.pattern, project: s.project, from: s.from })) { suggestions = suggestions.filter((x) => x !== s); render(); }
        } }),
        el('button', { class: 'btd-button is-quiet', type: 'button', text: 'Not now', onclick: async () => {
          try { await store.api.dismissProjectSuggestion(s); suggestions = suggestions.filter((x) => x !== s); render(); } catch (error) { note.textContent = message(error); }
        } }),
      ]))));
  };

  const rulesGroup = (state: ProjectsState) => {
    const rows: Node[] = [];
    for (const project of state.projects) {
      for (const rule of state.rules.filter((r) => projectKey(r.project) === projectKey(project.tag))) {
        const on = ruleOn(rule, today());
        const switchControl = toggle(on, `${label(rule.kind)} ${rule.pattern}`, (value) => void write('rules/update', { id: rule.id, to: value ? null : yesterday(today()) }));
        switchControl.disabled = !!project.archivedOn;
        const dates = rule.to === null ? `from ${rule.from}` : rule.to < rule.from ? 'off' : `${rule.from} to ${rule.to}${on ? '' : ' · off'}`;
        rows.push(settingRow(`${label(rule.kind)} ${rule.pattern}`, `→ #${rule.project} · ${dates}${rule.countsWhileIdle ? ' · counts while idle' : ''}`,
          el('div', { class: 'btd-setting-inline' }, [switchControl,
            el('button', { class: 'btd-button is-quiet', type: 'button', text: 'Delete', title: 'Removes it from past days too',
              onclick: () => { if (confirm('Delete this rule, including from past days? Turning it off keeps past days.')) void write('rules/delete', { id: rule.id }); } })])));
      }
    }
    if (!rows.length) rows.push(settingRow('No rules yet', 'Rules send matching screen time to a project, for example Site webwork.jhu.edu → #calc. A running timer or time you assign by hand always wins.', null));
    return settingGroup('Rules · most specific wins: file path › git repo › site › title › app', rows);
  };

  const addRuleGroup = (state: ProjectsState) => {
    const open = state.projects.filter((p) => !p.archivedOn);
    if (!open.length) return null;
    const kind = el('select', { class: 'btd-input btd-setting-input', 'aria-label': 'Match' }, KINDS.map((k) => el('option', { value: k.kind, text: k.label }))) as HTMLSelectElement;
    const pattern = el('input', { class: 'btd-input btd-setting-input', 'aria-label': 'Pattern', placeholder: KINDS[0]!.hint }) as HTMLInputElement;
    kind.addEventListener('change', () => { pattern.placeholder = KINDS.find((k) => k.kind === kind.value)!.hint; });
    const project = el('select', { class: 'btd-input btd-setting-input', 'aria-label': 'Project' }, open.map((p) => el('option', { value: p.tag, text: `#${p.tag}` }))) as HTMLSelectElement;
    const from = el('input', { class: 'btd-input btd-setting-input', type: 'date', value: today(), 'aria-label': 'Applies from' }) as HTMLInputElement;
    const idle = el('input', { type: 'checkbox', 'aria-label': 'Counts while idle' }) as HTMLInputElement;
    const add = el('button', { class: 'btd-button is-primary', type: 'button', text: 'Add rule', onclick: async () => {
      if (!pattern.value.trim()) { pattern.focus(); return; }
      if (await write('rules/create', { id: crypto.randomUUID(), kind: kind.value, pattern: pattern.value.trim(), project: project.value, from: from.value || today(), countsWhileIdle: idle.checked })) pattern.value = '';
    } });
    return settingGroup('Add a rule', [
      settingRow('Match', 'Plain text, case-insensitive, never a regular expression. An earlier start applies the rule to past days.',
        el('div', { class: 'btd-setting-inline' }, [kind, pattern, el('span', { text: '→' }), project]), { wide: true }),
      settingRow('Applies from', null, el('div', { class: 'btd-setting-inline' }, [from, el('label', { class: 'btd-setting-inline' }, [idle, 'Counts while idle']), add])),
    ]);
  };

  render();
  void (async () => {
    await store.refreshProjects();
    try { suggestions = await store.api.projectSuggestions(today()); } catch { suggestions = []; }
    render();
  })();
  return root;
}
