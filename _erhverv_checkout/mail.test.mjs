import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {SMTPServer} from 'smtp-server';
import Stripe from 'stripe';
import {checkoutServer} from './service.mjs';
import {localDelivery} from './local.mjs';

const {APV_TEST_FIXTURE:apvPath,TIDSREG_TEST_FIXTURE:timePath}=process.env;
test('Tre planer gennem lokal SMTP, engangslink, firmaadgang og login', {skip:!apvPath||!timePath},async t=>{
  const inbox=[];
  const smtp=new SMTPServer({disabledCommands:['STARTTLS','AUTH'],onData(stream,session,done){
    let raw='';
    stream.on('data',d=>raw+=d);
    stream.on('end',()=>{
      inbox.push({to:session.envelope.rcptTo[0].address,text:Buffer.from(raw.split('\r\n\r\n')[1],'base64').toString()});
      done();
    });
  }});
  await new Promise(resolve=>smtp.listen(0,'127.0.0.1',resolve));
  t.after(()=>smtp.close());
  const adapter=await localDelivery({apvPath,timePath,port:smtp.server.address().port});
  t.after(()=>adapter.stop());
  const sdk=new Stripe('sk_test_without_network'), secret='whsec_local_fixture';
  const sessions=new Map(), priceIds={apv:'price_a',tidsreg:'price_t',both:'price_b'};
  const stripe={webhooks:sdk.webhooks,checkout:{sessions:{
    create:async p=>{
      const id='cs_test_'+sessions.size,price=p.line_items[0].price;
      const s={id,customer:'cus_'+id,subscription:'sub_'+id,url:'https://checkout.stripe.com/c/pay/'+id,livemode:false,mode:p.mode,currency:"dkk",amount_total:price==="price_b"?30000:20000,client_reference_id:p.client_reference_id,
        customer_details:{email:p.customer_email},status:'complete',payment_status:'paid',
        line_items:{data:[{quantity:1,price:{livemode:false,id:price,unit_amount:price==='price_b'?30000:20000,currency:'dkk',recurring:{interval:'month',interval_count:1}}}]}};
      sessions.set(id,s);return s;
    },retrieve:async id=>sessions.get(id)
  }}};
  const server=checkoutServer({stripe,priceIds,webhookSecret:secret,filename:':memory:',origin:'http://127.0.0.1',...adapter,reconcileMs:40});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const post=(path,fields)=>fetch(path,{method:'POST',body:new URLSearchParams(fields),redirect:'manual'});
  const form=await (await fetch(base+'/checkout')).text();
  assert.equal((await post(base+'/checkout',{plan:'apv',company:'Test',email:'a@example.org'})).status,400);
  for(const plan of Object.keys(priceIds)){
    assert.ok(form.includes('value="'+plan+'"'));
    const email=plan+'@example.test',company='Test '+plan;
    const r=await post(base+'/checkout',{email,company,plan});
    assert.equal(r.status,303);
    const id=r.headers.get('location').split('/').pop();
    const payload=JSON.stringify({type:'checkout.session.completed',livemode:false,data:{object:{id}}});
    const sig=sdk.webhooks.generateTestHeaderString({payload,secret});
    const hook=()=>fetch(base+'/stripe/webhook',{method:'POST',headers:{'stripe-signature':sig},body:payload});
    if(plan==='both'){
      // No webhook or return visit. The isolated server must pick up the paid session.
      for(let i=0;i<100 && inbox.length<3;i++) await new Promise(resolve=>setTimeout(resolve,30));
      assert.equal(inbox.length,3);
    }
    for(let i=0;i<2;i++)assert.equal((await hook()).status,200);
    assert.equal(inbox.length,sessions.size);
    const msg=inbox.at(-1);
    assert.equal(msg.to,email);
    const link=new URL(msg.text.match(/http:\/\/\S+/)[0]);
    assert.equal((await fetch(base+link.pathname+link.search)).status,200);
    const claim=()=>post(base+link.pathname,link.searchParams);
    const page=await (await claim()).text();
    assert.equal((await claim()).status,410);
    const links=[...page.matchAll(/href="([^"]+)">Åbn (\w+)/g)].map(m=>[m[2],new URL(m[1])]);
    assert.deepEqual(links.map(([key])=>key),plan==='both'?['APV','TidsReg']:plan==='apv'?['APV']:['TidsReg']);
    for(const [key,url] of links){
      const secret='Demo-only-Pass-4682';
      if(key==='APV'){
        const code=page.match(/<code>([A-Za-z0-9_-]{32})<\/code>/)[1];
        const res=await post(url.origin+'/auth/foerste-admin',{name:'Test Admin',code,password:secret,password2:secret});
        assert.equal(res.status,303);
        const login=await post(url.href,{login:email,password:secret});
        assert.equal(login.status,303);
        const me=await fetch(url.origin+'/api/me',{headers:{cookie:login.headers.get('set-cookie').split(';')[0]}});
        assert.equal((await me.json()).app.companyName,company);
      }else{
        const send=path=>fetch(url.origin+path,{method:'POST',headers:{'X-TR':'admin','content-type':'application/json'},body:JSON.stringify({login:email,secret})});
        assert.equal((await send('/api/invitation/'+url.searchParams.get('invitation'))).status,200);
        assert.equal((await send('/api/login')).status,200);
      }
    }
  }
});
