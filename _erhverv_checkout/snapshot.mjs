import {DatabaseSync} from 'node:sqlite';
import {cpSync,existsSync,lstatSync,readFileSync,readdirSync,renameSync,mkdtempSync,rmSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
// Cold copy of an isolated sandbox. Only call after ALL services have stopped.
function verify(root){
  if(lstatSync(root).isSymbolicLink()||readFileSync(join(root,'.sandbox'),'utf8')!=='DamperIT-local-test-v1')throw Error('Ikke en sandkasse');
  const required=new Set(['products.sqlite','orders.sqlite']);
  function visit(path){
    for(const entry of readdirSync(path,{withFileTypes:true})){
      const file=join(path,entry.name);
      if(entry.isDirectory()){visit(file);continue}
      if(!entry.isFile()||(entry.name.endsWith('-wal')&&lstatSync(file).size>0)||entry.name.endsWith('-journal'))throw Error('Stop testserveren før backup');
      if(!/\.(sqlite|db)$/.test(entry.name))continue;
      if(!lstatSync(file).size)throw Error('Tom testdatabase');
      const db=new DatabaseSync(file,{readOnly:true});
      try{
        if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Fejl i testdatabase');
        if(path===root)required.delete(entry.name);
        if(file===join(root,'products.sqlite')){
          for(const row of db.prepare('SELECT * FROM tenants WHERE port IS NOT NULL').all()){
            const name=row.product==='apv'?'apv.sqlite':'tidsreg.db';
            if(!existsSync(join(root,row.id+'-'+row.product,name)))throw Error('Ufuldstændig sikkerhedskopi');
          }
        }
      }finally{db.close()}
    }
  }
  visit(root);
  if(required.size)throw Error('Ufuldstændig testmappe');
}
export function coldCopy(source,target){
  const from=resolve(source),to=resolve(target);
  if(dirname(from)!==dirname(to)||existsSync(to))throw Error('Vælg en ny sidemappe');
  verify(from);
  const tmp=mkdtempSync(join(dirname(from),'.copy-'));
  try{
    cpSync(from,tmp,{recursive:true,errorOnExist:false,force:false});
    verify(tmp);
    renameSync(tmp,to);
  }catch(e){rmSync(tmp,{recursive:true,force:true});throw e}
}

import {backup} from 'node:sqlite';
import {copyFileSync,mkdirSync,statSync} from 'node:fs';

// Reject the whole snapshot if a writer committed while files were copied.
export async function onlineCopy(root,target){
  const from=resolve(root),to=resolve(target);
  if(dirname(from)!==dirname(to)||existsSync(to)||lstatSync(from).isSymbolicLink()||
     !lstatSync(join(from,'.sandbox')).isFile()||
     readFileSync(join(from,'.sandbox'),'utf8')!=='DamperIT-local-test-v1')throw Error('Kræver separat testmappe');
  const tmp=mkdtempSync(join(dirname(from),'.online-'));
  const handles=new Map();
  function inventory(dir){
    const files=[];
    for(const entry of readdirSync(dir,{withFileTypes:true})){
      const path=join(dir,entry.name);
      if(entry.isDirectory()){files.push(...inventory(path));continue}
      if(!entry.isFile())throw Error('Ugyldig fil');
      if(/\.(sqlite|db)-(wal|shm|journal)$/.test(path))continue;
      if(/\.(sqlite|db)$/.test(path)){
        if(!handles.has(path))handles.set(path,new DatabaseSync(path,{readOnly:true}));
        files.push([path,handles.get(path).prepare('PRAGMA data_version').get().data_version]);
      }else{
        const s=statSync(path,{bigint:true});
        files.push([path,String(s.size),String(s.ctimeNs),String(s.mtimeNs)]);
      }
    }
    return files.sort();
  }
  try{
    const before=inventory(from);
    for(const [path] of before){
      const dest=tmp+path.slice(from.length);
      mkdirSync(dirname(dest),{recursive:true});
      if(handles.has(path))await backup(handles.get(path),dest);
      else copyFileSync(path,dest);
    }
    if(JSON.stringify(before)!==JSON.stringify(inventory(from)))throw Error('Data blev ændret under backup');
    verify(tmp);
    renameSync(tmp,to);
  }finally{
    for(const db of handles.values())db.close();
    rmSync(tmp,{recursive:true,force:true});
  }
}
