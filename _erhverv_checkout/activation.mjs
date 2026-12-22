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

export function createTestActivation({db, origin, deliver, access, now=Date.now}) {
  if(typeof deliver!=='function') throw new TypeError('Test delivery callback required');
  db.exec(`CREATE TABLE IF NOT EXISTS test_activations(
    order_id TEXT PRIMARY KEY NOT NULL REFERENCES orders(id), token_hash TEXT UNIQUE NOT NULL,
    expires_at INTEGER NOT NULL, redeemed_at INTEGER
  );`);
  const prior=db.prepare('SELECT * FROM test_activations WHERE order_id=?');
  const lookup = db.prepare('SELECT * FROM test_activations WHERE token_hash=?');
  const eligible = db.prepare("SELECT email FROM orders WHERE id=? AND state='test_ready'");
  function isValid(row) {return row && row.redeemed_at===null && row.expires_at>now() && eligible.get(row.order_id);}
  const inflight=new Map();

  async function send(orderId) {
    if(inflight.has(orderId)) return inflight.get(orderId);
    const task=Promise.resolve().then(async()=>{
      const order=eligible.get(orderId);
      if(!order) return false;
      const older=prior.get(orderId);
      if(older) return false;
      const token=randomBytes(32).toString('base64url'), hash=digest(token);
      db.prepare(`INSERT INTO test_activations (order_id,token_hash,expires_at) VALUES (?,?,?)
         ON CONFLICT (order_id) DO UPDATE SET token_hash=excluded.token_hash, expires_at=excluded.expires_at
         WHERE redeemed_at IS NULL AND expires_at<=?`).run(orderId,hash,now()+30*60*1000,now());
      if(prior.get(orderId)?.token_hash!==hash) return false;
      try {
        await deliver({to:order.email, subject:'Aktivér dit DamperIT-testkøb', link:origin+'/test/aktiver?token='+token});
      } catch(error) {
        db.prepare('DELETE FROM test_activations WHERE order_id=? AND token_hash=? AND redeemed_at IS NULL').run(orderId,hash);
        throw error;
      }
      return true;
    });
    inflight.set(orderId,task);
    try {return await task;} finally {inflight.delete(orderId);}
  }

  async function handle(req,res,url,readBody) {
    if(req.method!=='GET' && req.method!=='POST') return respond(res,405,'Denne handling understøttes ikke.');
    let token = url.searchParams.get('token') || '';
    if(req.method==='POST') {
      if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) return respond(res,415,'Brug aktiveringsformularen.');
      const bytes=await readBody(req);
      if(!bytes) return respond(res,413,'Formularen er for stor.');
      token=new URLSearchParams(bytes.toString()).get('token') || '';
    }
    const hash=valid.test(token) && digest(token);
    const row=hash && lookup.get(hash);
    if(!isValid(row)) return respond(res,410,'Testlinket er ugyldigt, udløbet eller allerede brugt.');
    if(req.method==='GET') return respond(res,200,`<!doctype html><html lang="da"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bekræft testadgang</title><h1>Bekræft testadgang</h1><p>Dette åbner ikke for rigtig kundeadgang.</p><form method="post" action="/test/aktiver"><input type="hidden" name="token" value="${token}"><button type="submit">Bekræft</button></form></html>`,true,true);
    const links=access?.(row.order_id);
    if(access && !links?.length) return respond(res,503,'Testmiljøet er ikke tilgængeligt.');
    const result=db.prepare(`UPDATE test_activations SET redeemed_at=?
      WHERE token_hash=? AND redeemed_at IS NULL AND expires_at>?
      AND EXISTS(SELECT 1 FROM orders WHERE id=order_id AND state='test_ready')`).run(now(),hash,now());
    if(result.changes!==1) return respond(res,410,'Testlinket er ugyldigt, udløbet eller allerede brugt.');
    if(links) return respond(res,200,`<!doctype html><html lang="da"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Testadgang</title><h1>Opret jeres administrator</h1>${links.map(([name,href,code])=>`<p><a target="_blank" rel="noopener noreferrer" href="${href}">Åbn ${name}</a></p>${code?`<p>Kopiér engangskoden til APV. Den gælder i 30 minutter fra oprettelsen.</p><code>${code}</code>`:''}`).join('')}</html>`,true);
    return respond(res,200,'Testadgang bekræftet. Der er ikke udstedt produktionsadgang.');
  }
  return {send,handle};
}
