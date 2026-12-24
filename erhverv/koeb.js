'use strict';
// Betalingslinks fra Stripe (filen SALG-LINKS.txt fra installer-salg.cmd).
// Er et link tomt, vises købsknapperne ikke, og siden bruger "Bestil via mail" som hidtil.
const KOEB = {
  apv: '',
  tidsreg: '',
  begge: '',
  portal: '',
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
