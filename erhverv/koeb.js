'use strict';
// Betalingslinks fra Stripe (filen SALG-LINKS.txt fra installer-salg.cmd).
// Er et link tomt, vises købsknapperne ikke, og siden bruger "Bestil via mail" som hidtil.
const KOEB = {
  apv: 'https://buy.stripe.com/7sYfZh5GKgeW9gt9ETaAw0K',
  tidsreg: 'https://buy.stripe.com/eVq00jedg0fYboB18naAw0L',
  begge: 'https://buy.stripe.com/8x2aEX0mq6Em78lcR5aAw0M',
  portal: 'https://billing.stripe.com/p/login/7sYcN51qubYGfER4kzaAw00',
};
(() => {
  // Kun rigtige links: et testlink kan aldrig komme på hjemmesiden ved en fejl
  const ok = (u, vaert) => u.startsWith(`https://${vaert}/`) && !u.includes('test_');
  if (['apv', 'tidsreg', 'begge'].every((p) => ok(KOEB[p], 'buy.stripe.com'))) {
    document.querySelectorAll('a[data-koeb]').forEach((a) => { a.href = KOEB[a.dataset.koeb]; });
    document.querySelectorAll('[data-koeb-vis]').forEach((e) => { e.hidden = false; });
    document.querySelectorAll('[data-koeb-skjul]').forEach((e) => { e.hidden = true; });
  }
  if (ok(KOEB.portal, 'billing.stripe.com')) {
    document.querySelectorAll('a[data-portal]').forEach((a) => { a.href = KOEB.portal; a.hidden = false; });
  }
})();
