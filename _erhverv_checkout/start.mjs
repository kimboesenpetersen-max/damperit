import {phoneMode} from './phone.mjs';
import {alerts,dailyBackup} from './operations.mjs';
import {persistentSandbox} from './persistent.mjs';
import {coldCopy} from './snapshot.mjs';
import {resolve} from 'node:path';
import {createMailbox} from './mailbox.mjs';
import {randomBytes} from 'node:crypto';
import {localDelivery} from './local.mjs';
import Stripe from 'stripe';
import { checkoutServer } from './service.mjs';
const e=process.env;
if (!/^(?:sk|rk)_test_/.test(e.STRIPE_SECRET_KEY || '')) throw new Error('Serveren starter kun med en Stripe-testnøgle');
if (!e.CHECKOUT_DB || !e.CHECKOUT_ORIGIN) throw new Error('Angiv CHECKOUT_DB og CHECKOUT_ORIGIN');
const priceIds={apv:e.STRIPE_PRICE_APV};
if(e.STRIPE_PRICE_TIDSREG) priceIds.tidsreg=e.STRIPE_PRICE_TIDSREG;
if(e.STRIPE_PRICE_BOTH) priceIds.both=e.STRIPE_PRICE_BOTH;
const port=Number(e.PORT||3015);
const stripe=new Stripe(e.STRIPE_SECRET_KEY);
let adapter,stopBackup;
const root=e.DAMPERIT_TEST_ROOT && resolve(e.DAMPERIT_TEST_ROOT);
if(e.TEST_PHONE_ENABLED==='yes'&&!root)throw Error('Mobiltest kræver egen testmappe');
if(root && e.TEST_MAIL_ENABLED!=='yes')throw Error('Vælg testmail');

const external=e.TEST_MAIL_ENABLED==='yes';
if(e.LOCAL_SMTP_PORT||external){
  if(e.CHECKOUT_ORIGIN!=='http://127.0.0.1:'+port || e.CHECKOUT_DB!==':memory:') throw Error('Lokale testfirmaer kræver loopback og :memory:');
  for(const [key,id] of Object.entries(priceIds)){
    const p=await stripe.prices.retrieve(id).catch(()=>{throw Error('Kunne ikke hente testpris. Kontrollér sandkasse og nøglens tilladelser.');});
    if(p.livemode!==false||!p.active||p.currency!=='dkk'||p.unit_amount!==(key==='both'?30000:20000)||p.recurring?.interval!=='month'||p.recurring.interval_count!==1) throw Error('Kontrollér testpris '+key);
  }
  const mailbox=external?createMailbox(e):null;
  if(mailbox)try { await mailbox.transport.verify(); } catch { throw Error('SMTP-test fejlede. Kontrollér server, TLS-port og appkode.'); }
  if(root){
    // Check read permission before accepting an order. Do not log account data.
    await stripe.subscriptions.list({limit:1}).catch(()=>{
      throw Error('Kontrollér læseadgang til Subscriptions i sandkassen.');
    });
    await stripe.invoices.list({limit:1}).catch(()=>{
      throw Error('Kontrollér læseadgang til Invoices i sandkassen.');
    });
    const phone=phoneMode(e);
    const persistent=persistentSandbox({root,phone,apvPath:e.APV_TEST_FIXTURE,timePath:e.TIDSREG_TEST_FIXTURE});
    adapter={persistent,phone,report:alerts(mailbox.transport,e.TEST_SMTP_USER,Date.now,persistent.filename),deliverTestActivation:mailbox.send,async stop(){
      await persistent.stop();
      mailbox.transport.close();
      coldCopy(root,root+'-backup-'+Date.now());
      console.log('Lokal testbackup kontrolleret.');
    }};
  }else adapter=await localDelivery({mailbox,apvPath:e.APV_TEST_FIXTURE,timePath:e.TIDSREG_TEST_FIXTURE,port:Number(e.LOCAL_SMTP_PORT)});
}
const server=checkoutServer({stripe,filename:adapter?.persistent?.filename||e.CHECKOUT_DB,origin:e.CHECKOUT_ORIGIN,priceIds,external,webhookSecret:e.STRIPE_WEBHOOK_SECRET || (adapter && "whsec_"+randomBytes(32).toString("hex")),...adapter,reconcileMs:adapter?15000:0});
if(adapter?.persistent){
  await adapter.persistent.restore();
  if(server.mobile){
    await new Promise((ok,fail)=>{
      server.mobile.once('error',()=>fail(Error('Privat aktiveringsport er ikke tilgængelig')));
      server.mobile.listen(13015,adapter.phone.ip,ok);
    });
  }
  stopBackup=dailyBackup(root,adapter.report,e);
}
server.listen(port,'127.0.0.1',()=>{if(adapter)console.log('Åbn '+e.CHECKOUT_ORIGIN+'/checkout på denne pc. Kun til test.');});
let stopping=false;
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,async()=>{
  if(stopping)return;
  stopping=true;
  if(server.mobile)await new Promise(done=>server.mobile.close(done));
  server.close();
  await server.finished;
  await stopBackup?.();
  await adapter?.stop();
});
