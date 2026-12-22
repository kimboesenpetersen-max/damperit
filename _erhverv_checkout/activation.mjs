import { createHash, randomBytes } from 'node:crypto';

const valid = /^[A-Za-z0-9_-]{43}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const securityHeaders = {
  'cache-control':'no-store',
  'referrer-policy':'no-referrer',
  'x-content-type-options':'nosniff',
  'content-security-policy':"default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};
const respond = (res, status, message, html=false, form=false) => {
  res.writeHead(status,{...securityHeaders,'referrer-policy':form?'strict-origin':'no-referrer','content-type':html?'text/html; charset=utf-8':'text/plain; charset=utf-8'});
  res.end(message);
};

export function createTestActivation({db, origin, deliver, access, authorize, renewable=false, report=()=>{}, now=Date.now}) {
  if(typeof deliver!=='function') throw new TypeError('Test delivery callback required');
  db.exec(`CREATE TABLE IF NOT EXISTS test_activations(
    order_id TEXT PRIMARY KEY NOT NULL REFERENCES orders(id), token_hash TEXT UNIQUE NOT NULL,
    expires_at INTEGER NOT NULL, redeemed_at INTEGER
  );`);
  // A pending marker and the token hash are committed together before SMTP.
  // Existing activations without a marker have already been dispatched.
  db.exec(`CREATE TABLE IF NOT EXISTS activation_outbox(
    order_id TEXT PRIMARY KEY REFERENCES orders(id), retry_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  )`);
  const queued=db.prepare('SELECT * FROM activation_outbox WHERE order_id=?');
  const prior=db.prepare('SELECT * FROM test_activations WHERE order_id=?');
  const lookup = db.prepare('SELECT * FROM test_activations WHERE token_hash=?');
  const eligible = db.prepare("SELECT email FROM orders WHERE id=? AND state='test_ready'");
  function isValid(row) {return row && row.redeemed_at===null && row.expires_at>now() && eligible.get(row.order_id);}
  const inflight=new Map();

  async function send(orderId,previousHash=null) {
    if(inflight.has(orderId)) return inflight.get(orderId);
    const task=Promise.resolve().then(async()=>{
      const order=eligible.get(orderId);
      if(!order) return false;
      const token=randomBytes(32).toString('base64url'), hash=digest(token);
      const time=now();
      db.exec('BEGIN IMMEDIATE');
      try {
        const old=prior.get(orderId), job=queued.get(orderId);
        const replacing=renewable && previousHash && old?.token_hash===previousHash && old.redeemed_at===null && old.expires_at<=time;
        if ((previousHash && !replacing) || (old && !replacing && (!job || old.redeemed_at!==null)) || (job && (job.retry_at>time || (renewable && job.attempts>=5)))) {
          db.exec('COMMIT');
          return false;
        }
        db.prepare(`INSERT INTO activation_outbox VALUES (?,?,1)
          ON CONFLICT(order_id) DO UPDATE SET attempts=attempts+1,retry_at=excluded.retry_at`)
          .run(orderId,time+120000);
        db.prepare(`INSERT INTO test_activations(order_id,token_hash,expires_at) VALUES (?,?,?)
          ON CONFLICT(order_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at`)
          .run(orderId,hash,time+30*60*1000);
        db.exec('COMMIT');
      } catch(error) {
        db.exec('ROLLBACK');
        throw error;
      }
      try {
        await deliver({to:order.email, subject:'Aktivér dit DamperIT-testkøb', link:origin+'/test/aktiver?token='+token});
      } catch(error) {
        db.prepare('DELETE FROM test_activations WHERE order_id=? AND token_hash=? AND redeemed_at IS NULL').run(orderId,hash);
        if (!prior.get(orderId)) {
          const attempts=queued.get(orderId)?.attempts||1;
          const retry=renewable?now()+15000*(2**Math.min(attempts,5)):0;
          db.prepare('UPDATE activation_outbox SET retry_at=? WHERE order_id=?').run(retry,orderId);
          if(renewable && attempts>=5){
            report('mail');
            console.error('Testmail stoppet efter fem forsøg. Tjek SMTP og testordrekøen.');
          }
        }
        throw error;
      }
      db.prepare(`DELETE FROM activation_outbox WHERE order_id=? AND EXISTS
        (SELECT 1 FROM test_activations WHERE order_id=? AND token_hash=?)`).run(orderId,orderId,hash);
      return true;
    });
    inflight.set(orderId,task);
    try {return await task;} finally {inflight.delete(orderId);}
  }

  async function handle(req,res,url,readBody) {
    if(req.method!=='GET' && req.method!=='POST') return respond(res,405,'Denne handling understøttes ikke.');
    let renew=false;
    let token = url.searchParams.get('token') || '';
    if(req.method==='POST') {
      if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) return respond(res,415,'Brug aktiveringsformularen.');
      const bytes=await readBody(req);
      if(!bytes) return respond(res,413,'Formularen er for stor.');
      const params=new URLSearchParams(bytes.toString());
      token=params.get('token') || '';
      renew=params.get('renew')==='yes';
    }
    const hash=valid.test(token) && digest(token);
    const row=hash && lookup.get(hash);
    if(renewable && row && row.redeemed_at===null && row.expires_at<=now() && eligible.get(row.order_id)){
      if(req.method==='GET')return respond(res,200,`<!doctype html><html lang="da"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Udløbet testlink</title><h1>Linket er udløbet</h1><form method="post" action="/test/aktiver"><input type="hidden" name="token" value="${token}"><button name="renew" value="yes">Send nyt link til samme testindbakke</button></form></html>`,true,true);
      if(!renew || !authorize || !await authorize(row.order_id))return respond(res,403,'Kan ikke forny dette link.');
      if(!await send(row.order_id,hash))return respond(res,410,'Linket kan ikke genudstedes.');
      return respond(res,200,'Tjek den oprindelige testindbakke.');
    }
    if(!isValid(row)) return respond(res,410,'Testlinket er ugyldigt, udløbet eller allerede brugt.');
    if(req.method==='GET') return respond(res,200,`<!doctype html><html lang="da"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bekræft testadgang</title><h1>Bekræft testadgang</h1><p>Dette åbner ikke for rigtig kundeadgang.</p><form method="post" action="/test/aktiver"><input type="hidden" name="token" value="${token}"><button type="submit">Bekræft</button></form></html>`,true,true);
    if (authorize && !(await authorize(row.order_id))) return respond(res,403,'Abonnementet giver ikke adgang.');
    // A competing POST or delivery retry can invalidate the token during the Stripe check.
    if(!isValid(lookup.get(hash)))return respond(res,410,'Testlinket er allerede brugt eller udløbet.');
    const links=access?.(row.order_id);
    if(access && !links?.length) return respond(res,503,'Testmiljøet er ikke tilgængeligt.');
    const result=db.prepare(`UPDATE test_activations SET redeemed_at=?
      WHERE token_hash=? AND redeemed_at IS NULL AND expires_at>?
      AND EXISTS(SELECT 1 FROM orders WHERE id=order_id AND state='test_ready')`).run(now(),hash,now());
    if(result.changes!==1) return respond(res,410,'Testlinket er ugyldigt, udløbet eller allerede brugt.');
    db.prepare('DELETE FROM activation_outbox WHERE order_id=?').run(row.order_id);
    if(links) return respond(res,200,`<!doctype html><html lang="da"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Testadgang</title><h1>Opret jeres administrator</h1>${links.map(([name,href,code])=>`<p><a target="_blank" rel="noopener noreferrer" href="${href}">Åbn ${name}</a></p>${name==='APV'&&href.includes('?setup=')?'<p>Engangskoden udfyldes automatisk via knappen ovenfor i 30 minutter. Vend tilbage hertil for at åbne det andet program, hvis du har købt begge.</p>':''}${code?`<p>Kopiér engangskoden til APV. Den gælder i 30 minutter fra oprettelsen.</p><code>${code}</code>`:''}`).join('')}</html>`,true);
    return respond(res,200,'Testadgang bekræftet. Der er ikke udstedt produktionsadgang.');
  }
  return {send,handle};
}
