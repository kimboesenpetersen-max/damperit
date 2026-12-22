import test from 'node:test';
import assert from 'node:assert/strict';
import pc from './tjek-pc.cjs';
test('Tjek viser kun lokal status og ingen adresser eller private data',async()=>{
  const key='private.ts.net:10000';
  const config={AllowFunnel:{[key]:true},Web:{[key]:{Handlers:{'/':{Proxy:'http://127.0.0.1:3100'}}}}};
  assert.equal(pc.funnelStatus(config,10000,3100),'konfigureret');
  assert.equal(pc.funnelStatus(config,10000,3001),'anden eller ukendt destination');
  assert.equal(pc.funnelStatus(null,443,8080),'ukendt');
  const output=await pc.check(async(url,opts)=>{
    assert.match(url,/^http:\/\/127\.0\.0\.1:/);
    assert.equal(opts.redirect,'error');
    return Response.json({ok:true,tilstand:'sky',adresse:'private',token:'private'});
  },config);
  assert.match(output,/8080: sky/);
  assert.doesNotMatch(output,/private/);
  assert.match(await pc.check(async()=>{throw Error('private')},null),/8080: ukendt/);
});
