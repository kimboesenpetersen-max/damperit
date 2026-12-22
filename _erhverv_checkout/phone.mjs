import {createServer} from 'node:https';
import {isIPv4} from 'node:net';
import {readFileSync} from 'node:fs';
import {X509Certificate} from 'node:crypto';

function tail(ip){
  const [a,b]=String(ip).split('.').map(Number);
  return isIPv4(ip)&&a===100&&b>=64&&b<=127;
}
export function privateOrigin(e){
  const {TEST_TAIL_IP:ip,TEST_PHONE_IP:phone,TEST_TAIL_HOST:host}=e;
  if(!tail(ip)||!tail(phone)||ip===phone||!/^[-a-z0-9]+\.[-a-z0-9]+\.ts\.net$/.test(host||''))throw Error('Ugyldig privat testadresse');
  return 'https://'+host+':13015';
}
export function allowPhone(req,e,port){
  const origin='https://'+e.TEST_TAIL_HOST+':'+port;
  const h=req.headers;
  return req.socket.encrypted===true && req.socket.remoteAddress===e.TEST_PHONE_IP &&
    req.socket.localAddress===e.TEST_TAIL_IP && h.host===origin.slice(8) &&
    !Object.keys(h).some(k=>k==='forwarded'||k.startsWith('x-forwarded-')) &&
    (h.origin===origin||(!h.origin&&['HEAD','GET'].includes(req.method))) &&
    /^\/(?![\/\\])/.test(req.url);
}
export function phoneMode(e){
  if(e.TEST_PHONE_ENABLED!=='yes')return null;
  const origin=privateOrigin(e);
  const cert=readFileSync(e.TEST_TAIL_CERT),key=readFileSync(e.TEST_TAIL_KEY);
  const x=new X509Certificate(cert);
  if(!x.checkHost(e.TEST_TAIL_HOST)||Date.parse(x.validTo)<=Date.now()||Date.parse(x.validFrom)>Date.now())throw Error('Kontrollér testcertifikatet');
  return {ip:e.TEST_TAIL_IP,origin,server(handler){
    const server=createServer({cert,key,minVersion:'TLSv1.2'},(req,res)=>{
      const port=req.socket.localPort;
      if(!allowPhone(req,e,port)){res.writeHead(403);res.end();return}
      // Ports on the same host share browser cookies. Keep test sessions separate.
      const prefix='__Host-sandbox'+port+'_';
      req.headers.cookie=(req.headers.cookie||'').split(';').map(c=>c.trim())
        .filter(c=>c.startsWith(prefix)).map(c=>c.slice(prefix.length)).join('; ');
      const set=res.setHeader.bind(res);
      res.setHeader=(k,v)=>{
        if(k.toLowerCase()==='set-cookie')v=[v].flat().map(c=>c.startsWith(prefix)?c:prefix+c+(/;\s*secure\b/i.test(c)?'':'; Secure'));
        return set(k,v);
      };
      return handler(req,res);
    });
    // Reject other peers before TLS negotiation, including idle connections.
    server.prependListener('connection',socket=>{
      if(socket.remoteAddress!==e.TEST_PHONE_IP || socket.localAddress!==e.TEST_TAIL_IP)socket.destroy();
    });
    return server;
  }};
}
