'use strict';
const byId=id=>document.getElementById(id);
byId('apv-demo').addEventListener('submit',e=>{e.preventDefault();const fields=new FormData(e.currentTarget);byId('apv-result').textContent='Fjern kablet i gangen. Ansvarlig: '+fields.get('person')+'. Frist: '+fields.get('frist')+'.';});
let clockedIn=false;
byId('stamp').addEventListener('click',()=>{clockedIn=!clockedIn;byId('stamp').textContent=clockedIn?'Stempl ud':'Stempl ind';byId('time-result').textContent=clockedIn?'Maja stemplede ind kl. 08.00.':'Maja stemplede ud kl. 12.00. I alt 4 timer.';});
const checkout=byId('checkout');
const endpoint=checkout.dataset.checkoutEndpoint;
if(endpoint){const url=new URL(endpoint,location.href);if(url.protocol==='https:' || (url.origin===location.origin && location.hostname==='localhost')){checkout.action=url.href;byId('buyer').disabled=false;byId('buyer').hidden=false;checkout.querySelector('button').disabled=false;byId('checkout-status').hidden=true;}}
checkout.addEventListener('submit',e=>{if(checkout.querySelector('button').disabled)e.preventDefault();});
checkout.addEventListener('change',()=>{byId('price').textContent=checkout.querySelector('input:checked').dataset.price+' kr. pr. måned';});