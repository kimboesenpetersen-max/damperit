export function checkoutForm(prices,external=false){
  const options=[['apv','APV',200],['tidsreg','TidsReg',200],['both','APV + TidsReg',300]]
    .filter(([id])=>prices[id]).map(([id,name,price])=>`<label class="plan"><input type="radio" name="plan" value="${id}" required> ${name} <b>${price} kr./md.</b></label>`).join('');
  return `<!doctype html><html lang="da"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Testkøb | DamperIT</title>
<style>*{box-sizing:border-box}body{background:#15202e;color:#eff8ff;font:16px/1.5 system-ui;margin:5vh auto;padding:0 12px;max-width:560px}form{background:#22344b;padding:clamp(14px,4vw,28px);border-radius:16px}h1{font-size:1.55rem}label{display:block;margin:12px 0}.plan,label>input:not([type=radio]),button{border:1px solid #496780;border-radius:10px;padding:12px;width:100%;font:inherit}.plan{cursor:pointer}.plan:has(:checked){border-color:#24d9ed;background:#16334b}b,strong{color:#24d9ed}b{display:inline-block}button{background:#24d9ed;font-weight:bold;cursor:pointer}input{accent-color:#24d9ed}</style>
<form method="post" action="/checkout"><strong>DamperIT · Kun test</strong><h1>Vælg abonnement</h1>${options}
<label>Firmanavn<input name="company" required minlength="2" maxlength="80" placeholder="Testfirma"></label>
<label>Mail til aktivering<input type="email" name="email" required maxlength="100" placeholder="test@example.test" pattern="[A-Za-z0-9_.+\\-]+@example\\.test"></label>
<p>Brug kun opdigtede oplysninger og en adresse på @example.test. ${external?'Aktiveringslinket sendes kun til den faste testindbakke. Følg vejledningen i mailen.':'Aktiveringslinket går til den lokale testindbakke.'} Der trækkes ingen penge.</p>
<button>Fortsæt til Stripe-test →</button></form></html>`;
}
