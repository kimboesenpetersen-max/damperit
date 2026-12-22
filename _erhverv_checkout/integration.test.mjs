import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import Stripe from 'stripe';
import { checkoutServer } from './service.mjs';

const fixture = process.env.APV_TEST_FIXTURE;
const timeFixture = process.env.TIDSREG_TEST_FIXTURE;

test('Stripe-simulering opretter to isolerede APV-firmaer med hver sit login', {skip:!fixture}, async (t) => {
  assert.ok(isAbsolute(fixture));
  const {createTestWorkspace} = createRequire(import.meta.url)(fixture);
  const work=await createTestWorkspace();
  const time=timeFixture && await createRequire(import.meta.url)(timeFixture).createTidsRegTestWorkspace();
  const timeFirms=new Map();
  const dir=await mkdtemp(join(tmpdir(),'damperit-apv-kob-'));
  const all=[];
  const firms=new Map(), mail=[];
  const sdk=new Stripe('sk_test_fixture_without_network_access');
  const stripe={webhooks:sdk.webhooks,checkout:{sessions:{
    create:async p=>{
      const id='cs_test_integration'+String(all.length+1);
      const s={id,customer:'cus_'+id,subscription:'sub_'+id,currency:'dkk',amount_total:p.line_items[0].price==='price_demo_both'?30000:20000,livemode:false,url:'https://checkout.stripe.com/c/pay/'+id,client_reference_id:p.client_reference_id,customer_details:{email:p.customer_email},mode:p.mode,payment_status:'unpaid',status:'open',line_items:{data:[{quantity:1,price:{livemode:false,id:p.line_items[0].price,unit_amount:p.line_items[0].price==='price_demo_both'?30000:20000,currency:'dkk',recurring:{interval:'month',interval_count:1}}}]}};
      all.push(s);return s;
    },retrieve:async id=>all.find(s=>s.id===id)
  }}};
  const server=checkoutServer({stripe, filename:join(dir,'orders.sqlite'),origin:'http://127.0.0.1',
    priceIds:{apv:'price_demo_apv',...(time?{both:'price_demo_both'}:{})},webhookSecret:'whsec_checkout_apv_fixture',
    provision:async order=>{
      firms.set(order.companyName,await work.provision(order));
      if(order.plan==='both') timeFirms.set(order.companyName,await time.provision({...order,adminName:'Demo Administrator',adminEmail:order.email}));
    }, deliverTestActivation:async m=>mail.push(m)
  });
  t.after(async()=>{if(server.listening) await new Promise(resolve=>server.close(resolve));await work.stop();if(time){await time.stop();await rm(time.root,{recursive:true,force:true});}await rm(work.root,{recursive:true,force:true});await rm(dir,{recursive:true,force:true});});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const post=(path,body)=>fetch(url+path,{method:'POST',redirect:'manual',body:new URLSearchParams(body)});
  const webhook=s=>{
    const payload=JSON.stringify({type:'checkout.session.completed',livemode:false,data:{object:{id:s.id}}});
    const sig=sdk.webhooks.generateTestHeaderString({payload,secret:'whsec_checkout_apv_fixture'});
    return fetch(url+'/stripe/webhook',{method:'POST',headers:{'stripe-signature':sig},body:payload});
  };
  assert.equal((await post('/checkout',{plan:'apv',company:'APV A',email:'a@example.test'})).status,303);
  assert.equal((await post('/checkout',{plan:time?'both':'apv',company:'APV B',email:'b@example.test'})).status,303);
  assert.equal((await webhook(all[0])).status,200);
  assert.equal(firms.size,0);
  assert.equal(mail.length,0);
  for(const s of all){s.payment_status='paid';s.status='complete';}
  const responses=await Promise.all([webhook(all[0]),webhook(all[0]),webhook(all[1])]);
  assert.deepEqual(responses.map(r=>r.status),[200,200,200]);
  assert.equal(firms.size,2);
  assert.deepEqual(mail.map(m=>m.to).sort(),['a@example.test','b@example.test']);
  const link=new URL(mail.find(m=>m.to==='a@example.test').link);
  assert.equal((await fetch(url+link.pathname+link.search)).status,200);
  const activate=()=>post('/test/aktiver',{token:link.searchParams.get('token')});
  assert.equal((await activate()).status,200);
  assert.equal((await activate()).status,410);
  const a=firms.get('APV A'), b=firms.get('APV B');
  assert.notEqual(a.dataDir,b.dataDir);
  if(time){
    assert.deepEqual([...timeFirms.keys()],['APV B']);
    const invite=new URL(timeFirms.get('APV B').invitationUrl);
    const route=new URL('/api/invitation/'+invite.searchParams.get('invitation'),time.baseUrl);
    const read=await fetch(route,{headers:{'X-TR':'admin'}});
    assert.equal((await read.json()).firm,'APV B');
    const redeem=()=>fetch(route,{method:'POST',headers:{'X-TR':'admin','content-type':'application/json'},body:JSON.stringify({secret:'Demo-TidsReg-password-2026'})});
    assert.equal((await redeem()).status,200);
    assert.equal((await redeem()).status,404);
  }
  const form=(firm,path,fields)=>fetch(new URL(path,firm.loginUrl),{method:'POST',redirect:'manual',body:new URLSearchParams(fields)});
  const password='Demo-only-Pass-4682';
  for(const [firm,name,email] of [[a,'APV A','a@example.test'],[b,'APV B','b@example.test']]){
    const response=await form(firm,'/auth/foerste-admin',{name:'Demo Administrator',email,password,password2:password});
    assert.equal(response.status,303);
    const cookie=response.headers.get('set-cookie').split(';')[0];
    const me=await fetch(new URL('/api/me',firm.loginUrl),{headers:{cookie}});
    assert.equal((await me.json()).app.companyName,name);
  }
  assert.equal((await form(b,'/auth/login',{login:'a@example.test',password})).status,401);
  assert.match(await (await fetch(url+'/checkout/retur?session_id='+all[0].id)).text(),/testmiljø oprettet/);
});
