import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {alerts,dailyBackup} from './operations.mjs';
import {onlineCopy,coldCopy} from './snapshot.mjs';

function fresh(t){
  const dir=mkdtempSync(join(tmpdir(),'drift-sandbox-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('Varsler overlever genstart, SMTP-fejl vises uden fortrolige detaljer',async t=>{
  const file=join(fresh(t),'orders.sqlite');
  const log=[],sent=[];
  t.mock.method(console,'error',text=>log.push(text));
  const mail={async sendMail(m){sent.push(m);throw Error('sensitive-fixture')}};
  let tick=100;
  const start=()=>alerts(mail,'owner@example.test',()=>tick,file);
  await Promise.all([start()('mail'),start()('mail')]);
  tick+=3599999;
  await start()('mail');
  await start()('backup');
  assert.equal(sent.length,2);
  tick++;
  await start()('mail');
  assert.equal(sent.length,3);
  assert.equal(log.filter(v=>v.includes('SMTP')).length,3);
  assert.ok(!log.join('').includes('sensitive-fixture'));
});

test('Daglig kopi ved start, times retry ved ændring, nyt døgn efter succes',async t=>{
  const calls=[],reports=[],uploads=[];
  let next,delay;
  function schedule(fn,ms){next=fn;delay=ms;return {unref(){return this}}}
  const stop=dailyBackup('fixture',k=>reports.push(k),{},async()=>{
    calls.push(1);
    if(calls.length===2)throw Error('ændret under kopi');
  },async()=>uploads.push(1),schedule);
  const settle=()=>new Promise(r=>setImmediate(r));
  await settle();
  assert.equal(calls.length,1);
  assert.equal(delay,86400000);
  next();await settle();
  assert.equal(delay,3600000);
  assert.deepEqual(reports,['backup']);
  next();await settle();
  assert.equal(delay,86400000);
  assert.equal(uploads.length,2);
  await stop();
});

test('Samtidig skrivning kasserer onlinekopien, næste kopi kan gendannes separat',async t=>{
  const root=fresh(t),dest=root+'-online',restored=root+'-restore';
  t.after(()=>{for(const path of [dest,restored])rmSync(path,{recursive:true,force:true})});
  writeFileSync(join(root,'.sandbox'),'DamperIT-local-test-v1');
  const products=new DatabaseSync(join(root,'products.sqlite'));
  products.exec('CREATE TABLE tenants(id TEXT,product TEXT,port INTEGER)');
  products.close();
  const db=new DatabaseSync(join(root,'orders.sqlite'));
  db.exec('PRAGMA journal_mode=WAL;CREATE TABLE samples(x INTEGER)');
  try{
    const pending=onlineCopy(root,dest);
    db.exec('INSERT INTO samples VALUES(42)');
    await assert.rejects(pending,/ændret/);
    assert.equal(existsSync(dest),false);
    await onlineCopy(root,dest);
  }finally{db.close()}
  coldCopy(dest,restored);
  const checked=new DatabaseSync(join(restored,'orders.sqlite'),{readOnly:true});
  try{assert.equal(checked.prepare('SELECT x FROM samples').get().x,42)}
  finally{checked.close()}
});
