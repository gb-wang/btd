import { test, expect } from 'bun:test';
import { TaskDatabase } from './store';
import { Words } from './terms';

test('ranked Words uses task identity, stages, filters and owner rules', () => {
  const db = new TaskDatabase(':memory:',()=>new Date('2026-10-28T12:00:00Z'));
  db.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic','unused');
  try {
    const words = new Words(db);
    for (const stage of ['todo','doing','done']) db.create(1,{operationId:crypto.randomUUID(),title:'Review calculus homework',stage,tags:['synthetic']});
    const all = words.get(1,new URLSearchParams({range:'all',scope:'all'}));
    expect(all.lineCount).toBe(3); expect(all.terms.find((t)=>t.term==='calculus')?.doing).toBe(1);
    expect(words.get(1,new URLSearchParams({scope:'done'})).lineCount).toBe(1);
    expect(words.get(2,new URLSearchParams()).lineCount).toBe(0);
    words.update(1,{action:'merge',from:'calculus',to:'calc'});
    expect(words.get(1,new URLSearchParams()).terms.some((t)=>t.term==='calc')).toBe(true);
    words.update(1,{action:'hide',from:'calc'});
    expect(words.get(1,new URLSearchParams()).terms.some((t)=>t.term==='calc')).toBe(false);
    words.update(1,{action:'unhide',from:'calc'});
    expect(words.get(1,new URLSearchParams()).terms.some((t)=>t.term==='calc')).toBe(true);
    expect(words.settings(2).stopWords).toEqual([]);
  } finally { db.close(); }
});
test('Words accepts programming identifiers without inheriting object properties', () => {
  const db = new TaskDatabase();
  db.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic','unused');
  try {
    db.create(1,{operationId:crypto.randomUUID(),title:'Review constructor prototype toString'});
    expect(()=>new Words(db).get(1,new URLSearchParams())).not.toThrow();
  } finally { db.close(); }
});
test('token creation and revocation are account scoped', () => {
  const db = new TaskDatabase();
  db.db.query('INSERT INTO accounts(id,name,password) VALUES (1,?,?)').run('synthetic','unused');
  try {
    const issued = db.createToken(1); expect(db.authenticate(issued.token).id).toBe(1);
    const token = db.tokens(1,issued.token)[0]; expect(token.current).toBe(true);
    db.revoke(2,token.id); expect(db.authenticate(issued.token).id).toBe(1);
    db.revoke(1,token.id); expect(()=>db.authenticate(issued.token)).toThrow('Sign in again');
  } finally { db.close(); }
});
