import {createRequire} from 'node:module';
import {rm} from 'node:fs/promises';
import nodemailer from 'nodemailer';

export const testAddress=/^[A-Za-z0-9_.+-]+@example\.test$/;
export async function localDelivery({apvPath,timePath,port}) {
  if(!Number.isInteger(port)||port<1||port>65535) throw Error('Angiv lokal SMTP-port');
  const require=createRequire(import.meta.url);
  const a=require(apvPath), t=require(timePath);
  const apv=await a.createTestWorkspace(), time=await t.createTidsRegTestWorkspace();
  const mail=nodemailer.createTransport({host:'127.0.0.1',port,ignoreTLS:true,disableFileAccess:true,disableUrlAccess:true});
  const ready=new Map();
  return {
    async provision(order) {
      if(!testAddress.test(order.email)) throw Error('Kun testmail');
      const links=[];
      if(['apv','both'].includes(order.plan)) links.push(['APV',(await apv.provision(order)).loginUrl]);
      if(['tidsreg','both'].includes(order.plan)) links.push(['TidsReg',(await time.provision({...order,adminName:'Testadministrator',adminEmail:order.email})).invitationUrl]);
      if(!links.length||links.some(([,link])=>!/^http:\/\/127\.0\.0\.1:\d+\/(auth\/login|admin\/\?invitation=[a-zA-Z0-9_-]+)$/.test(link))) throw Error('Ugyldig lokal adgang');
      ready.set(order.orderId,links);
    },
    access(id){return ready.get(id)},
    async deliverTestActivation({to,subject,link}){
      if(!testAddress.test(to)) throw Error('Kun testmail');
      await mail.sendMail({from:'DamperIT <test@example.test>',to,subject,textEncoding:'base64',
        text:'Bekræft dit testkøb inden 30 minutter. Linket kan bruges én gang.\n\n'+link+'\n\nDette er en lokal test.'});
    },
    async stop(){
      mail.close();
      for(const app of [apv,time]){await app.stop();await rm(app.root,{recursive:true,force:true})}
    }
  };
}
