import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {alerts,offsite,dailyBackup} from './operations.mjs';
import {privateOrigin,allowPhone,phoneMode} from './phone.mjs';
import {createMailbox} from './mailbox.mjs';
import {renewalGrace} from './renewal.mjs';

test('Kun forfaldne fornyelser giver syv dages frist',async()=>{
  const sub={status:'past_due',id:'sub_x',customer:'cus_x',livemode:false,collection_method:'charge_automatically'};
  const i={subscription:'sub_x',customer:'cus_x',livemode:false,collection_method:sub.collection_method,
    billing_reason:'subscription_cycle',attempted:true,status:'open',amount_remaining:20000,status_transitions:{finalized_at:100}};
  const check=(patch={},has_more=false)=>renewalGrace({invoices:{list:async()=>({data:[{...i,...patch}],has_more})}},sub,100000);
  assert.equal(await check(),true);
  for(const patch of [{subscription:'sub_other'},{customer:'cus_other'},{livemode:true},{billing_reason:'subscription_create'},
    {attempted:false},{status_transitions:null},{status_transitions:{finalized_at:101}},{amount_remaining:0},{status:'paid'}])
    assert.equal(await check(patch),false);
  assert.equal(await check({},true),false);
});

test('Fejlmeldinger går kun til ejeren og begrænses pr. time',async()=>{
  let now=0;
  const messages=[];
  const report=alerts({async sendMail(m){messages.push(m);return {accepted:[m.to]}}},'owner@example.test',()=>now);
  await report('stripe');await report('stripe');await report('secret');await report('mail');
  assert.equal(messages.length,2);
  now=3600000;
  await report('stripe');
  assert.equal(messages.length,3);
  assert.ok(messages.every(m=>m.to==='owner@example.test'&&!m.text.includes('secret')));
});

test('Backup stopper ved fejl og deler ingen Stripe- eller mailnøgler med restic',async()=>{
  const e={DAMPERIT_RESTIC:resolve('restic'),DAMPERIT_PASSWORD_FILE:resolve('password'),
    DAMPERIT_REPOSITORY:'sftp:test:backup',STRIPE_SECRET_KEY:'private',TEST_SMTP_PASSWORD:'private'};
  const commands=[];
  await offsite('copy',e,async(bin,args,options)=>{
    assert.equal(options.cwd,'copy');
    assert.ok(!JSON.stringify(options).includes('private'));
    commands.push(args[0]);
  });
  assert.deepEqual(commands,['backup','check']);
  await assert.rejects(offsite('copy',{}));
  const events=[];
  await dailyBackup('test',c=>events.push(c),e,async()=>{throw Error()},async()=>events.push('unexpected'))();
  await dailyBackup('test',c=>events.push(c),e,async()=>{},async()=>{throw Error()})();
  assert.deepEqual(events,['backup','remote']);
});

test('Mobiltest kræver korrekt enhed, TLS, vært og formularoprindelse',async()=>{
  const e={TEST_TAIL_IP:'100.64.1.1',TEST_PHONE_IP:'100.64.1.2',TEST_TAIL_HOST:'test.example.ts.net'};
  assert.equal(phoneMode(e),null);
  const origin=privateOrigin(e);
  assert.throws(()=>privateOrigin({...e,TEST_TAIL_IP:'0.0.0.0'}));
  const req={url:'/test/aktiver',method:'POST',socket:{encrypted:true,remoteAddress:e.TEST_PHONE_IP,localAddress:e.TEST_TAIL_IP},
    headers:{origin,host:new URL(origin).host}};
  assert.ok(allowPhone(req,e,13015));
  for(const headers of [{origin:null},{host:'example.test'},{'x-forwarded-for':'100.64.1.2'}])
    assert.ok(!allowPhone({...req,headers:{...req.headers,...headers}},e,13015));
  for(const socket of [{encrypted:false},{remoteAddress:'100.64.1.3'}])
    assert.ok(!allowPhone({...req,socket:{...req.socket,...socket}},e,13015));
  let mail;
  const mailbox=createMailbox({...e,TEST_PHONE_ENABLED:'yes',CHECKOUT_ORIGIN:'http://127.0.0.1:3015',
    TEST_SMTP_HOST:'mail.example.test',TEST_SMTP_USER:'owner@example.test',TEST_SMTP_PASSWORD:'test'},
    ()=>({async sendMail(m){mail=m;return {accepted:[m.to]}}}));
  const link=origin+'/test/aktiver?token='+'x'.repeat(43);
  await mailbox.send({to:'test@example.test',link});
  assert.ok(mail.text.includes(link)&&!mail.text.includes('127.0.0.1'));
  await assert.rejects(mailbox.send({to:'test@example.test',link:link.replace(origin,'https://example.test')}));
});
