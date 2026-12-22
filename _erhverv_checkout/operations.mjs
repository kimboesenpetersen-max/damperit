import {onlineCopy} from './snapshot.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {isAbsolute} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const messages={
  mail:'Aktiveringsmail kunne ikke leveres efter fem forsøg.',
  checkout:'Kontrol af testordre eller levering fejlede.',
  stripe:'Abonnementsstatus kunne ikke hentes.',
  backup:'Lokal sikkerhedskopi kunne ikke oprettes eller kontrolleres.',
  remote:'Ekstern sikkerhedskopi kunne ikke bekræftes.'
};
export function alerts(transport,user,now=Date.now,filename){
  function reserve(category,time){
    if(!filename)return true;
    const db=new DatabaseSync(filename);
    try{
      db.exec('CREATE TABLE IF NOT EXISTS alert_times (category TEXT PRIMARY KEY, sent_at INTEGER NOT NULL)');
      return db.prepare(`INSERT INTO alert_times VALUES (?,?)
        ON CONFLICT(category) DO UPDATE SET sent_at=excluded.sent_at
        WHERE alert_times.sent_at<=excluded.sent_at-3600000`).run(category,time).changes===1;
    }finally{db.close()}
  }
  const sent=new Map();
  return async category=>{
    if(!Object.hasOwn(messages,category))return;
    const time=now();
    if(time-(sent.get(category)??-Infinity)<3600000)return;
    try { if(!reserve(category,time))return; }
    catch {console.error(messages[category]);console.error('Kunne ikke kontrollere alarmhistorik.');return}
    sent.set(category,time);
    const text=messages[category];
    console.error(text);
    try{
      const r=await transport.sendMail({from:user,to:user,subject:'DamperIT · Fejl i sandkasse',text});
      if(r.accepted?.length!==1)throw Error();
    }catch{console.error('Fejlmeldingen kunne ikke leveres via SMTP.')}
  };
}

export async function offsite(path,e,execute=promisify(execFile)){
  const {DAMPERIT_RESTIC:bin,DAMPERIT_REPOSITORY:repo,DAMPERIT_PASSWORD_FILE:password}=e;
  if(!bin||!isAbsolute(bin)||!password||!isAbsolute(password)||!/^sftp:[^\s]+$/.test(repo||''))throw Error('Ekstern backup mangler');
  const env={RESTIC_REPOSITORY:repo,RESTIC_PASSWORD_FILE:password};
  for(const name of ['PATH','Path','USERPROFILE','HOME','TEMP','TMP','SystemRoot','LOCALAPPDATA','SSH_AUTH_SOCK'])
    if(e[name])env[name]=e[name];
  const options={cwd:path,env,timeout:1800000,windowsHide:true};
  await execute(bin,['backup','--quiet','--tag','damperit-sandbox','.'],options);
  await execute(bin,['check','--quiet'],options);
}

export function dailyBackup(root,report,e,copy=onlineCopy,upload=offsite,schedule=setTimeout){
  let timer,current,stopped=false;
  async function run(){
    let delay=86400000;
    const dest=root+'-daily-'+Date.now();
    try{
      await copy(root,dest);
      console.log('Daglig lokal testbackup kontrolleret.');
      if(upload===offsite&&!e.DAMPERIT_RESTIC&&!e.DAMPERIT_REPOSITORY&&!e.DAMPERIT_PASSWORD_FILE){
        console.warn('Ekstern backup er ikke konfigureret.');
      }else try{
        await upload(dest,e);
        console.log('Ekstern testbackup kontrolleret.');
      }catch{await report('remote')}
    }catch{delay=3600000;await report('backup')}
    if(!stopped)timer=schedule(begin,delay).unref();
  }
  function begin(){current=run()}
  begin();
  return async()=>{stopped=true;clearTimeout(timer);await current};
}
