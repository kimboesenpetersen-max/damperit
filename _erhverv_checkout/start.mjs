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
let adapter;
if(e.LOCAL_SMTP_PORT){
  if(e.CHECKOUT_ORIGIN!=='http://127.0.0.1:'+port || e.CHECKOUT_DB!==':memory:') throw Error('Lokale testfirmaer kræver loopback og :memory:');
  for(const [key,id] of Object.entries(priceIds)){
    const p=await stripe.prices.retrieve(id);
    if(p.livemode!==false||!p.active||p.currency!=='dkk'||p.unit_amount!==(key==='both'?30000:20000)||p.recurring?.interval!=='month'||p.recurring.interval_count!==1) throw Error('Kontrollér testpris '+key);
  }
  adapter=await localDelivery({apvPath:e.APV_TEST_FIXTURE,timePath:e.TIDSREG_TEST_FIXTURE,port:Number(e.LOCAL_SMTP_PORT)});
}
const server=checkoutServer({stripe,filename:e.CHECKOUT_DB,origin:e.CHECKOUT_ORIGIN,priceIds,webhookSecret:e.STRIPE_WEBHOOK_SECRET,...adapter,reconcileMs:adapter?15000:0});
server.listen(port,'127.0.0.1');
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>server.close(()=>adapter?.stop()));
