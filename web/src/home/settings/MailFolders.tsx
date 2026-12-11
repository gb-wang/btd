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
  useEffect(() => {let live=true; api.mailRules().then(r => {if(live) setRules(r);}, e => {if(live) setNotice(message(e));}); return () => {live=false;};},[api]);
  if (!rules) return <p role="status">{notice || 'Loading folders…'}</p>;
  const folders = rules.folders;
  const update = (i:number, change: Partial<MailRules['folders'][number]>) =>
    setRules({...rules, folders: folders.map((f,n) => n === i ? {...f,...change} : f)});
  const move = (i:number, delta:number) => {
    const next = [...folders];
    next.splice(i+delta,0,...next.splice(i,1));
    setRules({...rules,folders:next});
  };
  const list = (label:string, values:string[], change:(values:string[])=>void) =>
    <label key={label}>{label}<textarea value={values.join('\n')} onChange={e => change(e.target.value.split('\n'))}/></label>;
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
  return <Group title="Folders"><fieldset className="mail-rule-editor" disabled={busy}>
    {folders.map((f,i) => <fieldset key={f.slug ?? i}><legend>{f.name || 'New folder'}</legend>
      <label>Name<input value={f.name} onChange={e => update(i,{name:e.target.value})}/></label>
      {list('Recipient addresses',f.addresses,addresses => update(i,{addresses}))}
      {list('Senders',f.senders,senders => update(i,{senders}))}
      {list('Subject words',f.words,words => update(i,{words}))}
      <div><Button disabled={!i} onClick={() => move(i,-1)}>Move up</Button>
      <Button disabled={i===folders.length-1} onClick={() => move(i,1)}>Move down</Button>
      <Button disabled={f.slug==='other'} onClick={() => setRules({...rules,folders:folders.filter((_,n)=>n!==i)})}>Remove</Button></div>
    </fieldset>)}
    <Button onClick={() => setRules({...rules,folders:[...folders,{name:'',addresses:[],senders:[],words:[]}]})}>Add folder</Button>
    {list('Muted senders',rules.mute,mute => setRules({...rules,mute}))}
    {list('Code words',rules.codeWords,codeWords => setRules({...rules,codeWords}))}
    <Button onClick={() => void persist()}>Save folders</Button>
    <label>Import rules<input type="file" accept=".json,application/json" onChange={e => {const file=e.target.files?.[0]; e.target.value=''; if(file) void persist(file);}}/></label>
    <p role="status">{notice}</p>
  </fieldset></Group>;
}
