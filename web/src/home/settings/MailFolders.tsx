import {useEffect, useState} from 'react';
import type {BtdClient} from '../../api';
import type {MailRules} from '../../../../shared/lib/mailRules';
import {Group, Row, Button, message} from './parts';

export function Backfill({api}: {api:BtdClient}) {
  const [state,setState] = useState<Awaited<ReturnType<typeof api.mailStatus>>>();
  const [error,setError] = useState('');
  useEffect(() => {
    let live = true;
    const refresh = () => api.mailStatus().then(s => {if (live) setState(s);},e => {if (live) setError(message(e));});
    void refresh();
    const timer = setInterval(refresh,5000);
    return () => {live = false; clearInterval(timer);};
  },[api]);
  const progress = state?.backfill;
  return <Group title="All mail"><Row label="Mailbox history" help={error || progress?.error || (progress ? progress.threads+' threads stored'+(progress.done ? ' · Complete' : progress.total ? ' of about '+progress.total : '') : 'Checking')}>
    {state?.connected && !progress?.done && <Button onClick={() => {void api.startMailBackfill().then(() => api.mailStatus()).then(setState,e => setError(message(e)));}}>Start</Button>}
  </Row></Group>;
}

export function MailFolders({api}: {api:BtdClient}) {
  const [rules,setRules] = useState<MailRules>();
  const [notice,setNotice] = useState('');
  const [busy,setBusy] = useState(false);
  const [open,setOpen] = useState<number|null>(null);
  useEffect(() => {let live=true; api.mailRules().then(r => {if(live) setRules(r);}, e => {if(live) setNotice(message(e));}); return () => {live=false;};},[api]);
  if (!rules) return <p role="status">{notice || 'Loading folders…'}</p>;
  const folders = rules.folders;
  const update = (i:number, change: Partial<MailRules['folders'][number]>) =>
    setRules({...rules, folders: folders.map((f,n) => n === i ? {...f,...change} : f)});
  const move = (i:number, delta:number) => {
    const next = [...folders];
    next.splice(i+delta,0,...next.splice(i,1));
    setRules({...rules,folders:next});
    setOpen(i+delta);
  };
  const lines = (id:string, label:string, values:string[], change:(values:string[])=>void, placeholder?:string) =>
    <label key={label} htmlFor={id}>{label}<textarea id={id} rows={Math.min(6,Math.max(1,values.length))} placeholder={placeholder} value={values.join('\n')} onChange={e => change(e.target.value.split('\n'))}/></label>;
  const clean = (values:string[]) => values.map(v => v.trim()).filter(Boolean);
  async function persist(file?:File) {
    if (!rules) return;
    setBusy(true);
    try {
      if (file) {
        const result = await api.importMailRules(JSON.parse(await file.text()));
        setRules(result.rules);
        setNotice('Added: '+(result.added.join(', ') || 'none')+'. Skipped: '+(result.skipped.join(', ') || 'none')+'.');
      } else {
        setRules(await api.saveMailRules({...rules, mute:clean(rules.mute), codeWords:clean(rules.codeWords),
          folders:rules.folders.map(f => ({...f,addresses:clean(f.addresses),senders:clean(f.senders),words:clean(f.words)}))}));
        setNotice('Folders saved.');
      }
    } catch(e) {setNotice(message(e));} finally {setBusy(false);}
  }
  const add = () => {setRules({...rules,folders:[...folders,{name:'',addresses:[],senders:[],words:[]}]}); setOpen(folders.length);};
  return <>
    <Group title="Folders" action={<Button onClick={add} disabled={busy}>Add folder</Button>}>
      <div className="mail-rules">{folders.map((f,i) => {
        const name = f.name || 'New folder';
        return <div key={f.slug ?? i} className="mail-rule">
          <button type="button" aria-expanded={open === i} aria-controls={'mail-rule-'+i} onClick={() => setOpen(open === i ? null : i)}><b>{name}</b><span>{summary(f)}</span></button>
          {open === i && <fieldset id={'mail-rule-'+i} className="mail-rule-editor" aria-label={name} disabled={busy}>
            <label htmlFor={'mail-name-'+i}>Name<input id={'mail-name-'+i} autoFocus={!f.name} value={f.name} onChange={e => update(i,{name:e.target.value})}/></label>
            {lines('mail-to-'+i,'Recipient addresses',f.addresses,addresses => update(i,{addresses}),'One per line')}
            {lines('mail-from-'+i,'Senders',f.senders,senders => update(i,{senders}),'One per line')}
            {lines('mail-words-'+i,'Subject words',f.words,words => update(i,{words}),'One per line')}
            <div><Button disabled={!i} onClick={() => move(i,-1)}>Move up</Button>
              <Button disabled={i===folders.length-1} onClick={() => move(i,1)}>Move down</Button>
              <Button tone="danger" disabled={f.slug==='other'} onClick={() => {setRules({...rules,folders:folders.filter((_,n)=>n!==i)}); setOpen(null);}}>Remove</Button></div>
          </fieldset>}
        </div>;
      })}</div>
    </Group>
    <Group title="In every folder"><fieldset className="mail-rule-editor" disabled={busy}>
      {lines('mail-muted','Muted senders',rules.mute,mute => setRules({...rules,mute}),'One per line')}
      {lines('mail-codes','Code words',rules.codeWords,codeWords => setRules({...rules,codeWords}),'One per line')}
    </fieldset></Group>
    <div className="mail-rules-end">
      <Button tone="primary" busy={busy} onClick={() => void persist()}>Save folders</Button>
      <label className="set-action">Import rules<input type="file" accept=".json,application/json" disabled={busy} onChange={e => {const file=e.target.files?.[0]; e.target.value=''; if(file) void persist(file);}}/></label>
      <p role="status">{notice}</p>
    </div>
  </>;
}

/** What a closed folder catches, in a few words: "3 senders · 2 words". */
function summary(f: MailRules['folders'][number]) {
  const count = (values:string[], one:string, many = one+'s') => {const n = values.filter(v => v.trim()).length; return n ? n+' '+(n === 1 ? one : many) : '';};
  return [count(f.addresses,'address','addresses'),count(f.senders,'sender'),count(f.words,'word')].filter(Boolean).join(' · ') || (f.slug === 'other' ? 'Everything else' : '');
}
