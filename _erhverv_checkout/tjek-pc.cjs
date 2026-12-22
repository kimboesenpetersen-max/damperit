'use strict';
// Read-only local diagnostics. No secrets, hostnames or customer data in output.
const {execFileSync}=require('node:child_process');
const {join}=require('node:path');
function funnelStatus(config,port,target){
  if(!config || typeof config!=='object')return 'ukendt';
  const sites=Object.keys(config.AllowFunnel||{}).filter(k=>k.endsWith(':'+port)&&config.AllowFunnel[k]===true);
  if(!sites.length)return 'ikke registreret';
  for(const key of sites){
    const proxy=config.Web?.[key]?.Handlers?.['/']?.Proxy;
    if(!proxy)continue;
    try{
      const u=new URL(proxy);
      if(['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&u.port===String(target)&&u.pathname==='/')return 'konfigureret';
    }catch{}
  }
  return 'anden eller ukendt destination';
}
function readFunnel(){
  if(process.platform!=='win32')return null;
  try{
    const exe=join(process.env.ProgramFiles,'Tailscale','tailscale.exe');
    return JSON.parse(execFileSync(exe,['funnel','status','--json'],{encoding:'utf8',timeout:5000,windowsHide:true,stdio:['ignore','pipe','ignore']}));
  }catch{return null}
}
async function check(request=fetch,config=readFunnel()){
  async function local(path){
    try{
      const r=await request('http://127.0.0.1:'+path,{redirect:'error',signal:AbortSignal.timeout(3000)});
      if(r.ok)return await r.json();
    }catch{}
    return null;
  }
  const [apv,entry,time]=await Promise.all(['3001/healthz','3100/indgang/healthz','8080/api/info'].map(local));
  const mode=['sky','lokal'].includes(time?.tilstand)?time.tilstand:'ukendt';
  return [
    'Node '+process.versions.node,
    'APV 3001: '+(apv?.ok===true?'svarer':'ikke bekraeftet'),
    'APV kundeindgang 3100: '+(entry?.ok===true?'svarer':'ikke bekraeftet'),
    'TidsReg 8080: '+mode,
    ...[[443,8080],[8443,3001],[10000,3100]].map(([port,target])=>'Funnel '+port+' -> '+target+': '+funnelStatus(config,port,target)),
    'Kun lokal status. Ekstern adgang og mail er ikke testet.'
  ].join('\n');
}
module.exports={check,funnelStatus};
if(require.main===module)check().then(console.log).catch(()=>console.log('Kontrol kunne ikke gennemfoeres. Brug Node 22.13 eller nyere.'));
