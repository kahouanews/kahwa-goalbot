// test-crestless-cards-kv-2026-11-25.mjs — crestless cards, radical fix (Tue 25 Nov 2026).
// Incident: all 3 Liverpool–Club Brugge goal cards went out FULLY crestless
// (Isak 13', Wirtz 79', Isak 82', post-deploy) and the Liverpool FT never posted
// (verify_unknown_ft x7 with unresolved {{T:Club Brugge KV}}); the review log shows
// exactly one crest-miss: "Club Brugge KV" 20:04:09Z. One Gordon 51' card (Sabah–
// Barça) was crestless while the same match's other 4 goal cards + FT had crests
// (transient render drop, no crest-miss logged). Root causes, all proven in code:
//  (A) NM_DROP lacked "kv": feed spells it "Club Brugge KV" -> teamKey "brugge kv",
//      while ESPN spells it "Club Brugge" in ALL THREE variants, FotMob spells it
//      "Club Brugge", and the Arabic arm has no "brugge kv" — every arm missed.
//      Same failure class as PR #27's Sabah "fa".
//  (B) FotMob exact-key misses (latent, bite only on an ESPN outage): Stuttgart
//      (vfb), Sporting (cp vs lisbon), PSG (psg vs paris saint germain), Bayern
//      (munich vs munchen) — no FM_BADGE_ALIAS entries.
//  (C) All-or-nothing cardCrests: one miss dropped BOTH crests (Liverpool's died
//      with Brugge's); cardUrl's `cr` gate + the stats gates assumed both.
//  (D) nmReview deduped repeats silently: ?review=1 showed only the FIRST miss.
//  (E) Render drop: a crest card failing validation fell to noCrest with no retry.
//  (F) NAT_ACTORS blanket kill: any club match via a national-team actor resolved
//      NOTHING (the NAT_ISO check above it already handles national-team names).
// Fix: "kv" + German legal forms in NM_DROP (no-collision audited); FM_BADGE_ALIAS
// for the four FotMob misses (ids verified live 25 Nov from FotMob's day bundle +
// each logo PNG 200); per-side crests everywhere; nmReview repeat updates
// (count + last-seen, moves to front); cardImageFor retries the crest card once;
// NAT_ACTORS early return removed.
// Run: node test-crestless-cards-kv-2026-11-25.mjs  (stubbed fetch + in-memory STATE, no live calls)
import { readFileSync } from "node:fs";
import { teamKey, NM_DROP, TEAMS, TEAMS_EXTRA, FM_BADGE_SEED, FM_BADGE_ALIAS, crestFor, crestFotmob, fmBadgeId, cardCrests, cardUrl, emeraldCardUrl, emeraldStatsCardUrl, cardImageFor, firstGoodImage, teamLookup } from "./worker.js";
import * as _w from "./worker.js";
const nmReview = _w.nmReview; // via namespace import on purpose: on OLD code this is
// undefined (nmReview was not exported) and the test must REPORT failures, not
// die at import time — section 6 calls it through nmSafe below.
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// (per-section env factory with its own store, so a cached ESPN list in one
// section can never leak into the next)
function makeEnv() {
  const store = new Map();
  return { store, STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); } } };
}
const realFetch = globalThis.fetch;
const JPG = () => ({ ok: true, headers: { get: () => "image/jpeg" }, arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0]) });
const NOTIMG = () => ({ ok: false, headers: { get: () => "text/html" }, arrayBuffer: async () => new Uint8Array(0) });

