import { test } from 'node:test';
import Stripe from 'stripe';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkoutServer } from './service.mjs';

test('prøvekøb, afbrudt køb, forkert pris, gentagelse og servergenstart', async t => {
  const dir=await mkdtemp(join(tmpdir(),'damperit-checkout-'));
  let server,base, calls=0, attempt=0, fail=false, seq=0, last;
  const sessions=new Map(), amount={price_apv:20000,price_both:30000};
  const sdk=new Stripe('sk_test_fixture_without_network_access');
  const stripe={
    webhooks:sdk.webhooks,
    checkout:{sessions:{
      create: async (params, options)=>{
        const id='cs_test_fixture'+(++seq);
        const price=params.line_items[0].price;
        const s={id,livemode:false,url:'https://checkout.stripe.com/c/pay/'+id,mode:params.mode,
          currency:'dkk',amount_total:amount[price],customer_details:{email:params.customer_email},
          customer:'cus_'+seq,subscription:'sub_'+seq,client_reference_id:params.client_reference_id,payment_status:'unpaid',status:'open',
          line_items:{data:[{quantity:1,price:{livemode:false,id:price,unit_amount:amount[price],currency:'dkk',recurring:{interval:'month',interval_count:1}}}]}};
        assert.equal(options.idempotencyKey,params.client_reference_id);
        assert.equal(params.customer_email,'demo@example.com');
        assert.ok(params.success_url.endsWith('{CHECKOUT_SESSION_ID}'));
        sessions.set(id,s);last=id;return s;
      },retrieve:async id=>sessions.get(id)
    }}
  };
  async function start() {
    server=checkoutServer({stripe, filename:join(dir,'orders.sqlite'),origin:'http://127.0.0.1',
      priceIds:{apv:'price_apv',both:'price_both'},webhookSecret:'whsec_fixture',provision:async o=>{
        assert.equal(o.companyName,'Demofirma');
        assert.ok(o.orderId);
        attempt++; if(fail) throw Error('adapter offline');calls++;
    }});
    server.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;
  }
  async function stop(){if(server?.listening) await new Promise((ok,err)=>server.close(e=>e?err(e):ok()));}
  t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true});});
  await start();
  const post=plan=>fetch(base+'/checkout',{method:'POST',redirect:'manual',body:new URLSearchParams({plan,company:'Demofirma',email:'demo@example.com'})});
  const webhook=(id,{sig,type='checkout.session.completed',live=false}={})=>{
    const payload=JSON.stringify({type,livemode:live,data:{object:{id}}});
    const signature=sig || sdk.webhooks.generateTestHeaderString({payload,secret:'whsec_fixture'});
    return fetch(base+'/stripe/webhook',{method:'POST',headers:{'stripe-signature':signature},body:payload});
  };
  const status=id=>fetch(base+'/checkout/retur?session_id='+id);
  assert.equal((await post('vagtplan')).status,400);
  const a=await post('apv'), id=last, s=sessions.get(id);
  assert.equal(a.status,303);
  assert.equal(a.headers.get('location'),s.url);
  assert.equal((await status(id)).status,202);
  assert.equal((await fetch(base+'/checkout/afbrudt')).status,200);
  assert.equal((await webhook(id,{sig:'invalid'})).status,400);
  assert.equal((await webhook(id)).status,200);
  assert.equal(calls,0);
  s.payment_status='paid';s.status='complete';
  s.line_items.data[0].price.unit_amount=1;
  assert.equal((await webhook(id)).status,200);
  assert.equal((await status(id)).status,202);
  s.line_items.data[0].price.unit_amount=20000;
  assert.equal((await webhook(id,{live:true})).status,200);
  assert.equal(calls,0);
  fail=true;
  assert.equal((await webhook(id)).status,503);
  assert.match(await (await status(id)).text(),/ikke udstedt/);
  await stop();await start();fail=false;
  const retried=await Promise.all([webhook(id),webhook(id,{type:'checkout.session.async_payment_succeeded'})]);
  assert.deepEqual(retried.map(r=>r.status),[200,200]);
  assert.equal(attempt,2);assert.equal(calls,1);
  assert.match(await (await status(id)).text(),/testmiljø oprettet/);
  await stop();await start();
  assert.equal((await webhook(id)).status,200);
  assert.equal(calls,1);
  assert.equal((await post('both')).status,303);
  assert.notEqual(last,id);
  assert.equal((await status(last)).status,202);
  assert.equal((await status('cs_live_fake')).status,404);
});

