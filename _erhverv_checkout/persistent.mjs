// Isolated sandbox only. Never read or modify an installed tenant or a Funnel.
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {join,resolve,dirname} from 'node:path';
import {mkdirSync,existsSync,readdirSync,writeFileSync,readFileSync,lstatSync} from 'node:fs';
import {testAddress} from './local.mjs';

const require=createRequire(import.meta.url);
const local='127.0.0.1';
const deny=(res,status)=>{res.writeHead(status,{'cache-control':'no-store','content-type':'text/plain; charset=utf-8','x-content-type-options':'nosniff'});res.end('Testadgang er ikke tilgængelig.');};
const close=server=>new Promise(resolve=>server.close(resolve));
async function listen(server,port=0,phone){
  server.listen(port,phone?.ip||local);
  await once(server,'listening');
  if(phone)return new URL(phone.origin).protocol+'//'+new URL(phone.origin).hostname+':'+server.address().port;
  return 'http://'+local+':'+server.address().port;
}

export function persistentSandbox({root,apvPath,timePath,phone}){
  const dir=resolve(root);
  mkdirSync(dir,{recursive:true,mode:0o700});
  const marker=join(dir,'.sandbox');
  if(lstatSync(dir).isSymbolicLink())throw Error('Kræver egen testmappe');
  if(!readdirSync(dir).length){
    writeFileSync(marker,'DamperIT-local-test-v1',{flag:'wx'});
  }else{
    if(!lstatSync(marker).isFile()||readFileSync(marker,'utf8')!=='DamperIT-local-test-v1')throw Error('Kræver egen testmappe');
    for(const name of ['products.sqlite','orders.sqlite']){
      const file=join(dir,name);
      if(!existsSync(file)||!lstatSync(file).isFile()||!lstatSync(file).size)throw Error('Testdatabase mangler. Gendan backup.');
    }
  }
  const modeFile=join(dir,'.phone-test');
  if(phone&&!existsSync(modeFile)&&!existsSync(join(dir,'products.sqlite')))writeFileSync(modeFile,phone.origin,{flag:'wx'});
  if(Boolean(phone)!==existsSync(modeFile)||(phone&&readFileSync(modeFile,'utf8')!==phone.origin))throw Error('Brug separat mappe til mobiltest');
  const apvBase=resolve(dirname(apvPath),'../server');
  const {createApp}=require(join(apvBase,'app'));
  const {loadConfig}=require(join(apvBase,'config'));
  const {issue}=require(join(apvBase,'buyer-invite'));
  const tr=require(resolve(dirname(timePath),'../server.js'));
  const db=new DatabaseSync(join(dir,'products.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS tenants(
    id TEXT NOT NULL,product TEXT NOT NULL,email TEXT NOT NULL,company TEXT NOT NULL,
    port INTEGER UNIQUE,PRIMARY KEY(id,product))`);
  let allowed;
  const running=new Map(),pending=new Map();
  async function boot(row){
    const {id,product,email,company,port}=row;
    if(!/^[a-f0-9-]{36}$/.test(id)||!['apv','tidsreg'].includes(product)||!testAddress.test(email))throw Error('Ugyldig testordre');
    const key=id+':'+product;
    const dataDir=join(dir,key.replace(':','-'));
    const file=join(dataDir,product==='apv'?'apv.sqlite':'tidsreg.db');
    if((port&&!existsSync(file))||(existsSync(file)&&(!lstatSync(file).isFile()||!lstatSync(file).size)))throw Error('Testdatabase mangler. Gendan backup.');
    mkdirSync(dataDir,{mode:0o700,recursive:true});
    if(lstatSync(dataDir).isSymbolicLink())throw Error('Ugyldig mappe');
    let app,handler,cfg;
    if(product==='apv'){
      cfg=loadConfig({dataDir,driftRoot:dir,envFile:join(dir,'unused.env'),host:local,port:0,baseUrl:'http://127.0.0.1',
        demoData:false,preset:'',setupCode:'',sessionSecret:'',companyName:company,quiet:true,backups:false});
      cfg.trustProxy=false;
      app=createApp(cfg);handler=app.app;
    }else{
      cfg={dataDir,tilstand:'sky',port:0,adresse:'',driftnoegle:randomBytes(32).toString('base64url'),bind:local};
      app=tr.createApp(cfg);handler=app.handler;
    }
    const stopApp=()=>product==='apv'?app.close():app.db.close();
    let server,base,setup;
    try{
      if(product==='apv'){
        const managed=app.db.prepare("SELECT 1 FROM sqlite_master WHERE name='buyer_invite'").get();
        if(!managed){
          if(port)throw Error('Invitation mangler');
          issue(app.db,email,id);
        }
        const buyer=app.db.prepare('SELECT * FROM buyer_invite').get();
        if(buyer?.order_id!==id||buyer.email!==email)throw Error('Forkert APV-firma');
      }else{
        const list=()=>app.db.prepare('SELECT * FROM firms').all();
        if(!list().length&&!port){
          // The existing TidsReg API commits firm and admin in one transaction.
          const admin=createServer(handler);
          cfg.adresse=await listen(admin);
          try{
            const post=(path,body,cookie='')=>fetch(cfg.adresse+'/api/drift/'+path,{method:'POST',redirect:'error',
              headers:{'X-TR':'drift','Content-Type':'application/json',cookie},body:JSON.stringify(body)});
            const login=await post('login',{key:cfg.driftnoegle});
            if(!login.ok)throw Error('Testlogin fejlede');
            const r=await post('firmaer',{name:company,adminName:'Testadministrator',adminLogin:email},login.headers.get('set-cookie').split(';')[0]);
            if(!r.ok)throw Error('Testoprettelse fejlede');
          }finally{await close(admin)}
        }
        const firms=list();
        if(firms.length!==1||firms[0].name!==company||!app.db.prepare("SELECT 1 FROM users WHERE firm_id=? AND role='admin' AND login=?").get(firms[0].id,email))throw Error('Forkert TidsReg-firma');
      }
      server=(phone?.server||createServer)(async(req,res)=>{
        if(req.headers.host!==(base&&new URL(base).host)||req.headers['x-forwarded-for']||req.headers.forwarded||
          (req.headers.origin&&req.headers.origin!==base))return deny(res,403);
        if(/^\/(api\/)?drift/i.test(req.url))return deny(res,404);
        try{
          if(!allowed||!await allowed(id))return deny(res,403);
          res.setHeader('Cache-Control','no-store');
          if(product==='apv' && req.url.startsWith('/auth/login?setup=')){
            if(req.method!=='GET'||!setup||setup.path!==req.url||Date.now()>=setup.expires||
              app.db.prepare('SELECT claimed FROM buyer_invite').get()?.claimed!==null)return deny(res,410);
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'strict-origin',
              'Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
            return res.end(`<!doctype html><html lang="da"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
              <title>Aktivér APV</title><h1>Aktivér APV</h1><p>Engangskoden er udfyldt. Vælg din egen adgangskode.</p>
              <form action="/auth/foerste-admin" method="post">
              <input type="hidden" name="code" value="${setup.code}">
              <p><label>Dit navn<br><input name="name" autocomplete="name" maxlength="200" required></label></p>
              <p><label>Adgangskode (mindst 12 tegn)<br><input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="256" required></label></p>
              <p><label>Gentag adgangskoden<br><input type="password" name="password2" autocomplete="new-password" minlength="12" maxlength="256" required></label></p>
              <button>Aktivér APV og log ind</button></form></html>`);
          }
          await handler(req,res);
        }catch{if(!res.headersSent)deny(res,503);else res.destroy()}
      });
      base=await listen(server,port||0,phone);
      cfg.port=server.address().port;cfg.adresse=cfg.baseUrl=base;
      if(!port)db.prepare('UPDATE tenants SET port=? WHERE id=? AND product=?').run(cfg.port,id,product);
      running.set(key,{base,db:app.db,invite(){
        setup={...issue(app.db,email,id),path:'/auth/login?setup='+randomBytes(32).toString('base64url')};
        const current=setup.path;
        setTimeout(()=>{if(setup?.path===current)setup=null},1800000).unref();
        return base+current;
      },stop:async()=>{await close(server);stopApp()}});
    }catch(error){if(server?.listening)await close(server);stopApp();throw error}
  }
  async function ensure(row){
    const key=row.id+':'+row.product;
    if(running.has(key))return;
    if(!pending.has(key))pending.set(key,boot(row).finally(()=>pending.delete(key)));
    return pending.get(key);
  }
  return {
    filename:join(dir,'orders.sqlite'),
    setGuard(fn){allowed=fn},
    async restore(){for(const row of db.prepare('SELECT * FROM tenants WHERE port IS NOT NULL').all())await ensure(row)},
    async provisionProduct(order,product){
      const {orderId:id,companyName:company}=order,email=order.email.toLowerCase();
      if(order.idempotencyKey!==id+':'+product||!testAddress.test(email))throw Error('Ugyldig testbestilling');
      db.prepare('INSERT OR IGNORE INTO tenants(id,product,email,company) VALUES(?,?,?,?)').run(id,product,email,company);
      const row=db.prepare('SELECT * FROM tenants WHERE id=? AND product=?').get(id,product);
      if(row.company!==company||row.email!==email)throw Error('Ordrekonflikt');
      await ensure(row);
    },
    access(id,plan){
      const links=[];
      const t=running.get(id+':tidsreg'),a=running.get(id+':apv');
      if(plan!=='apv'){
        if(!t)return;
        const row=t.db.prepare("SELECT invite_code FROM users WHERE role='admin' AND emp_no=1 AND active=1").get();
        if(!/^[A-Za-z0-9]{6,12}$/.test(row?.invite_code||''))return;
        t.db.prepare('UPDATE users SET invite_expires=? WHERE invite_code=?').run(Date.now()+1800000,row.invite_code);
        links.push(['TidsReg',t.base+'/admin/?invitation='+row.invite_code]);
      }
      if(plan!=='tidsreg'){
        if(!a)return;
        const buyer=a.db.prepare('SELECT email,claimed FROM buyer_invite WHERE order_id=?').get(id);
        if(!buyer||buyer.claimed!==null)return;
        a.db.prepare('UPDATE buyer_invite SET expires=0 WHERE order_id=? AND claimed IS NULL').run(id);
        links.unshift(['APV',a.invite()]);
      }
      return links;
    },
    async stop(){
      allowed=null;
      await Promise.allSettled([...pending.values()]);
      for(const app of running.values())await app.stop();
      running.clear();db.close();
    }
  };
}