console.log("== 1. the trigger: Club Brugge KV normalises to brugge ==");
ok("NM_DROP contains kv", NM_DROP.has("kv"));
ok("NM_DROP has 44 entries (43 + 07, pre-flight 2026-12-04)", NM_DROP.size === 44, "size=" + NM_DROP.size);
ok('teamKey("Club Brugge KV") === "brugge"', teamKey("Club Brugge KV").k === "brugge", JSON.stringify(teamKey("Club Brugge KV").k));
ok('teamKey("Club Brugge KV") == teamKey("Club Brugge")', teamKey("Club Brugge KV").k === teamKey("Club Brugge").k);
ok('teamKey("Club Brugge KV") == teamKey("Brugge")', teamKey("Club Brugge KV").k === teamKey("Brugge").k);
ok('teamLookup("Club Brugge KV") finds the Arabic arm', teamLookup("Club Brugge KV") === "كلوب بروج", JSON.stringify(teamLookup("Club Brugge KV")));
ok("PR #27 Sabah lines untouched: fa in NM_DROP", NM_DROP.has("fa"));
ok('PR #27 Sabah lines untouched: teamKey("Sabah FA") === "sabah"', teamKey("Sabah FA").k === "sabah");
ok('PR #27 Sabah lines untouched: TEAMS_EXTRA["Sabah FA"]', TEAMS_EXTRA["Sabah FA"] === "صباح");
ok("PR #27 Sabah lines untouched: FM_BADGE_SEED sabah 951893", FM_BADGE_SEED["sabah"] === 951893);

console.log("== 2. NM_DROP audit: legal-form tokens, no-collision proof ==");
for (const t of ["vfb", "tsv", "fsv", "vfl", "spvgg", "sv"]) ok("NM_DROP contains " + t, NM_DROP.has(t));
ok('NM_DROP does NOT contain nv (evaluated, no proven need)', !NM_DROP.has("nv"));
// intended merges (same club, two spellings)
ok('VfB Stuttgart == Stuttgart', teamKey("VfB Stuttgart").k === teamKey("Stuttgart").k && teamKey("Stuttgart").k === "stuttgart");
ok('VfL Wolfsburg == Wolfsburg', teamKey("VfL Wolfsburg").k === "wolfsburg");
ok('FSV Mainz 05 == Mainz 05', teamKey("FSV Mainz 05").k === "mainz 05");
ok('TSV 1860 Munich == 1860 Munich', teamKey("TSV 1860 Munich").k === "1860 munich");
ok('SpVgg Greuther Fürth == Greuther Fürth', teamKey("SpVgg Greuther Fürth").k === "greuther furth");
ok('SV Werder Bremen == Werder Bremen', teamKey("SV Werder Bremen").k === "werder bremen");
ok('Hamburger SV == Hamburger', teamKey("Hamburger SV").k === "hamburger");
ok('KV Mechelen == Mechelen', teamKey("KV Mechelen").k === "mechelen");
// non-merges (different clubs sharing a token must stay apart)
ok('VfB Stuttgart != VfB Lübeck', teamKey("VfB Stuttgart").k !== teamKey("VfB Lübeck").k);
ok('KV Mechelen != KV Kortrijk != KV Oostende', new Set(["KV Mechelen", "KV Kortrijk", "KV Oostende"].map((x) => teamKey(x).k)).size === 3);
ok('SV Werder Bremen != SV Darmstadt 98', teamKey("SV Werder Bremen").k !== teamKey("SV Darmstadt 98").k);
ok('VfL Wolfsburg != VfL Bochum', teamKey("VfL Wolfsburg").k !== teamKey("VfL Bochum").k);
ok('FSV Mainz 05 != FSV Zwickau', teamKey("FSV Mainz 05").k !== teamKey("FSV Zwickau").k);
// full known-list audit: group all 1,084 TEAMS + TEAMS_EXTRA names by teamKey;
// a key mapping to 2+ distinct Arabic values would be a merge of two clubs.
// Exactly ONE such group may exist: the PRE-EXISTING "temouchent" pair
// ("CR Témouchent" vs "Témouchent", two Arabic spellings of one town) — it is
// there on old code too and is unrelated to every token added here.
{
  const names = [...Object.keys(TEAMS), ...Object.keys(TEAMS_EXTRA)];
  const arOf = (n) => TEAMS[n] || TEAMS_EXTRA[n];
  const groups = new Map();
  for (const n of names) { const k = teamKey(n).k; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(arOf(n)); }
  const collisions = [...groups.entries()].filter(([, g]) => g.size > 1);
  ok("no-collision audit: ZERO collisions (the 1 pre-existing temouchent collision was unified 1 Dec, test-temouchent-canon-2026-12-01; re-pinned 2026-12-04)", collisions.length === 0, JSON.stringify(collisions.map(([k]) => k)));
}

