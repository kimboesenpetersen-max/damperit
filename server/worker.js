// DamperIT – udlevering af escape-spil efter betaling.
// Kører som gratis Cloudflare Worker. Hemmeligheder (sættes i Cloudflare, aldrig i koden):
//   STRIPE_KEY  – begrænset Stripe-nøgle, der kun må LÆSE Checkout Sessions (rk_...)
//   GAME_KEYS   – JSON {"juleland":"<nøgle>",...} til dekryptering af PDF-filerne
//   GAME_KEYS_2 – samme slags JSON til spil lagt op senere (fx {"julefyr":"<nøgle>"})
//   STRIPE_TEST_KEY – (valgfri) samme slags nøgle fra Stripes testtilstand, kun til afprøvning
// Hvilke spil hvert betalingslink giver (ikke hemmeligt). Nyt link = ny linje her.
const JL = "juleland", JT = "juletog", KM = "kullamannen", JG = "julegaard", AP = "apotek", NB = "nissebageri", JU = "juleur", JF = "julefyr";
const PLINKS = {
  plink_1Un3l8EWtQOgo8RFo0KNbPLN: [JL], plink_1Un3mCEWtQOgo8RFOocwEL30: [JT],
  plink_1Un608EWtQOgo8RF8hl2tFIy: [KM], plink_1Un616EWtQOgo8RFEQevFHLR: [JG],
  plink_1Un71qEWtQOgo8RFHobVXTV2: [AP], plink_1Un72mEWtQOgo8RFZn72yFTv: [NB],
  plink_1Un639EWtQOgo8RFBtLPz7EY: [JL, JT, JG], plink_1Un73oEWtQOgo8RFIWyVMvSP: [JL, JT, AP],
  plink_1Un75fEWtQOgo8RFiUfGG3eC: [JL, JT, NB], plink_1Un76nEWtQOgo8RFKNSluns2: [JL, JG, AP],
  plink_1Un77kEWtQOgo8RFa490uuhx: [JL, JG, NB], plink_1Un78mEWtQOgo8RFnXArKx1Y: [JL, AP, NB],
  plink_1Un79kEWtQOgo8RFpD0CMUuU: [JT, JG, AP], plink_1Un7AiEWtQOgo8RFfAw1uiwO: [JT, JG, NB],
  plink_1Un7BdEWtQOgo8RFxxoSzmtQ: [JT, AP, NB], plink_1Un7CXEWtQOgo8RFl4f8uMI7: [JG, AP, NB],
  // Juleuret står stille (17. dec):
  plink_1UnjaXEWtQOgo8RFMYcddB7i: [JU],
  plink_1UnjbXEWtQOgo8RFAntrNeom: [JL, JT, JU],
  plink_1UnjcNEWtQOgo8RFQ8YN7iN4: [JL, JG, JU],
  plink_1Unjd4EWtQOgo8RFH9Ekx8aF: [JL, AP, JU],
  plink_1UnjdlEWtQOgo8RF3VQag0qr: [JL, NB, JU],
  plink_1UnjeSEWtQOgo8RFh32l3au5: [JT, JG, JU],
  plink_1UnjfCEWtQOgo8RFDLVsEy2k: [JT, AP, JU],
  plink_1UnjftEWtQOgo8RFSCBL3RE0: [JT, NB, JU],
  plink_1UnjgaEWtQOgo8RFNiQbIpEq: [JG, AP, JU],
  plink_1UnjhGEWtQOgo8RFMBxI4fDc: [JG, NB, JU],
  plink_1UnjhuEWtQOgo8RF7ETdMkm7: [AP, NB, JU],
  // Da julefyret gik ud (21. dec):
  plink_1Up4KhEWtQOgo8RF5LuH87Rn: [JF],
  plink_1Up4LfEWtQOgo8RFT2lgpIDy: [JL, JT, JF],
  plink_1Up4MSEWtQOgo8RFIpZmRpBN: [JL, JG, JF],
  plink_1Up4NEEWtQOgo8RFyE2cPLdg: [JL, AP, JF],
  plink_1Up4NzEWtQOgo8RFXoJZ9t73: [JL, NB, JF],
  plink_1Up4OiEWtQOgo8RFdrPPMJbh: [JL, JU, JF],
  plink_1Up4PSEWtQOgo8RFuaMRl9HE: [JT, JG, JF],
  plink_1Up4QCEWtQOgo8RF08OEbZez: [JT, AP, JF],
  plink_1Up4QvEWtQOgo8RFYKbdRx3N: [JT, NB, JF],
  plink_1Up4RfEWtQOgo8RF9naZpwpX: [JT, JU, JF],
  plink_1Up4SREWtQOgo8RF112ez4IQ: [JG, AP, JF],
  plink_1Up4T9EWtQOgo8RF3McwgYzL: [JG, NB, JF],
  plink_1Up4TrEWtQOgo8RFeETOfRPs: [JG, JU, JF],
  plink_1Up4UaEWtQOgo8RFa47H5uru: [AP, NB, JF],
  plink_1Up4VJEWtQOgo8RFXzvk0HDJ: [AP, JU, JF],
  plink_1Up4W0EWtQOgo8RFIhOMFi8X: [NB, JU, JF],
  // testtilstand (Stripe-sandkassen):
  plink_1UnHMIIZozTQMyIpsCsH6fwf: [AP], plink_1UnHN3IZozTQMyIp4ONXFpM9: [JL, JT, JG],
};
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

