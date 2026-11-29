// test-crests.mjs — universal crest resolver (2026-11-20, FotMob badges replace TheSportsDB).
// Stubbed fetch (ESPN lists + FotMob day bundle) + in-memory STATE. No live calls.
// Run: node test-crests.mjs
import { crestFor, cardCrests, crestFotmob, fmBadgeId, cxFmCrest, cxCrestPrep, FM_BADGE_SEED } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name, "->", got); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};
const checkUrl = (name, got, wantId) => check(name, got?.u ?? null, `https://images.fotmob.com/image_resources/logo/teamlogo/${wantId}.png`);

// --- Stub env: in-memory STATE ---
const store = new Map();
const env = { STATE: {
  get: async (k) => (store.has(k) ? store.get(k) : null),
  put: async (k, v) => { store.set(k, v); },
} };

// --- Stub fetch: record every URL; ESPN lists (Arsenal only in eng.1, empty elsewhere),
// FotMob day bundle (Al Wehda + Egyptian Al Ahly/Zamalek via a CAF match). TSDB must NEVER be called.
const fetched = [];
const bundle = { leagues: [
  { id: 1000001787, name: "Saudi Pro League", ccode: "KSA", matches: [
    { id: 1, home: { id: 555001, name: "Al Wehda" }, away: { id: 101915, name: "Al-Ettifaq" }, status: { started: true, finished: false } },
  ] },
  { id: 1000000001, name: "CAF Champions League", ccode: "CAF", matches: [
    { id: 2, home: { id: 666001, name: "Al Ahly" }, away: { id: 666002, name: "Zamalek" }, status: { started: true, finished: false } },
  ] },
] };
const espnTeams = (lg) => {
  if (lg === "eng.1") return { sports: [{ leagues: [{ teams: [
    { team: { displayName: "Arsenal", shortDisplayName: "Arsenal", name: "Arsenal", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/359.png" }] } },
  ] }] }] };
  return { sports: [{ leagues: [{ teams: [] }] }] };
};
globalThis.fetch = async (url) => {
  const u = String(url);
  fetched.push(u);
  if (u.includes("thesportsdb.com")) throw new Error("TSDB CALLED — must never happen: " + u);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/teams/);
    return { ok: true, json: async () => espnTeams(m ? m[1] : "") };
  }
  if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => bundle };
  throw new Error("unexpected fetch: " + u);
};

console.log("== crestFor — FotMob seed (no ESPN hit, no TSDB) ==");
checkUrl("al-ahli-saudi", await crestFor(env, "Al Ahli", "espn"), 2530);
checkUrl("al-nassr", await crestFor(env, "Al Nassr FC", "espn"), 101918);
checkUrl("setif", await crestFor(env, "ES Setif", "algeria.goalbot.dev"), 45655);
checkUrl("biskra", await crestFor(env, "US Biskra", "algeria.goalbot.dev"), 316409);
checkUrl("racing", await crestFor(env, "Racing Club", "espn"), 10080);
checkUrl("velez", await crestFor(env, "Vélez Sarsfield", "espn"), 10079);
checkUrl("sao-paulo", await crestFor(env, "São Paulo", "brasil.goalbot.dev"), 10277);
checkUrl("flamengo", await crestFor(env, "Flamengo", "brasil.goalbot.dev"), 9770);
checkUrl("san-lorenzo", await crestFor(env, "San Lorenzo", "espn"), 10083);
checkUrl("river", await crestFor(env, "River Plate", "espn"), 10076);

console.log("== crestFor — aliases (feed name differs from FotMob short name) ==");
checkUrl("atletico-mineiro-alias", await crestFor(env, "Atlético Mineiro", "brasil.goalbot.dev"), 10272);
checkUrl("athletico-pr-alias", await crestFor(env, "Athletico-PR", "brasil.goalbot.dev"), 10273);
checkUrl("estudiantes-lp-alias", await crestFor(env, "Estudiantes de La Plata", "espn"), 10094);
checkUrl("gimnasia-lp-alias", await crestFor(env, "Gimnasia La Plata", "espn"), 10103);
checkUrl("al-qadisiyah-alias", await crestFor(env, "Al Qadisiyah", "espn"), 101919);
checkUrl("platense-alias", await crestFor(env, "Platense", "espn"), 10089);
checkUrl("central-cordoba-alias", await crestFor(env, "Central Córdoba", "espn"), 213596);

