import {renewalGrace} from './renewal.mjs';
import { fulfillment } from './fulfillment.mjs';
import {checkoutForm} from './form.mjs';
import {testAddress} from './local.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { createTestActivation } from './activation.mjs';

const amounts = {apv: 20000, tidsreg: 20000, both: 30000};
const tracked = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);
const sessionId = /^cs_test_[a-zA-Z0-9_]+$/;
const orderId = /^[a-f0-9-]{36}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const headers = {'cache-control':'no-store','content-type':'text/plain; charset=utf-8','referrer-policy':'no-referrer','x-content-type-options':'nosniff'};
const reply = (res, code, message) => { res.writeHead(code, headers); res.end(message); };
const body = async (req) => { const chunks=[]; let bytes=0; for await (const chunk of req) { bytes+=chunk.length; if(bytes>65536) return null; chunks.push(chunk); } return Buffer.concat(chunks); };

export function checkoutServer({ stripe, filename, origin, priceIds, webhookSecret, provision, provisionProduct, deliverTestActivation, access, now, persistent, external=false, phone, report=()=>{}, reconcileMs=0 }) {
  const local = ['127.0.0.1','localhost','[::1]'];
  const publicUrl = new URL(origin);
  if (publicUrl.origin !== origin || (!local.includes(publicUrl.hostname) && publicUrl.protocol !== 'https:')) throw new Error('Ugyldig checkout-adresse');
  if (typeof webhookSecret !== 'string' || !webhookSecret.startsWith('whsec_') || !priceIds.apv || Object.values(priceIds).some(x => !/^price_[A-Za-z0-9_]+$/.test(x)) || new Set(Object.values(priceIds)).size !== Object.values(priceIds).length) throw new Error('Ugyldig Stripe-testopsætning');

  if(phone&&(!persistent||!external))throw Error("Mobiltest kræver egen sandkasse");
  if(persistent){
    if(access || provision || provisionProduct || publicUrl.hostname!=='127.0.0.1' || filename!==persistent.filename || !deliverTestActivation)
      throw Error('Separat lokal mappe og mail kræves');
    provisionProduct=persistent.provisionProduct;
  }
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, company TEXT NOT NULL, email TEXT NOT NULL, plan TEXT NOT NULL,
      stripe_session TEXT UNIQUE, state TEXT NOT NULL DEFAULT 'pending'
    );`);
  const lookup = db.prepare('SELECT * FROM orders WHERE id = ?');
  const jobs = fulfillment(db, {provision, provisionProduct});
  // Replayable product jobs require a current entitlement. The disposable
  // Windows demo uses a restricted Checkout key and cannot outlive its process.
  const durable = Boolean(provisionProduct && filename!==':memory:');
  if (durable && (!stripe.subscriptions?.retrieve || access || (external && !persistent) || publicUrl.hostname!=='127.0.0.1')) {
    db.close();
    throw Error('Varig test kræver lokal abonnementskontrol uden midlertidige firmaer');
  }
  async function entitled(orderId,existing=false) {
    const row=db.prepare(`SELECT subscription_id,customer_id,plan FROM checkout_payments
      JOIN orders ON orders.id=checkout_payments.order_id WHERE order_id=?`).get(orderId);
    if (!row) return false;
    const sub=await stripe.subscriptions.retrieve(row.subscription_id);
    const item=sub?.items?.data?.[0];
    return sub?.livemode===false && sub.id===row.subscription_id && sub.customer===row.customer_id &&
      !sub.pause_collection && sub.items?.has_more===false &&
      sub.items.data?.length===1 && item?.quantity===1 && item.price?.id===priceIds[row.plan] &&
      (sub.status==='active'||(existing && await renewalGrace(stripe,sub,(now||Date.now)())));
  }
  const authorize=durable ? entitled : undefined;
  if(persistent){
    persistent.setGuard(async id=>{
      const row=lookup.get(id);
      if(row?.state!=='test_ready'||!db.prepare('SELECT redeemed_at FROM test_activations WHERE order_id=?').get(id)?.redeemed_at)return false;
      try{return await entitled(id,true)}catch{report('stripe');return false}
    });
    access=id=>persistent.access(id,lookup.get(id)?.plan);
  }
  const activation=deliverTestActivation && jobs.enabled ?
    createTestActivation({db, origin:phone?.origin||origin, deliver:deliverTestActivation, access, now, authorize,report,renewable:Boolean(persistent)}) : null;

  async function complete(id) {
    if (typeof id !== 'string' || !sessionId.test(id) || !db.prepare('SELECT 1 FROM orders WHERE stripe_session=?').get(id)) return;
    const session = await stripe.checkout.sessions.retrieve(id, {expand: ['line_items']});
    const key = session.client_reference_id || '';
    if (typeof key!=='string' || !orderId.test(key)) return;
    const o = lookup.get(key);
    if(persistent && o?.stripe_session===id && o.state==='pending' && session.id===id && session.livemode===false && session.status==='expired'){
      db.prepare("UPDATE orders SET state='expired' WHERE id=? AND state='pending'").run(key);
      return;
    }
    if (!o || o.stripe_session !== id || !Object.hasOwn(amounts,o.plan) || !priceIds[o.plan]) return;
    if (provisionProduct && !testAddress.test(o.email)) return;
    const lines = session.line_items?.data || [], p = lines[0]?.price;
    if (session.id!==id || session.currency!=='dkk' || session.amount_total!==amounts[o.plan] ||
        session.livemode !== false || session.mode !== 'subscription' || session.status !== 'complete' || session.payment_status !== 'paid' ||
        !Array.isArray(lines) || lines.length !== 1 || session.line_items.has_more || lines[0].quantity !== 1 ||
        !p || p.livemode!==false || p.id !== priceIds[o.plan] || p?.unit_amount !== amounts[o.plan] || p?.currency !== 'dkk' ||
        p?.recurring?.interval !== 'month' || p?.recurring?.interval_count !== 1 ||
        typeof session.customer_details?.email!=='string' || session.customer_details.email.toLowerCase() !== o.email.toLowerCase()) return;
    await jobs.complete(o, session, activation, authorize);
  }
  const server = createServer(async (req,res) => {
    try {
      if(external && (req.headers.host!==publicUrl.host || req.headers['x-forwarded-for'] || (req.method==='POST' && req.headers.origin!==origin && req.url!=='/stripe/webhook')))return reply(res,403,'Kun lokal test.');
      const url = new URL(req.url, origin);
      if(access && req.method==='GET' && url.pathname==='/checkout'){
        res.writeHead(200,{...headers,'referrer-policy':'strict-origin','content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"});
        return res.end(checkoutForm(priceIds,external));
      }
      if (req.method === 'POST' && url.pathname === '/checkout') {
        if (!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) return reply(res,415,'Brug købsformularen.');
        const bytes = await body(req); if(!bytes) return reply(res,413,'Formularen er for stor.');
        const form = new URLSearchParams(bytes.toString());
        const company = form.get('company')?.trim() || '', email = form.get('email')?.trim() || '', plan = form.get('plan') || '';
        if((access || provisionProduct) && (!testAddress.test(email)||email.length>100||company.length<2||company.length>80)) return reply(res,400,'Brug testdata og en adresse på @example.test.');
        if(!Object.hasOwn(amounts,plan) || !Object.hasOwn(priceIds,plan) || !company || company.length>120 || /[\u0000-\u001f]/.test(company) || email.length>254 || !emailPattern.test(email)) return reply(res,400,'Udfyld firmanavn og e-mail, og vælg et tilgængeligt testprodukt.');
        const id=randomUUID();
        db.prepare('INSERT INTO orders (id,company,email,plan) VALUES (?,?,?,?)').run(id,company,email,plan);
        try {
          const s = await stripe.checkout.sessions.create({
            mode:'subscription', integration_identifier:'damperit-erhverv-sandbox-kpfzjthm', line_items:[{price:priceIds[plan],quantity:1}],
            customer_email:email, client_reference_id:id,
            success_url:origin+'/checkout/retur?session_id={CHECKOUT_SESSION_ID}',
            cancel_url:origin+'/checkout/afbrudt',
          },{idempotencyKey:id});
          if(!sessionId.test(s.id || '') || s.livemode!==false || !s.url || new URL(s.url).origin!=='https://checkout.stripe.com') throw new Error('Unexpected checkout response');
          db.prepare('UPDATE orders SET stripe_session=? WHERE id=?').run(s.id,id);
          res.writeHead(303,{'location':s.url,'cache-control':'no-store'}); return res.end();
        } catch { db.prepare('DELETE FROM orders WHERE id=? AND stripe_session IS NULL').run(id); throw new Error('Checkout unavailable'); }
      }
      if(req.method==='POST' && url.pathname==='/stripe/webhook'){
        const raw=await body(req); if(!raw) return reply(res,413,'For stor.');
        let event; try { event=stripe.webhooks.constructEvent(raw,req.headers['stripe-signature'],webhookSecret); }
        catch {return reply(res,400,'Ugyldig signatur.');}
        if(event.livemode===false && tracked.has(event.type)) await complete(event.data?.object?.id);
        return reply(res,200,'OK');
      }
      if(!phone && activation && url.pathname==='/test/aktiver') return await activation.handle(req,res,url,body);
      if(req.method==='GET' && url.pathname==='/checkout/retur'){
        const id=url.searchParams.get('session_id') || '';
        const o=sessionId.test(id) && db.prepare('SELECT state FROM orders WHERE stripe_session=?').get(id);
        if(!o) return reply(res,404,'Testkøbet blev ikke fundet.');
        if(o.state==='pending') return reply(res,202,'Afventer bekræftelse fra Stripe. Opdatér siden om lidt.');
        return reply(res,200,o.state==='test_ready' ? 'Testbetaling bekræftet. Internt testmiljø oprettet.' : 'Testbetaling bekræftet. Der er ikke udstedt kundeadgang.');
      }
      if(req.method==='GET' && url.pathname==='/checkout/afbrudt') return reply(res,200,'Købet blev afbrudt. Der blev ikke udstedt adgang.');
      return reply(res,404,'Ikke fundet.');
    } catch { report('checkout');return reply(res,503,'Testkøb midlertidigt utilgængeligt.'); }
  });
  if(phone){
    server.mobile=phone.server(async(req,res)=>{
      try{
        const url=new URL(req.url,phone.origin);
        if(url.pathname!=='/test/aktiver'||url.origin!==phone.origin)return reply(res,404,'Ikke fundet.');
        await activation.handle(req,res,url,body);
      }catch{report('checkout');if(!res.headersSent)reply(res,503,'Prøv igen.');else res.destroy()}
    });
  }
  // Only self-contained sandboxes poll pending local orders. Other test adapters
  // recover previously verified work, never an arbitrary Checkout session.
  let timer, stopping=false, sweep;
  if(reconcileMs){
    const disposable=filename===':memory:';
    if(!activation || publicUrl.hostname!=='127.0.0.1' || !Number.isSafeInteger(reconcileMs) ||
       reconcileMs<1 || reconcileMs>2147483647 ||
       (disposable ? !access : (!persistent && (access || external || !provisionProduct)))) {
      db.close();
      throw Error('Automatisk kontrol kræver lokalt testmiljø');
    }
    const waiting=db.prepare(`
      SELECT o.stripe_session FROM orders o
      LEFT JOIN checkout_payments p ON p.order_id=o.id
      LEFT JOIN test_activations a ON a.order_id=o.id
      LEFT JOIN activation_outbox q ON q.order_id=o.id
      WHERE o.stripe_session IS NOT NULL AND (
        (?=1 AND o.state='pending') OR
        (p.order_id IS NOT NULL AND (
          o.state='paid' OR
          (o.state='test_ready' AND a.redeemed_at IS NULL AND
            ((a.order_id IS NULL AND q.order_id IS NULL) OR (q.retry_at<=? AND (?=0 OR q.attempts<5))))
        ))
      )`);
    async function reconcile(){
      for(const row of waiting.all(Number(disposable||Boolean(persistent)),(now || Date.now)(),Number(Boolean(persistent)))){
        if(stopping) break;
        try { await complete(row.stripe_session); }
        catch { report('checkout');console.warn('Kontrol af testkøb mislykkedes. Prøver igen.'); }
      }
      if(!stopping) timer=setTimeout(run,reconcileMs).unref();
    }
    function run(){sweep=reconcile().catch(()=>{
      report('checkout');
      if(!stopping)timer=setTimeout(run,reconcileMs).unref();
    })}
    server.once('listening',()=>{timer=setTimeout(run,reconcileMs).unref()});
  }
  server.finished=new Promise(resolve=>{
    server.on('close',async()=>{stopping=true;clearTimeout(timer);await sweep;db.close();resolve()});
  });
  return server;
}
