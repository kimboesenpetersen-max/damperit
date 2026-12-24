import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Stripe from 'stripe';
import {checkoutServer} from './service.mjs';

test('Pakke: afvis forkert betaling, genoptag efter nedbrud og send ét gyldigt link', async t=>{
  const dir=await mkdtemp(join(tmpdir(),'checkout-recovery-'));
  const filename=join(dir,'sandbox.sqlite');
  const secret='whsec_offline';
  const webhooks=new Stripe('sk_test_offline').webhooks;
  const calls=[], mail=[], sessions=[];
  let server,base,offline=true,mailOffline=true;
  const sub={id:'sub_test',livemode:false,status:'active',customer:'cus_test',
    items:{has_more:false,data:[{quantity:1,price:{id:'price_b'}}]}};
  const stripe={webhooks,subscriptions:{retrieve:async()=>sub},checkout:{sessions:{
    create:async p=>{
      const id='cs_test_recovery'+sessions.length;
      const s={id,client_reference_id:p.client_reference_id,url:'https://checkout.stripe.com/c/pay/'+id,
        customer:'cus_test',subscription:'sub_test',livemode:false,mode:'subscription',
        currency:'dkk',amount_total:30000,payment_status:'paid',status:'complete',
        customer_details:{email:p.customer_email},line_items:{has_more:false,data:[{quantity:1,
          price:{id:'price_b',livemode:false,currency:'dkk',unit_amount:30000,
            recurring:{interval:'month',interval_count:1}}}]}};
      sessions.push(s);
      return s;
    },
    retrieve:async id=>sessions.find(s=>s.id===id)
  }}};
  const start=async (reconcileMs=0)=>{
    server=checkoutServer({stripe,filename,origin:'http://127.0.0.1',webhookSecret:secret,
      priceIds:{apv:'price_a',both:'price_b'},reconcileMs,
      async provisionProduct(order,product){
        calls.push(order.idempotencyKey);
        if(product==='tidsreg' && offline) throw Error('offline');
      },
      async deliverTestActivation(message){
        if(mailOffline) throw Error('mail offline');
        mail.push(message);
      }
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    base='http://127.0.0.1:'+server.address().port;
  };
  const stop=async()=>{if(server?.listening){server.close();await once(server,'close');}};
  t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true});});
  const post=(path,body)=>fetch(base+path,{method:'POST',redirect:'manual',body:new URLSearchParams(body)});
  const order=()=>post('/checkout',{email:'test@example.test',company:'Test',plan:'both'});
  const notify=async s=>{
    const payload=JSON.stringify({type:'checkout.session.completed',livemode:false,data:{object:{id:s.id}}});
    const sig=webhooks.generateTestHeaderString({payload,secret});
    return (await fetch(base+'/stripe/webhook',{method:'POST',body:payload,headers:{'stripe-signature':sig}})).status;
  };
  await start();
  assert.equal((await order()).status,303);
  const s=sessions[0],id=s.client_reference_id;
  for(const [key,value] of Object.entries({amount_total:29999,currency:'eur',livemode:true,
    customer_details:{email:'other@example.test'},subscription:null,customer:null})){
    const old=s[key];s[key]=value;
    assert.equal(await notify(s),200);
    assert.deepEqual(calls,[]);
    s[key]=old;
  }
  for(const [key,value] of Object.entries({status:'canceled',customer:'cus_other',livemode:true,
    pause_collection:{behavior:'void'},items:{has_more:false,data:[{quantity:1,price:{id:'price_a'}}]}})){
    const old=sub[key];sub[key]=value;
    assert.equal(await notify(s),200);
    assert.deepEqual(calls,[]);
    sub[key]=old;
  }
  assert.equal(await notify(s),503);
  assert.deepEqual(calls,[id+':apv',id+':tidsreg']);
  assert.equal(mail.length,0);
  await stop();
  await start();
  offline=false;
  s.subscription='sub_wrong';
  assert.equal(await notify(s),503);
  assert.equal(calls.length,2);
  s.subscription='sub_test';
  assert.equal(await notify(s),503); // both products ready, SMTP unavailable
  assert.deepEqual(calls,[id+':apv',id+':tidsreg',id+':tidsreg']);
  await stop();
  const db=new DatabaseSync(filename);
  assert.equal(db.prepare('SELECT count(*) n FROM activation_outbox').get().n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM checkout_steps WHERE completed_at IS NOT NULL').get().n,2);
  db.close();
  mailOffline=false;
  await start(30);
  for(let i=0;i<100 && !mail.length;i++) await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(mail.length,1);
  assert.equal((await order()).status,303);
  assert.equal(await notify(sessions[1]),503); // second order cannot claim same subscription
  assert.deepEqual(await Promise.all([notify(s),notify(s)]),[200,200]);
  assert.equal(calls.length,3);
  assert.equal(mail.length,1);
  const token=new URL(mail[0].link).searchParams.get('token');
  sub.status='canceled';
  assert.equal((await post('/test/aktiver',{token})).status,403);
  sub.status='active';
  assert.equal((await post('/test/aktiver',{token})).status,200);
  assert.equal((await post('/test/aktiver',{token})).status,410);
});
