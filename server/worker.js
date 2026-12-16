// DamperIT – udlevering af escape-spil efter betaling.
// Kører som gratis Cloudflare Worker. Hemmeligheder (sættes i Cloudflare, aldrig i koden):
//   STRIPE_KEY  – begrænset Stripe-nøgle, der kun må LÆSE Checkout Sessions (rk_...)
//   GAME_KEYS   – JSON {"juleland":"<nøgle>",...} til dekryptering af PDF-filerne
// Ikke hemmeligt:
//   PLINKS      – JSON {"plink_...":["juleland","juletog","julegaard"],...}
const ORIGINS = ["https://damperit.dk", "https://www.damperit.dk"];

function cors(req) {
  const o = req.headers.get("Origin");
  return {
    "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0],
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}
const json = (req, body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(req) },
  });

async function stripe(env, path) {
  const r = await fetch("https://api.stripe.com/v1/" + path, {
    headers: { Authorization: "Bearer " + env.STRIPE_KEY },
  });
  if (!r.ok) return null;
  return r.json();
}

// Spil som en betalt session giver adgang til (tom liste = ingen adgang)
function gamesFor(env, s) {
  if (!s || s.status !== "complete" || s.payment_status !== "paid") return [];
  const map = JSON.parse(env.PLINKS || "{}");
  return map[s.payment_link] || [];
}

function withKeys(env, ids) {
  const keys = JSON.parse(env.GAME_KEYS || "{}");
  return [...new Set(ids)].filter((id) => keys[id]).map((id) => ({ id, key: keys[id] }));
}

// Enkel bremse mod gætteri: højst 10 forsøg pr. IP pr. 10 minutter (pr. server-instans)
const tries = new Map();
function tooMany(req) {
  const ip = req.headers.get("CF-Connecting-IP") || "?";
  const now = Date.now();
  const t = (tries.get(ip) || []).filter((x) => now - x < 600000);
  t.push(now);
  tries.set(ip, t);
  return t.length > 10;
}

const norm = (x) => String(x || "").replace(/[^0-9a-z]/gi, "").toLowerCase();

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });

    // 1) Lige efter betaling: /hent?s=cs_live_...
    if (url.pathname === "/hent" && req.method === "GET") {
      const s = url.searchParams.get("s") || "";
      if (!/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(s)) return json(req, { fejl: "ugyldig" }, 400);
      const games = gamesFor(env, await stripe(env, "checkout/sessions/" + s));
      if (!games.length) return json(req, { fejl: "ikke_betalt" }, 402);
      return json(req, { spil: withKeys(env, games) });
    }

    // 2) Mistet linket: POST /find {mail, kode} – kode = kvitteringsnummer eller de sidste 4 cifre på kortet
    if (url.pathname === "/find" && req.method === "POST") {
      if (tooMany(req)) return json(req, { fejl: "for_mange" }, 429);
      let b = {};
      try { b = await req.json(); } catch {}
      const mail = String(b.mail || "").trim().toLowerCase();
      const kode = norm(b.kode);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail) || kode.length < 4) return json(req, { fejl: "ugyldig" }, 400);
      const q = new URLSearchParams({ "customer_details[email]": mail, status: "complete", limit: "50" });
      q.append("expand[]", "data.payment_intent.latest_charge");
      const list = await stripe(env, "checkout/sessions?" + q);
      const found = [];
      for (const s of (list && list.data) || []) {
        const ch = s.payment_intent && s.payment_intent.latest_charge;
        const last4 = ch && ch.payment_method_details && ch.payment_method_details.card && ch.payment_method_details.card.last4;
        const ok = (ch && ch.receipt_number && norm(ch.receipt_number) === kode) || (kode.length === 4 && last4 === kode);
        if (ok) found.push(...gamesFor(env, s));
      }
      if (!found.length) return json(req, { fejl: "ikke_fundet" }, 404);
      return json(req, { spil: withKeys(env, found) });
    }

    return json(req, { fejl: "ukendt" }, 404);
  },
};
