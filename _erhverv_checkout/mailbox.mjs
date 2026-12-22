import {privateOrigin} from './phone.mjs';
import nodemailer from 'nodemailer';
// Delivery test only. The checkout visitor can never choose the real recipient.
export function createMailbox(env,connect=nodemailer.createTransport){
  const {TEST_SMTP_USER:user,TEST_SMTP_PASSWORD:pass,TEST_SMTP_HOST:host,CHECKOUT_ORIGIN:origin}=env;
  const port=Number(env.TEST_SMTP_PORT||465);
  if(!/^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(user||'') ||
    !pass || !/^[a-zA-Z0-9.-]+$/.test(host||'') || ![465,587].includes(port) ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin||''))throw Error('Kontrollér testmailens indstillinger.');
  const mobile=env.TEST_PHONE_ENABLED==='yes';
  const deliveryOrigin=mobile?privateOrigin(env):origin;
  const transport=connect({host,port,secure:port===465,requireTLS:true,tls:{minVersion:'TLSv1.2',rejectUnauthorized:true},
    auth:{user,pass},disableFileAccess:true,disableUrlAccess:true,logger:false,debug:false});
  return {transport,async send({to,link}){
    const u=new URL(link);
    if(u.origin!==deliveryOrigin || u.pathname!=='/test/aktiver'|| !/^\?token=[a-zA-Z0-9_-]{43}$/.test(u.search) ||
       u.hash||u.username||u.password||!/^[a-zA-Z0-9_.+-]+@example\.test$/.test(to))throw Error('Ugyldig testmail');
    const result=await transport.sendMail({from:user,to:user,subject:'DamperIT · Aktivér dit testkøb',
      text:'Dette er en test uden betaling. Åbn linket på '+(mobile?'testtelefonen med Tailscale':'den pc, hvor testen kører')+'. Linket kan bruges én gang inden for 30 minutter.\n\n'+link+'\n\nDin testbruger er '+to+'.\nBrug kun en opdigtet adgangskode.'});
    if(result.accepted?.length!==1)throw Error('Testmail blev afvist');
  }};
}
