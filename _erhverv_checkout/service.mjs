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

export function checkoutServer({ stripe, filename, origin, priceIds, webhookSecret, provision, deliverTestActivation, access, now, external=false, reconcileMs=0 }) {
  const local = ['127.0.0.1','localhost','[::1]'];
  const publicUrl = new URL(origin);
  if (publicUrl.origin !== origin || (!local.includes(publicUrl.hostname) && publicUrl.protocol !== 'https:')) throw new Error('Ugyldig checkout-adresse');
  if (typeof webhookSecret !== 'string' || !webhookSecret.startsWith('whsec_') || !priceIds.apv || Object.values(priceIds).some(x => !/^price_[A-Za-z0-9_]+$/.test(x)) || new Set(Object.values(priceIds)).size !== Object.values(priceIds).length) throw new Error('Ugyldig Stripe-testopsætning');

  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, company TEXT NOT NULL, email TEXT NOT NULL, plan TEXT NOT NULL,
      stripe_session TEXT UNIQUE, state TEXT NOT NULL DEFAULT 'pending'
    );`);
  const lookup = db.prepare('SELECT * FROM orders WHERE id = ?');
  const pending = new Map();
  const activation=deliverTestActivation && provision ? createTestActivation({db, origin, deliver:deliverTestActivation, access, now}) : null;

  async function complete(id) {
    if (!sessionId.test(id || '')) return;
    const session = await stripe.checkout.sessions.retrieve(id, {expand: ['line_items']});
    const key = session.client_reference_id || '';
    if (!orderId.test(key)) return;
    const o = lookup.get(key);
    if (!o || o.stripe_session !== id) return;
    const lines = session.line_items?.data || [], p = lines[0]?.price;
    if (session.id!==id || (access && (session.currency!=='dkk' || session.amount_total!==amounts[o.plan])) ||
        session.livemode !== false || session.mode !== 'subscription' || session.status !== 'complete' || session.payment_status !== 'paid' ||
        lines.length !== 1 || session.line_items.has_more || lines[0].quantity !== 1 ||
        p?.id !== priceIds[o.plan] || p?.unit_amount !== amounts[o.plan] || p?.currency !== 'dkk' ||
        p?.recurring?.interval !== 'month' || p?.recurring?.interval_count !== 1 ||
        (activation && session.customer_details?.email?.toLowerCase() !== o.email.toLowerCase())) return;
    db.prepare("UPDATE orders SET state='paid' WHERE id=? AND state='pending'").run(key);
    if (!provision) return;
    if (pending.has(key)) return pending.get(key);
    if (lookup.get(key)?.state === 'test_ready') return activation?.send(key);
    const task = Promise.resolve().then(async () => {
      // Adapter must be isolated and use orderId as its durable idempotency key.
      await provision({orderId:key, companyName:o.company, email:o.email, plan:o.plan});
      db.prepare("UPDATE orders SET state='test_ready' WHERE id=? AND state='paid'").run(key);
      await activation?.send(key);
    });
    pending.set(key,task);
    try { await task; } finally { pending.delete(key); }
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
        if(access && (!testAddress.test(email)||email.length>100||company.length<2||company.length>80)) return reply(res,400,'Brug testdata og en adresse på @example.test.');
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
      if(activation && url.pathname==='/test/aktiver') return await activation.handle(req,res,url,body);
      if(req.method==='GET' && url.pathname==='/checkout/retur'){
        const id=url.searchParams.get('session_id') || '';
        const o=sessionId.test(id) && db.prepare('SELECT state FROM orders WHERE stripe_session=?').get(id);
        if(!o) return reply(res,404,'Testkøbet blev ikke fundet.');
        if(o.state==='pending') return reply(res,202,'Afventer bekræftelse fra Stripe. Opdatér siden om lidt.');
        return reply(res,200,o.state==='test_ready' ? 'Testbetaling bekræftet. Internt testmiljø oprettet.' : 'Testbetaling bekræftet. Der er ikke udstedt kundeadgang.');
      }
      if(req.method==='GET' && url.pathname==='/checkout/afbrudt') return reply(res,200,'Købet blev afbrudt. Der blev ikke udstedt adgang.');
      return reply(res,404,'Ikke fundet.');
    } catch { return reply(res,503,'Testkøb midlertidigt utilgængeligt.'); }
  });
  // Only for the disposable sandbox. No browser return or public endpoint is needed.
  let timer, stopping=false, sweep;
  if(reconcileMs){
    if(!access || !activation || filename!==':memory:' || publicUrl.hostname!=='127.0.0.1') {
      db.close();
      throw Error('Automatisk kontrol kræver lokalt testmiljø');
    }
    const waiting=db.prepare(`SELECT stripe_session FROM orders WHERE stripe_session IS NOT NULL AND
      (state IN ('pending','paid') OR (state='test_ready' AND NOT EXISTS
      (SELECT 1 FROM test_activations a WHERE a.order_id=orders.id)))`);
    async function reconcile(){
      for(const row of waiting.all()){
        if(stopping) break;
        try { await complete(row.stripe_session); }
        catch { console.warn('Kontrol af testkøb mislykkedes. Prøver igen.'); }
      }
      if(!stopping) timer=setTimeout(run,reconcileMs).unref();
    }
    function run(){sweep=reconcile()}
    server.once('listening',()=>{timer=setTimeout(run,reconcileMs).unref()});
  }
  server.on('close',async()=>{stopping=true;clearTimeout(timer);await sweep;db.close()});
  return server;
}
