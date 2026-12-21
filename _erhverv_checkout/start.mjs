import Stripe from 'stripe';
import { checkoutServer } from './service.mjs';
const e=process.env;
if (!/^(?:sk|rk)_test_/.test(e.STRIPE_SECRET_KEY || '')) throw new Error('Serveren starter kun med en Stripe-testnøgle');
if (!e.CHECKOUT_DB || !e.CHECKOUT_ORIGIN) throw new Error('Angiv CHECKOUT_DB og CHECKOUT_ORIGIN');
const priceIds={apv:e.STRIPE_PRICE_APV};
if(e.STRIPE_PRICE_TIDSREG) priceIds.tidsreg=e.STRIPE_PRICE_TIDSREG;
if(e.STRIPE_PRICE_BOTH) priceIds.both=e.STRIPE_PRICE_BOTH;
checkoutServer({stripe:new Stripe(e.STRIPE_SECRET_KEY),filename:e.CHECKOUT_DB,origin:e.CHECKOUT_ORIGIN,priceIds,webhookSecret:e.STRIPE_WEBHOOK_SECRET}).listen(Number(e.PORT || 3015),'127.0.0.1');