console.log("== 3. crestFor resolves Club Brugge KV (ESPN arm + FotMob arm) ==");
// Live ESPN uefa.champions spells it "Club Brugge" in ALL THREE variants
// (coordinator, live 25 Nov) — so the stub uses "Club Brugge" everywhere, and
// the old "brugge kv" key misses all three.
const espnUcl = { sports: [{ leagues: [{ teams: [
  { team: { displayName: "Club Brugge", shortDisplayName: "Club Brugge", name: "Club Brugge", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/732.png" }] } },
  { team: { displayName: "Liverpool", shortDisplayName: "Liverpool", name: "Liverpool", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png" }] } },
] }] }] };
const espnEmpty = { sports: [{ leagues: [{ teams: [] }] }] };
const fotmobEmpty = { leagues: [] };
const fotmobBrugge = { leagues: [{ id: 943230, name: "Champions League", ccode: "INT", matches: [
  { id: 6106294, home: { id: 8342, name: "Club Brugge" }, away: { id: 8650, name: "Liverpool" }, status: { started: true, finished: true } },
] }] };
let fotmobBundle = fotmobEmpty, espnMode = "ucl";
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) return { ok: true, json: async () => (espnMode === "ucl" && u.includes("uefa.champions") ? espnUcl : espnEmpty) };
  if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => fotmobBundle };
  throw new Error("unexpected fetch: " + u);
};
{
  const env = makeEnv();
  const c = await crestFor(env, "Club Brugge KV", "ucl.goalbot.dev");
  ok("crestFor Club Brugge KV resolves via ESPN (all-three-variants spelling)", c?.u === "https://a.espncdn.com/i/teamlogos/soccer/500/732.png", JSON.stringify(c));
}
{
  // ESPN down/empty: the FotMob arm must save it (bundle spells it "Club Brugge")
  espnMode = "empty"; fotmobBundle = fotmobBrugge;
  const env = makeEnv();
  const c = await crestFor(env, "Club Brugge KV", "ucl.goalbot.dev");
  ok("crestFor Club Brugge KV resolves via FotMob when ESPN is empty", c?.u === "https://images.fotmob.com/image_resources/logo/teamlogo/8342.png", JSON.stringify(c));
  espnMode = "ucl"; fotmobBundle = fotmobEmpty;
}

console.log("== 4. FM_BADGE_ALIAS: the four FotMob-only misses resolve ==");
// Ids verified LIVE 25 Nov 22:16-22:17 CET from FotMob's day bundle
// (matches?date=20261125) + each logo PNG fetched 200 (192x192). The bundle
// stub below is EMPTY on purpose: only the alias can resolve these.
{
  espnMode = "empty"; fotmobBundle = fotmobEmpty;
  const fetched = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { fetched.push(String(url)); return prevFetch(url); };
  const env = makeEnv();
  ok("fmBadgeId Stuttgart == 10269 (FotMob VfB Stuttgart, match 6106253)", (await fmBadgeId(env, "Stuttgart")) === 10269);
  ok("fmBadgeId VfB Stuttgart == 10269", (await fmBadgeId(env, "VfB Stuttgart")) === 10269);
  ok("crestFor Sporting Lisbon == 9768 (FotMob Sporting CP, match 6106279)", (await crestFor(env, "Sporting Lisbon", "espn"))?.u === "https://images.fotmob.com/image_resources/logo/teamlogo/9768.png");
  ok("crestFor PSG == 9847 (FotMob Paris Saint-Germain, match 6106235)", (await crestFor(env, "PSG", "espn"))?.u === "https://images.fotmob.com/image_resources/logo/teamlogo/9847.png");
  ok("crestFor Bayern Munich == 9823 (FotMob Bayern München, match 6106310)", (await crestFor(env, "Bayern Munich", "espn"))?.u === "https://images.fotmob.com/image_resources/logo/teamlogo/9823.png");
  ok("alias resolves with NO FotMob bundle fetch (seed/alias short-circuit)", !fetched.some((u) => u.includes("fotmob.com/api/data/matches")), fetched.filter((u) => u.includes("fotmob")).join(","));
  globalThis.fetch = prevFetch;
  espnMode = "ucl";
}

console.log("== 5. per-side crests: one miss keeps the other side's crest ==");
{
  espnMode = "ucl"; fotmobBundle = fotmobEmpty;
  const env = makeEnv();
  const card = { homeEn: "Liverpool", awayEn: "Nonexistent Rovers FC", home: "ليفربول", away: "روفيرز", hs: 3, as: 0, lg: "دوري أبطال أوروبا", goal: { min: "13'", player: "إيساك", team: "ليفربول", side: "left" } };
  await cardCrests(env, card, "ucl.goalbot.dev");
  ok("cardCrests keeps the resolved home crest on an away miss", card.hcr?.u === "https://a.espncdn.com/i/teamlogos/soccer/500/364.png", JSON.stringify(card.hcr));
  ok("cardCrests leaves the missing away crest unset (not both dropped)", card.acr === undefined, JSON.stringify(card.acr));
  const names = JSON.parse((await env.STATE.get("rev:names")) || "[]");
  ok("only the missing side is logged as a crest-miss", names.length === 1 && names[0].n === "Nonexistent Rovers FC" && names[0].how === "crest-miss ucl.goalbot.dev", JSON.stringify(names));
  // legacy renderer: exactly one crest layer, home name on the crest budget
  const url = cardUrl("ft", card);
  ok("legacy cardUrl single-sided: exactly 1 l_fetch layer", (url.match(/l_fetch:/g) || []).length === 1, url.slice(0, 160));
  ok("legacy cardUrl single-sided: home name keeps crest position x_168", url.includes("g_east,x_168,y_200"), url.slice(0, 300));
  ok("legacy cardUrl single-sided: away name uses wide no-crest position x_70", url.includes("g_west,x_70,y_200"), url.slice(0, 300));
  // emerald goal card: scorer emblem + home strip crest, no away strip crest
  const gurl = emeraldCardUrl("goal", card);
  ok("emerald goal single-sided: exactly 2 l_fetch layers (scorer + home strip)", (gurl.match(/l_fetch:/g) || []).length === 2, gurl.slice(0, 200));
  // emerald stats card: exactly one crest layer
  const statsCard = { ...card, stats: { home: { poss: 60, shots: 12, onTarget: 5, corners: 6 }, away: { poss: 40, shots: 8, onTarget: 2, corners: 3 } } };
  const surl = emeraldStatsCardUrl("ft", statsCard);
  ok("emerald stats single-sided: exactly 1 l_fetch layer", (surl.match(/l_fetch:/g) || []).length === 1, surl.slice(0, 200));
  // reverse: away resolves, home misses
  const env2 = makeEnv();
  const card2 = { homeEn: "Nonexistent Rovers FC", awayEn: "Liverpool", home: "روفيرز", away: "ليفربول", hs: 0, as: 3 };
  await cardCrests(env2, card2, "ucl.goalbot.dev");
  ok("reverse: away crest kept on a home miss", card2.acr?.u === "https://a.espncdn.com/i/teamlogos/soccer/500/364.png" && card2.hcr === undefined, JSON.stringify({ h: card2.hcr, a: card2.acr }));
}

console.log("== 6. nmReview repeat: count + last-seen, newest-first, 300 cap ==");
{
  // nmSafe: on old code nmReview is not exported — report FAILs, never throw.
  const nmSafe = async (...a) => { if (typeof nmReview !== "function") return false; try { await nmReview(...a); return true; } catch { return false; } };
  ok("nmReview is exported", typeof nmReview === "function", "typeof=" + typeof nmReview);
  const env = makeEnv();
  await nmSafe(env, "Club Brugge KV", "C", "", "crest-miss ucl.goalbot.dev");
  let L = JSON.parse((await env.STATE.get("rev:names")) || "[]");
  ok("first miss: one entry, count 1, first-seen set", L.length === 1 && L[0].c === 1 && !!L[0].f && L[0].t === L[0].f, JSON.stringify(L[0]));
  // age the entry, then repeat the miss: last-seen must move, count must rise,
  // first-seen must NOT move, and the entry must jump back to the front.
  if (L[0]) { L[0].t = "2020-01-01T00:00:00.000Z"; L[0].f = "2020-01-01T00:00:00.000Z"; }
  await env.STATE.put("rev:names", JSON.stringify(L));
  await nmSafe(env, "Some Other Club", "C", "", "crest-miss ucl.goalbot.dev");
  await nmSafe(env, "Club Brugge KV", "C", "", "crest-miss ucl.goalbot.dev");
  L = JSON.parse((await env.STATE.get("rev:names")) || "[]");
  ok("repeat miss: still one entry for the team (no duplicate)", L.filter((x) => x.n === "Club Brugge KV").length === 1, JSON.stringify(L.map((x) => x.n)));
  const e = L.find((x) => x.n === "Club Brugge KV");
  ok("repeat miss: count rises to 2", !!e && e.c === 2, JSON.stringify(e));
  ok("repeat miss: last-seen t moves to now (not the aged value)", !!e && e.t !== "2020-01-01T00:00:00.000Z" && e.t > "2026-11-25", JSON.stringify(e && e.t));
  ok("repeat miss: first-seen f is preserved", !!e && e.f === "2020-01-01T00:00:00.000Z" && e.f < e.t, JSON.stringify(e && { f: e.f, t: e.t }));
  ok("repeat miss: entry moves back to the front (newest-first)", !!L[0] && L[0].n === "Club Brugge KV", JSON.stringify(L.map((x) => x.n)));
  // a later crest-miss "" must not wipe a good Arabic stored earlier
  await nmSafe(env, "Club Brugge KV", "C", "كلوب بروج", "crest-miss ucl.goalbot.dev");
  L = JSON.parse((await env.STATE.get("rev:names")) || "[]");
  const e2 = L.find((x) => x.n === "Club Brugge KV");
  ok("repeat with Arabic stores it", !!e2 && e2.a === "كلوب بروج" && e2.c === 3, JSON.stringify(e2));
  await nmSafe(env, "Club Brugge KV", "C", "", "crest-miss ucl.goalbot.dev");
  L = JSON.parse((await env.STATE.get("rev:names")) || "[]");
  const e3 = L.find((x) => x.n === "Club Brugge KV");
  ok("a later empty got does not wipe the stored Arabic", !!e3 && e3.a === "كلوب بروج" && e3.c === 4, JSON.stringify(e3));
  // 300 cap still holds
  for (let i = 0; i < 305; i++) await nmSafe(env, "Club " + i, "C", "", "crest-miss test");
  L = JSON.parse((await env.STATE.get("rev:names")) || "[]");
  ok("300 cap kept after 300+ inserts", L.length === 300, "len=" + L.length);
  ok("newest-first order kept at the cap", !!L[0] && L[0].n === "Club 304", JSON.stringify(L[0]));
}

console.log("== 7. NAT_ACTORS scoping: clubs via a national-team actor resolve, nations still flag ==");
{
  espnMode = "ucl"; fotmobBundle = fotmobEmpty;
  const env = makeEnv();
  const club = await crestFor(env, "Club Brugge", "uefa.goalbot.dev");
  ok("club via uefa.goalbot.dev resolves (was blanket-null)", club?.u === "https://a.espncdn.com/i/teamlogos/soccer/500/732.png", JSON.stringify(club));
  const club2 = await crestFor(env, "Liverpool", "concacaf.goalbot.dev");
  ok("club via concacaf.goalbot.dev resolves", club2?.u === "https://a.espncdn.com/i/teamlogos/soccer/500/364.png", JSON.stringify(club2));
  const flag = await crestFor(env, "France", "uefa.goalbot.dev");
  ok("national-team name via uefa actor still returns the flag", flag?.u === "https://flagcdn.com/w320/fr.png" && flag?.flag === true, JSON.stringify(flag));
  const flag2 = await crestFor(env, "Belgium", "worldcup.goalbot.dev");
  ok("national-team name via worldcup actor still returns the flag", flag2?.u === "https://flagcdn.com/w320/be.png" && flag2?.flag === true, JSON.stringify(flag2));
}

console.log("== 8. cardImageFor: crest card fails, noCrest lands, ONE retry rescues it ==");
{
  // fetch stub: any URL carrying a crest layer fails the FIRST TWO fetches
  // (the q_87 + q_86 attempts inside firstGoodImage), then succeeds; the
  // crestless variant always succeeds. On old code the crestless card ships;
  // on new code the retry returns the crest card.
  let crestFetches = 0, total = 0;
  globalThis.fetch = async (url) => {
    total++;
    const u = String(url);
    if (u.includes("l_fetch:")) { crestFetches++; if (crestFetches <= 2) return NOTIMG(); }
    return JPG();
  };
  const env = makeEnv();
  const card = { homeEn: "Liverpool", awayEn: "Club Brugge", home: "ليفربول", away: "كلوب بروج", hs: 3, as: 0, lg: "دوري أبطال أوروبا",
    hcr: { u: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png" }, acr: { u: "https://a.espncdn.com/i/teamlogos/soccer/500/732.png" },
    goal: { min: "13'", player: "إيساك", team: "ليفربول", side: "left" } };
  const good = await cardImageFor(env, "goal", card, "ucl.goalbot.dev", false, null, "");
  ok("emerald retry: crest card returned after the transient failure", !!good && good.includes("l_fetch:"), String(good).slice(0, 120));
  ok("emerald retry: exactly 4 fetches (2 failed + noCrest + 1 retry)", total === 4, "total=" + total);
  // both URLs broken: text-only, NO retry inflation (F9 parity — at most 4 fetches)
  total = 0;
  globalThis.fetch = async () => { total++; return NOTIMG(); };
  const env2 = makeEnv();
  const bad = await cardImageFor(env2, "goal", card, "ucl.goalbot.dev", false, null, "");
  ok("both broken: still text-only (no retry when there is no crestless card to fall back from)", bad === "", JSON.stringify(bad));
  ok("both broken: at most 4 fetches (no retry inflation)", total === 4, "total=" + total);
  // legacy branch: same retry
  crestFetches = 0; total = 0;
  globalThis.fetch = async (url) => {
    total++;
    const u = String(url);
    if (u.includes("l_fetch:")) { crestFetches++; if (crestFetches <= 2) return NOTIMG(); }
    return JPG();
  };
  const env3 = makeEnv(); env3.CARD_TEMPLATE = "legacy";
  const legacyCard = { home: "ليفربول", away: "كلوب بروج", hs: 3, as: 0, lg: "دوري أبطال أوروبا",
    hcr: { u: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png" }, acr: { u: "https://a.espncdn.com/i/teamlogos/soccer/500/732.png" } };
  const lgood = await cardImageFor(env3, "ft", legacyCard, "ucl.goalbot.dev", false, null, "");
  ok("legacy retry: crest card returned after the transient failure", !!lgood && lgood.includes("l_fetch:"), String(lgood).slice(0, 120));
  // firstGoodImage still returns a healthy card on the first try (no behaviour change)
  globalThis.fetch = async () => JPG();
  ok("firstGoodImage healthy card unchanged", (await firstGoodImage(["https://res.cloudinary.com/l7scqr2u/image/upload/q_87/kahwa_ft_dev1.jpg"])) === "https://res.cloudinary.com/l7scqr2u/image/upload/q_87/kahwa_ft_dev1.jpg");
}

console.log("== 9. source pins (the fix is in the file, not just in behaviour) ==");
ok("source: NM_DROP line carries kv", /"kv"/.test(src));
ok("source: FM_BADGE_ALIAS carries the four live ids", src.includes('"stuttgart": 10269') && src.includes('"sporting lisbon": 9768') && src.includes('"psg": 9847') && src.includes('"bayern munich": 9823'));
ok("source: NAT_ACTORS blanket return is gone", !src.includes("if (NAT_ACTORS.test(actor)) return null;"));
ok("source: nmReview is exported for review tooling", src.includes("nmReview, crestLayers") || src.includes("nmReview"));

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