console.log("== crestFor — (RC) guard: Rio Cuarto, never La Plata ==");
checkUrl("estudiantes-rc", await crestFor(env, "Estudiantes (RC)", "espn"), 213591);

console.log("== crestFor — ESPN primary preserved ==");
check("arsenal-espn", (await crestFor(env, "Arsenal", "espn"))?.u, "https://a.espncdn.com/i/teamlogos/soccer/500/359.png");

console.log("== crestFor — harvest (not in seed): bundle scan + KV cache ==");
const before = fetched.filter((u) => u.includes("matches?date=")).length;
checkUrl("al-wehda-harvest", await crestFor(env, "Al Wehda", "espn"), 555001);
check("fmid-kv-written", store.get("fmid:al wehda"), "555001");
checkUrl("al-wehda-cached", await crestFor(env, "Al Wehda", "espn"), 555001);
const after = fetched.filter((u) => u.includes("matches?date=")).length;
check("harvest-bundle-fetches", after - before, 1); // first call scans once (today), second call uses KV
checkUrl("al-ahly-egypt-harvest", await crestFor(env, "Al Ahly", "espn"), 666001);
checkUrl("zamalek-harvest", await crestFor(env, "Zamalek", "espn"), 666002);

console.log("== crestFor — unknown team ==");
check("unknown-null", await crestFor(env, "Nonexistent FC XYZ", "espn"), null);

console.log("== cardCrests — both resolve / per-side on one miss (2026-11-25 crestless-cards fix: the old all-or-nothing rule dropped BOTH crests on one miss — Liverpool's crest died with Club Brugge's; now each side is kept independently) ==");
const card1 = { homeEn: "Al Ahli", awayEn: "Al Nassr FC" };
await cardCrests(env, card1, "espn");
checkUrl("card-both-hcr", card1.hcr, 2530);
checkUrl("card-both-acr", card1.acr, 101918);
const card2 = { homeEn: "Al Ahli", awayEn: "Nonexistent FC XYZ" };
await cardCrests(env, card2, "espn");
checkUrl("card-one-miss-hcr", card2.hcr, 2530);
check("card-one-miss-acr", card2.acr, undefined);
check("crest-miss-logged", JSON.parse(store.get("rev:names") || "[]").some((x) => x.n === "Nonexistent FC XYZ" && x.how === "crest-miss espn"), true);

console.log("== cxFmCrest — FotMob, new cache key (old crest:w never written) ==");
check("cx-setif", await cxFmCrest(env, "ES Setif"), "https://images.fotmob.com/image_resources/logo/teamlogo/45655.png");
check("cx-cache-key-w2", [...store.keys()].some((k) => k.startsWith("crest:w2")), true);
check("cx-old-key-never-written", [...store.keys()].some((k) => k.startsWith("crest:w") && !k.startsWith("crest:w2")), false);

console.log("== cxCrestPrep — FotMob URL stored, no TSDB upload ==");
const prepBefore = fetched.length;
await cxCrestPrep(env, [{ id: "999", en: "Al Ahli", logo: "" }], 3);
check("cxprep-stored", store.get("crest:999"), "https://images.fotmob.com/image_resources/logo/teamlogo/2530.png");
check("cxprep-no-new-fetch", fetched.length - prepBefore, 0); // seed hit: no fetch at all

console.log("== seed sanity ==");
check("seed-size", Object.keys(FM_BADGE_SEED).length, 90); // 85 + 4 CAF clubs (2026-11-28, cards radical fix #1: Wiliete, Maghreb Fès, RS Berkane, Colombe) + 1 Deportivo A Coruña 9783 (2026-11-29 pre-flight MEDIUM-2)
check("no-tsdb-fetch", fetched.some((u) => u.includes("thesportsdb")), false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
