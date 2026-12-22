import test from 'node:test';
import assert from 'node:assert/strict';
import {createMailbox} from './mailbox.mjs';
test('Testlevering er låst til afsenderens egen indbakke med TLS',async()=>{
  const user='owner@example.invalid',origin='http://127.0.0.1:3015';
  const env={TEST_SMTP_USER:user,TEST_SMTP_PASSWORD:'dummy',TEST_SMTP_HOST:'smtp.example.invalid',CHECKOUT_ORIGIN:origin};
  const link=origin+'/test/aktiver?token='+'a'.repeat(43);
  const sent=[];
  const box=createMailbox(env,opts=>{
    assert.equal(opts.requireTLS,true);assert.equal(opts.tls.rejectUnauthorized,true);
    return {sendMail:async m=>{sent.push(m);return {accepted:[m.to]}}};
  });
  await box.send({to:'buyer@example.test',link});
  assert.equal(sent[0].to,user);
  await assert.rejects(box.send({to:'other@example.org',link}));
  await assert.rejects(box.send({to:'buyer@example.test',link:link.replace(origin,'https://example.org')}));
  assert.equal(sent.length,1);
  assert.throws(()=>createMailbox({...env,TEST_SMTP_PORT:'25'}));
});

test('Ekstern mailtest tillader kun formular fra testserverens egen adresse',async t=>{
  const {checkoutServer}=await import('./service.mjs');
  const {once}=await import('node:events');
  const origin='http://127.0.0.1:3015';
  const server=checkoutServer({stripe:{},filename:':memory:',priceIds:{apv:'price_a'},origin,external:true,access:()=>[],webhookSecret:'whsec_test'});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  const {request}=await import('node:http');
  const response=(method,headers)=>new Promise((resolve,reject)=>{
    const req=request({host:'127.0.0.1',port:server.address().port,path:'/checkout',method,headers},res=>{
      res.resume();resolve([res.statusCode,res.headers['referrer-policy']]);
    });req.on('error',reject);req.end();
  });
  const host=new URL(origin).host;
  const send=async(method,headers)=>(await response(method,headers))[0];
  assert.deepEqual(await response('GET',{host}),[200,'strict-origin']);
  assert.equal(await send('POST',{host,origin:'null'}),403);
  assert.equal(await send('GET',{host}),200);
  assert.equal(await send('GET',{host:'example.test'}),403);
  assert.equal(await send('POST',{host,origin:'https://example.test'}),403);
  assert.equal(await send('POST',{host,origin}),415);
});
