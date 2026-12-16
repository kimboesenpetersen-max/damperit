import w from './worker.js';
const env={STRIPE_KEY:'rk_live_x',STRIPE_TEST_KEY:'rk_test_x',GAME_KEYS:JSON.stringify({juleland:'K1',juletog:'K2',apotek:'K3'}),PLINKS:JSON.stringify({plink_A:['apotek'],plink_B:['juleland','juletog','apotek']})};
const S={cs_test_paid0000000:{status:'complete',payment_status:'paid',payment_link:'plink_B'},cs_test_open0000000:{status:'open',payment_status:'unpaid',payment_link:'plink_B'},cs_test_other000000:{status:'complete',payment_status:'paid',payment_link:'plink_X'}};
let calls=[];
globalThis.fetch=async(u,o)=>{calls.push([u,o.headers.Authorization]);const p=u.replace('https://api.stripe.com/v1/','');
 if(p.startsWith('checkout/sessions/')){const s=S[p.split('/')[2]];return new Response(JSON.stringify(s||{}),{status:s?200:404})}
 if(p.startsWith('checkout/sessions?')){const q=new URLSearchParams(p.split('?')[1]);const m=q.get('customer_details[email]');
  const data=m==='a@b.dk'?[{status:'complete',payment_status:'paid',payment_link:'plink_A',payment_intent:{latest_charge:{receipt_number:'1234-5678',payment_method_details:{card:{last4:'4242'}}}}}]:[];return new Response(JSON.stringify({data}))}
 return new Response('{}',{status:404})};
const H={Origin:'https://damperit.dk','CF-Connecting-IP':'1.1.1.1'};
const get=async u=>{const r=await w.fetch(new Request('https://x'+u,{headers:H}),env);return [r.status,await r.json(),r.headers.get('Access-Control-Allow-Origin')]};
const post=async(b,ip='2.2.2.2')=>{const r=await w.fetch(new Request('https://x/find',{method:'POST',headers:{...H,'CF-Connecting-IP':ip,'Content-Type':'application/json'},body:JSON.stringify(b)}),env);return [r.status,await r.json()]};
const ok=(n,c)=>{console.log((c?'OK  ':'FAIL')+' '+n);if(!c)process.exitCode=1};
let r=await get('/hent?s=cs_test_paid0000000');ok('betalt giver 3 spil',r[0]===200&&r[1].spil.length===3&&r[1].spil[2].key==='K3'&&r[2]==='https://damperit.dk');
r=await get('/hent?s=cs_test_open0000000');ok('ikke betalt afvises',r[0]===402&&!r[1].spil);
r=await get('/hent?s=cs_test_other000000');ok('ukendt link afvises',r[0]===402);
r=await get('/hent?s=cs_test_nope0000000');ok('ukendt session afvises',r[0]===402);
r=await get('/hent?s=../../charges');ok('snyd i id afvises',r[0]===400);
ok('testnøgle bruges til testbetalinger',calls.length>0&&calls.every(c=>c[1]==='Bearer rk_test_x'));calls=[];
r=await post({mail:'A@b.dk ',kode:'#1234-5678'});ok('find med kvitteringsnr',r[0]===200&&r[1].spil[0].id==='apotek');
r=await post({mail:'a@b.dk',kode:'4242'});ok('4 kortcifre virker ikke længere',r[0]===400);ok('find søger i både rigtige og test-køb',calls.some(c=>c[1]==='Bearer rk_live_x')&&calls.some(c=>c[1]==='Bearer rk_test_x'));
r=await post({mail:'a@b.dk',kode:'9999-9999'});ok('forkert kode afvises',r[0]===404);
r=await post({mail:'x@b.dk',kode:'1234-5678'});ok('forkert mail afvises',r[0]===404);
r=await post({mail:'nope',kode:'1234-5678'});ok('ugyldig mail afvises',r[0]===400);
let last;for(let i=0;i<11;i++)last=await post({mail:'a@b.dk',kode:'0000-0000'},'9.9.9.9');ok('gætte-bremse efter 10',last[0]===429);
r=await get('/andet');ok('ukendt sti',r[0]===404);