async function stripe(env, path, test) {
  const key = test ? env.STRIPE_TEST_KEY : env.STRIPE_KEY;
  if (!key) return null;
  const r = await fetch("https://api.stripe.com/v1/" + path, {
    headers: { Authorization: "Bearer " + key },
  });
  if (!r.ok) return null;
  return r.json();
}

// Spil som en betalt session giver adgang til (tom liste = ingen adgang)
function gamesFor(env, s) {
  if (!s || s.status !== "complete" || s.payment_status !== "paid") return [];
  const map = env.PLINKS ? JSON.parse(env.PLINKS) : PLINKS;
  return map[s.payment_link] || [];
}

// Læser en nøgle-hemmelighed uden at gå ned, hvis den er skrevet lidt forkert
// (fx "krøllede" anførselstegn fra Word, eller uden { }). Fejl giver bare ingen nøgler.
function readKeys(raw) {
  if (!raw) return {};
  const fixed = String(raw).trim().replace(/[\u201C\u201D\u201E\u201F\u2033\u00AB\u00BB]/g, '"').replace(/[\u2018\u2019]/g, "'");
  for (const t of [fixed, "{" + fixed + "}"]) {
    try { const o = JSON.parse(t); if (o && typeof o === "object" && !Array.isArray(o)) return o; } catch (e) {}
  }
  const out = {};
  for (const m of fixed.matchAll(/["']?([a-z0-9_-]+)["']?\s*[:=]\s*["']?([A-Za-z0-9_-]{16,})["']?/gi)) out[m[1]] = m[2];
  return out;
}
function allKeys(env) {
  // GAME_KEYS_2 er til nye spil (Cloudflare kan ikke vise en gemt hemmelighed, så den gamle røres ikke)
  return { ...readKeys(env.GAME_KEYS), ...readKeys(env.GAME_KEYS_2) };
}

// Filnavnet (første 12 tegn af sha256 af nøglen) står allerede åbent i repoet, så det er sikkert at vise.
// Bruges til at tjekke, at en nøgle er skrevet helt rigtigt ind.
async function fileIds(keys) {
  const out = {};
  for (const [id, k] of Object.entries(keys)) {
    const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(k)));
    out[id] = [...h].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 12);
  }
  return out;
}

function withKeys(env, ids) {
  const keys = allKeys(env);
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
      const games = gamesFor(env, await stripe(env, "checkout/sessions/" + s, s.startsWith("cs_test_")));
      if (!games.length) return json(req, { fejl: "ikke_betalt" }, 402);
      return json(req, { spil: withKeys(env, games) });
    }

    // 2) Mistet linket: POST /find {mail, kode} – kode = kvitteringsnummeret fra Stripe-kvitteringen (kun i køberens mail)
    if (url.pathname === "/find" && req.method === "POST") {
      if (tooMany(req)) return json(req, { fejl: "for_mange" }, 429);
      let b = {};
      try { b = await req.json(); } catch {}
      const raw = String(b.mail || "").trim();
      const mail = raw.toLowerCase();
      const kode = norm(b.kode);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail) || kode.length < 6) return json(req, { fejl: "ugyldig" }, 400);
      // Stripe skelner mellem store og små bogstaver i mailen, så vi prøver de almindelige stavemåder
      const variants = [...new Set([raw, mail, mail.charAt(0).toUpperCase() + mail.slice(1)])];
      const tests = [false, true].filter((t) => !t || env.STRIPE_TEST_KEY);
      // Søg i rigtige køb og (hvis testnøglen findes) i testkøb fra sandkassen
      const lists = await Promise.all(variants.flatMap((m) => tests.map((t) => {
        const q = new URLSearchParams({ "customer_details[email]": m, status: "complete", limit: "50" });
        q.append("expand[]", "data.payment_intent.latest_charge");
        return stripe(env, "checkout/sessions?" + q, t);
      })));
      const found = [];
      for (const s of lists.flatMap((l) => (l && l.data) || [])) {
        const ch = s.payment_intent && s.payment_intent.latest_charge;
        const ok = ch && ch.receipt_number && norm(ch.receipt_number) === kode;
        if (ok) found.push(...gamesFor(env, s));
      }
      if (!found.length) return json(req, { fejl: "ikke_fundet" }, 404);
      return json(req, { spil: withKeys(env, found) });
    }

    // 3) Sundhedstjek: virker Stripe-nøglen? (svarer kun ja/nej)
    if (url.pathname === "/tjek") {
      const s = url.searchParams.get("s") || "";
      if (/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(s)) {
        const key = s.startsWith("cs_test_") ? env.STRIPE_TEST_KEY : env.STRIPE_KEY;
        const r = await fetch("https://api.stripe.com/v1/checkout/sessions/" + s, { headers: { Authorization: "Bearer " + key } });
        const j = await r.json();
        return json(req, { http: r.status, status: j.status, betalt: j.payment_status, link: j.payment_link, kendt: !!PLINKS[j.payment_link], fejl: j.error && (j.error.code || j.error.type) });
      }
      const r = await stripe(env, "checkout/sessions?limit=1", false);
      const t = env.STRIPE_TEST_KEY ? !!(await stripe(env, "checkout/sessions?limit=1", true)) : null;
      return json(req, { stripe: !!r, test: t, spil: Object.keys(allKeys(env)), nye: Object.keys(readKeys(env.GAME_KEYS_2)), nye_sat: !!env.GAME_KEYS_2, filer: await fileIds(allKeys(env)) });
    }

    return json(req, { fejl: "ukendt" }, 404);
  },
};
