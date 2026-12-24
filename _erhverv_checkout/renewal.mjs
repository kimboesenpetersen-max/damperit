// The original invoice timestamp survives restarts and payment retries.
export async function renewalGrace(stripe,sub,time){
  if(sub.status!=='past_due'||sub.livemode!==false||sub.pause_collection||
     sub.collection_method!=='charge_automatically')return false;
  if(!stripe.invoices?.list)throw Error('Mangler fakturaadgang');
  const page=await stripe.invoices.list({customer:sub.customer,subscription:sub.id,status:'open',limit:100});
  if(page?.has_more!==false||!Array.isArray(page.data)||!page.data.length)return false;
  return page.data.every(i=>{
    const start=i?.status_transitions?.finalized_at;
    return i?.livemode===false && i.customer===sub.customer &&
      (i.parent?.subscription_details?.subscription??i.subscription)===sub.id &&
      i.collection_method==='charge_automatically' && i.billing_reason==='subscription_cycle' &&
      i.status==='open' && i.attempted===true && i.amount_remaining>0 &&
      Number.isSafeInteger(start) && start>0 && start*1000<=time && time<start*1000+7*86400000;
  });
}
