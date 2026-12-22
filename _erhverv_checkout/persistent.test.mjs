import {onlineCopy,coldCopy} from './snapshot.mjs';
import {test} from 'node:test';
import {mkdtemp,rm,rename,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {checkoutServer} from './service.mjs';
import {persistentSandbox} from './persistent.mjs';
const {APV_TEST_FIXTURE:apvPath,TIDSREG_TEST_FIXTURE:timePath}=process.env;

test('Fysiske testdatabaser overlever to genstarter og afviser ophørt abonnement', {skip:!apvPath||!timePath},async t=>{
  const parent=await mkdtemp(join(tmpdir(),'damperit-persist-'));
  let root=join(parent,'first');
  const email='admin@example.test',mail=[];
  const sub={id:'sub_demo',customer:'cus_demo',livemode:false,status:'active',items:{has_more:false,data:[{quantity:1,price:{id:'price_b'}}]}};
  let server,persistent,base,session,tick=Date.now();
  const stripe={subscriptions:{retrieve:async()=>sub},checkout:{sessions:{
    create:async p=>session={id:'cs_test_persist',customer:sub.customer,subscription:sub.id,livemode:false,mode:p.mode,
      url:'https://checkout.stripe.com/c/pay/cs_test_persist',client_reference_id:p.client_reference_id,customer_details:{email},
      currency:'dkk',amount_total:30000,status:'complete',payment_status:'paid',line_items:{has_more:false,data:[{quantity:1,
        price:{livemode:false,id:'price_b',unit_amount:30000,currency:'dkk',recurring:{interval:'month',interval_count:1}}}]}},
    retrieve:async()=>session
  }}};
  async function start(){
    persistent=persistentSandbox({root,apvPath,timePath});
    server=checkoutServer({stripe,now:()=>tick,persistent,filename:persistent.filename,priceIds:{apv:'price_a',both:'price_b'},
      origin:'http://127.0.0.1',webhookSecret:'whsec_sample',deliverTestActivation:async m=>mail.push(m),reconcileMs:50});
    await persistent.restore();
    server.listen(0,'127.0.0.1');await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  }
  async function stop(){
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    await server?.finished;
    await persistent?.stop();persistent=null;
  }
  t.after(async()=>{await stop();await rm(parent,{recursive:true,force:true})});
  const post=(url,fields)=>fetch(url,{method:'POST',headers:{connection:'close'},redirect:'manual',body:new URLSearchParams(fields)});
  await start();
  assert.equal((await post(base+'/checkout',{plan:'both',email,company:'Testfirma'})).status,303);
  for(let i=0;i<100&&!mail.length;i++)await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(mail.length,1);
  await stop();await start();
  tick+=31*60*1000;
  const old=new URL(mail[0].link);
  const resend=()=>post(base+old.pathname,{token:old.searchParams.get('token'),renew:'yes',to:'other@example.test'});
  assert.equal((await fetch(base+old.pathname+old.search)).status,200);
  assert.equal(mail.length,1);
  sub.status='canceled';assert.equal((await resend()).status,403);
  sub.status='active';assert.equal((await resend()).status,200);
  assert.equal(mail.length,2);assert.equal(mail[1].to,email);
  assert.equal((await resend()).status,410);
  const link=new URL(mail[1].link);
  const claim=()=>post(base+link.pathname,link.searchParams);
  sub.status='paused';assert.equal((await claim()).status,403);
  sub.status='past_due';
  sub.collection_method='charge_automatically';
  stripe.invoices={list:async()=>({has_more:false,data:[{
    subscription:sub.id,customer:sub.customer,livemode:false,status:'open',billing_reason:'subscription_cycle',
    attempted:true,amount_remaining:30000,collection_method:sub.collection_method,
    status_transitions:{finalized_at:Math.floor(tick/1000)}
  }]})};
  assert.equal((await claim()).status,403);
  delete stripe.invoices;
  sub.status='active';
  const claims=await Promise.all([claim(),claim()]);
  assert.deepEqual(claims.map(r=>r.status).sort(),[200,410]);
  const page=await claims.find(r=>r.ok).text();
  const [a,b]=[...page.matchAll(/href="([^"]+)"/g)].map(m=>new URL(m[1]));
  assert.match(page,/udfyldes automatisk/);
  assert.equal((await fetch(a.href+'x')).status,410);
  const form=await fetch(a);
  assert.equal(form.headers.get('cache-control'),'no-store');
  const code=(await form.text()).match(/type="hidden" name="code" value="([A-Za-z0-9_-]{32})"/)[1],password='only-test-12345';
  assert.equal((await post(a.origin+'/auth/foerste-admin',{name:'Admin',code,password,password2:password})).status,303);
  assert.ok(!page.includes(code));
  assert.equal((await fetch(a)).status,410);
  const send=path=>fetch(b.origin+path,{method:'POST',headers:{connection:'close','X-TR':'admin','Content-Type':'application/json'},body:JSON.stringify({login:email,secret:password})});
  assert.equal((await send('/api/invitation/'+b.searchParams.get('invitation'))).status,200);
  await stop();
  for(const name of ['orders.sqlite','products.sqlite']){
    const file=join(root,name);
    await rename(file,file+'.held');
    assert.throws(()=>persistentSandbox({root,apvPath,timePath}),/Testdatabase mangler/);
    await assert.rejects(stat(file),{code:'ENOENT'});
    await rename(file+'.held',file);
  }
  const backup=join(parent,'backup');
  coldCopy(root,backup);
  assert.throws(()=>coldCopy(root,backup));
  root=join(parent,'restored');
  coldCopy(backup,root);
  await start();
  assert.equal((await claim()).status,410);
  const reused=await post(a.origin+'/auth/foerste-admin',{name:'Admin',code,password,password2:password});
  assert.equal(reused.headers.get('location'),'/auth/login');
  assert.equal(reused.headers.has('set-cookie'),false);
  const login=()=>post(a.origin+'/auth/login',{login:email,password});
  assert.equal((await login()).status,303);
  assert.equal((await send('/api/login')).status,200);
  for(const status of ['past_due','canceled','unpaid','paused']){
    sub.status=status;
    for(const denied of [await login(),await send('/api/login')]){
      assert.equal(denied.status,403);
      assert.equal(denied.headers.get('content-type'),'text/plain; charset=utf-8');
      assert.equal(await denied.text(),'Testadgang er ikke tilgængelig.');
    }
  }
  const liveCopy=join(parent,'online');
  await onlineCopy(root,liveCopy);
  coldCopy(liveCopy,join(parent,'verified'));
  const finalized=Math.floor(tick/1000);
  sub.status='past_due';
  sub.collection_method='charge_automatically';
  const invoice={livemode:false,customer:sub.customer,parent:{subscription_details:{subscription:sub.id}},
    status:'open',collection_method:sub.collection_method,billing_reason:'subscription_cycle',attempted:true,
    amount_remaining:30000,status_transitions:{finalized_at:finalized}};
  const invoicesPage={has_more:false,data:[invoice]};
  stripe.invoices={list:async query=>{
    assert.deepEqual(query,{subscription:sub.id,customer:sub.customer,status:'open',limit:100});
    return invoicesPage;
  }};
  tick=finalized*1000+7*86400000-1;
  assert.equal((await login()).status,303);
  assert.equal((await send('/api/login')).status,200);
  invoicesPage.data.push({...invoice,status_transitions:{finalized_at:finalized-60}});
  assert.equal((await login()).status,403);
  assert.equal((await send('/api/login')).status,403);
  invoicesPage.data.pop();
  tick++;
  assert.equal((await login()).status,403);
  assert.equal((await send('/api/login')).status,403);
  sub.status='active';
  sub.pause_collection={behavior:'void'};
  assert.equal((await login()).status,403);
  assert.equal((await send('/api/login')).status,403);
  sub.pause_collection=null;
  invoicesPage.data=[]; // renewal has been paid
  assert.equal((await login()).status,303);
  assert.equal((await send('/api/login')).status,200);
  sub.status='canceled';
  await stop();
  const canceledCopy=join(parent,'canceled-backup');
  coldCopy(root,canceledCopy);
  root=join(parent,'recovered-canceled');
  coldCopy(canceledCopy,root);
  await start();
  assert.equal((await login()).status,403);
  assert.equal((await send('/api/login')).status,403);
  assert.equal(mail.length,2);
});
