import { useEffect, useState } from 'react';
import type { GoogleStatus } from '../../api';
import { calendarSets, useCalendarSets } from '../../ui/calendar/sets';
import { addZone, LOCAL_ZONE, MAX_ZONES, removeZone, useExtraZones } from '../../ui/calendar/zones';
import { pageData, useFeed } from '../pages/data';
import { savedTaskFilters, saveView, useView } from '../prefs';
import { SunPlace } from './CalendarFiles';
import { Button, Group, Row, Toggle } from './parts';

function Choice({ label, value, options, change }: { label: string; value: string; options: [string,string][]; change(v: string): void }) {
  return <Row label={label}><select className="btd-field" aria-label={label} value={value} onChange={e => change(e.target.value)}>
    {options.map(([id,name]) => <option key={id} value={id}>{name}</option>)}
  </select></Row>;
}
function Preference({ label, field, options }: {label: string; field: Parameters<typeof useView>[0]; options: [string,string][]}) {
  const value = useView(field, options[0]![0]);
  const choices: [string,string][] = options.some(([id]) => id === value) ? options : [...options,[value, 'Previously saved: '+value]];
  return <Choice label={label} value={value} options={choices} change={v => saveView(field,v)} />;
}
function Project({ label, field }: {label:string; field:'calendar.project'|'timer.project'|'add.project'}) {
  const feed = useFeed();
  return <Preference label={label} field={field} options={[['','First open project'], ...(feed?.projects ?? [])
    .filter(p => !p.archived_on).map((p): [string,string] => [p.id,p.name])]} />;
}
function CalendarChoices() {
  const { store } = pageData();
  const sets = useCalendarSets(), zones = useExtraZones();
  const [calendars, setCalendars] = useState<GoogleStatus['calendars']>([]);
  const [name, setName] = useState(''), [zone, setZone] = useState(''), [error,setError] = useState('');
  useEffect(() => { store.api.googleStatus().then(s => setCalendars(s.calendars.filter(c => c.enabled)), () => setError('Could not load calendars.')); }, [store]);
  const ids = calendars.map(c => c.id);
  function add() {
    try {
      const tz = new Intl.DateTimeFormat('en',{timeZone:zone.trim()}).resolvedOptions().timeZone;
      if (tz === LOCAL_ZONE || zones.includes(tz)) { setError('This time zone is already shown.'); return; }
      addZone(tz); setZone(''); setError('');
    } catch { setError('Enter a time zone such as Asia/Tokyo.'); }
  }
  return <><Group title="Calendar">
    <Preference label="Opens in" field="home.cal.mode" options={[[ 'month','Month'],['week','Week'],['fiveDay','Five days'],['day','Day']]} />
    <Preference label="Show Google Tasks" field="calendar.gtasks" options={[[ 'open','On'],['closed','Off']]} />
    <Project label="Project for Calendar tasks" field="calendar.project" />
  </Group><Group title="Calendar sets">
    {calendars.map(c => <Row key={c.id} label={c.name}><Toggle label={c.name} checked={!sets.hidden.includes(c.id)} onChange={() => calendarSets.toggle(c.id)} /></Row>)}
    {sets.sets.map(s => <Row key={s.name} label={s.name}><Button aria-label={'Apply '+s.name} onClick={() => calendarSets.apply(s,ids)}>Apply</Button>
      <Button aria-label={'Remove '+s.name} onClick={() => calendarSets.remove(s.name)}>Remove</Button></Row>)}
    <Row label="Save visible calendars"><input className="btd-field" aria-label="Set name" value={name} onChange={e => setName(e.target.value)} />
      <Button disabled={!name.trim()} onClick={() => {calendarSets.save(name,ids); setName('');}}>Save set</Button></Row>
  </Group><Group title="Extra time zones">
    {zones.map(z => <Row key={z} label={z}><Button aria-label={'Remove '+z} onClick={() => removeZone(z)}>Remove</Button></Row>)}
    {zones.length < MAX_ZONES && <Row label="Time zone to add"><input className="btd-field" aria-label="Time zone to add" placeholder="Asia/Tokyo" value={zone} onChange={e => setZone(e.target.value)} />
      <Button disabled={!zone.trim()} onClick={add}>Add time zone</Button></Row>}
    {error && <p role="alert">{error}</p>}
  </Group><SunPlace /></>;
}
function TaskChoices() {
  const feed = useFeed();
  const saved = savedTaskFilters(useView('items.filters.v2','{}'));
  const save = (change: object) => saveView('items.filters.v2', JSON.stringify({...saved, ...change}));
  const filters = saved.filters;
  return <><Group title="Tasks"><Project label="Quick add goes to" field="add.project" />
    <Row label="Layout" help="Tasks opens as a list.">List</Row>
  </Group><Group title="Saved filters">
    <Choice label="Filter by project" value={filters.projectId ?? ''} options={[[ '','All projects'], ...(feed?.projects ?? []).map((p): [string,string] => [p.id,p.name])]}
      change={id => save({filters:{...filters,projectId:id || null}})} />
    <Choice label="Group tasks by" value={saved.groupBy ?? 'state'} options={[[ 'state','State'],['priority','Priority'],['none','None']]} change={groupBy => save({groupBy})} />
    {([['showClosed','Show completed tasks',true],['showSubItems','Show subtasks',false]] as const).map(([key,label,defaultValue]) =>
      <Row label={label} key={key}><Toggle label={label} checked={filters[key] ?? defaultValue} onChange={v => save({filters:{...filters,[key]:v}})} /></Row>)}
  </Group></>;
}
export function Views({ tab }: {tab:string}) {
  if (tab === 'calendar') return <CalendarChoices />;
  if (tab === 'tasks') return <TaskChoices />;
  if (tab === 'timer') return <Group title="Timer"><Project label="Timer project" field="timer.project" /></Group>;
  return <Group title="Screen time">
    <Preference label="Period" field="screen.period" options={[[ 'day','Day'],['week','Week'],['month','Month']]} />
    <Preference label="Color by" field="screen.color" options={[[ 'category','Category'],['project','Project']]} />
    <Preference label="Activities" field="screen.activities" options={[[ 'unified','Unified'],['category','Category'],['chronological','Chronological']]} />
  </Group>;
}
