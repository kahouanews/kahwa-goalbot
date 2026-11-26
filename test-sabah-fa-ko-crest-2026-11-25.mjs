// test-sabah-fa-ko-crest-2026-11-25.mjs — duplicate Sabah–Barcelona KO + crestless cards (Tue 25 Nov 2026).
// Incident: the goalbot posted the SAME UCL kickoff twice (18:47 CET original
// 122114387409518080, 18:52 CET duplicate 122114388195518080, deleted on Momo's
// order) AND all three Sabah–Barcelona cards (KO, GOAL, HT) carried NO crests —
// not even Barcelona's, which resolves fine.
// Root cause (ONE spelling split, two symptoms): the Bluesky actor spells the
// club "Sabah FA", ESPN/FotMob spell it "Sabah FK". "fa" was NOT in NM_DROP,
// so teamKey("Sabah FA") = "sabah fa" while teamKey("Sabah FK") = "sabah":
//  (a) the shared KO key split (ko:shared:20261125:barcelona:sabah fa vs
//      ...:sabah) and the ESPN detector re-posted 5 min after the feed;
//  (b) the crest lookup missed (no seed entry, no Azerbaijan ESPN league, and
//      the FotMob day-bundle scan compares teamKeys, so "sabah fa" never
//      matched FotMob's "Sabah FK"), and cardCrests drops BOTH crests when
//      either misses — hence crestless cards for both teams.
// Fix (this PR): "fa" in NM_DROP + "Sabah FA" in TEAMS_EXTRA + "sabah":
// 951893 in FM_BADGE_SEED (FotMob id verified live: matchDetails 6106421,
// badge …/teamlogo/951893.png downloaded 200 + read visually) + a canonical
// FotMob-id KO key (koFmKey) claimed by BOTH KO paths alongside the pair
// key + the detector also claims the ev: caption key (the feed already did).
// Run: node test-sabah-fa-ko-crest-2026-11-25.mjs
import { readFileSync } from "node:fs";
import { teamKey, koSharedKey, koFmKey, evKey, sha16, parseScore, koCaption, feedLeagueKey, fmFindMatch, fmBadgeId, crestFotmob, crestFor, cardCrests, teamLookup, TEAMS, TEAMS_EXTRA, NM_DROP, FM_BADGE_SEED, FM_BADGE_ALIAS } from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + "  " + name); cond ? pass++ : fail++; };
const DAY = "20261125", DAY_DASH = "2026-11-25";

console.log("== 1. the incident, reproduced on the old code (these FAIL before the fix) ==");
// (a) the normaliser: every Sabah spelling collapses to one key
ok("teamKey Sabah FA == Sabah FK", teamKey("Sabah FA").k === teamKey("Sabah FK").k);
ok("teamKey Sabah FA == Sabah", teamKey("Sabah FA").k === "sabah");
ok("teamKey Sabah FC == Sabah", teamKey("Sabah FC").k === "sabah");
ok("NM_DROP contains fa", NM_DROP.has("fa"));
ok("TEAMS_EXTRA has Sabah FA -> صباح", TEAMS_EXTRA["Sabah FA"] === "صباح");
ok("teamLookup Sabah FA == صباح", teamLookup("Sabah FA") === "صباح");
// (b) the shared key: feed spelling vs ESPN spelling coincide
ok("shared key feed==detector",
  koSharedKey("Sabah FA", "Barcelona", DAY) === koSharedKey("Sabah FK", "Barcelona", DAY));
ok("shared key is ko:shared:20261125:barcelona:sabah",
  koSharedKey("Sabah FA", "Barcelona", DAY) === "ko:shared:20261125:barcelona:sabah");
// (c) end-to-end on the real inputs: the actor's score line vs the ESPN event
const sc = parseScore("⚽ KICKOFF — Sabah FA 0–0 Barcelona. UEFA Champions League");
ok("parseScore home is Sabah FA", sc && sc.home === "Sabah FA");
ok("real-input shared keys coincide",
  sc && koSharedKey(sc.home, sc.away, DAY) === koSharedKey("Sabah FK", "Barcelona", DAY));

console.log("== 2. canonical FotMob-id KO key (spelling-proof by construction) ==");
ok("koFmKey shape", koFmKey(DAY, 6106421) === "ko:shared:20261125:fm6106421");
// Stubbed FotMob day bundle: UCL is bare "Champions League" (as live), Sabah FK vs Barcelona = 6106421.
const store = new Map();
const env = { STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); } } };
const bundle = { leagues: [
  { id: 1000000001, name: "Champions League", ccode: "INT", matches: [
    { id: 6106421, home: { id: 951893, name: "Sabah FK" }, away: { id: 8634, name: "Barcelona" }, status: { started: true, finished: false } },
  ] },
] };
const espnTeams = (lg) => {
  if (lg === "uefa.champions") return { sports: [{ leagues: [{ teams: [
    { team: { displayName: "Barcelona", shortDisplayName: "Barcelona", name: "Barcelona", logos: [{ href: "https://a.espncdn.com/i/teamlogos/soccer/500/83.png" }] } },
  ] }] }] };
  return { sports: [{ leagues: [{ teams: [] }] }] };
};
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/teams/);
    return { ok: true, json: async () => espnTeams(m ? m[1] : "") };
  }
  if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, json: async () => bundle };
  throw new Error("unexpected fetch: " + u);
};
ok("feedLeagueKey UCL is empty (team-only lookup, as for HT)", feedLeagueKey("UEFA Champions League", "ucl.goalbot.dev") === "");
// NOTE: fmFindMatch resolves on the OLD code too (prefix fallback) — the
// assertion here is the design property (both spellings -> the SAME id), not
// the old-code reproducer; the reproducers are the teamKey/shared-key cases above.
ok("fmFindMatch feed spelling Sabah FA -> 6106421",
  (await fmFindMatch(env, { home: "Sabah FA", away: "Barcelona" }, "")) === 6106421);
ok("fmFindMatch detector spelling Sabah FK -> 6106421",
  (await fmFindMatch(env, { home: "Sabah FK", away: "Barcelona" }, "")) === 6106421);
ok("fm KO keys coincide across paths",
  koFmKey(DAY, await fmFindMatch(env, { home: "Sabah FA", away: "Barcelona" }, "")) ===
  koFmKey(DAY, await fmFindMatch(env, { home: "Sabah FK", away: "Barcelona" }, "")));

console.log("== 3. the ev: caption key also coincides across paths (detector now claims it) ==");
const feedFirst = "🔔 انطلاق المباراة: صباح ضد برشلونة";
const detFirst = koCaption({ home: "Sabah FK", away: "Barcelona" }, "دوري أبطال أوروبا").split("\n")[0];
ok("detector first line == feed first line", detFirst === feedFirst);
ok("evKey ko is ko|2026-11-25|برشلونة|صباح (both paths)",
  evKey("ko", feedFirst, DAY_DASH) === "ko|2026-11-25|برشلونة|صباح" &&
  evKey("ko", detFirst, DAY_DASH) === "ko|2026-11-25|برشلونة|صباح");
ok("ev: keys coincide", "ev:" + (await sha16(evKey("ko", feedFirst, DAY_DASH))) === "ev:" + (await sha16(evKey("ko", detFirst, DAY_DASH))));

console.log("== 4. crests: Sabah resolves, both crests land on the card ==");
ok("FM_BADGE_SEED sabah == 951893", FM_BADGE_SEED["sabah"] === 951893);
ok("fmBadgeId Sabah FA -> 951893", (await fmBadgeId(env, "Sabah FA")) === 951893);
ok("fmBadgeId Sabah FK -> 951893", (await fmBadgeId(env, "Sabah FK")) === 951893);
ok("crestFotmob Sabah FA is the FotMob badge",
  (await crestFotmob(env, "Sabah FA"))?.u === "https://images.fotmob.com/image_resources/logo/teamlogo/951893.png");
ok("crestFor Barcelona is ESPN 83.png",
  (await crestFor(env, "Barcelona", "espn"))?.u === "https://a.espncdn.com/i/teamlogos/soccer/500/83.png");
const card = { homeEn: "Sabah FA", awayEn: "Barcelona" };
await cardCrests(env, card, "ucl.goalbot.dev");
ok("cardCrests sets the Sabah crest (FotMob 951893)", card.hcr?.u === "https://images.fotmob.com/image_resources/logo/teamlogo/951893.png");
ok("cardCrests sets the Barcelona crest (ESPN 83.png)", card.acr?.u === "https://a.espncdn.com/i/teamlogos/soccer/500/83.png");
// The CR Belouizdad–CS Constantine cards were never broken (both crests
// present live): the seed entries they rely on are unchanged.
ok("seed belouizdad still 101633", FM_BADGE_SEED["belouizdad"] === 101633);
ok("seed cs constantine still 277392", FM_BADGE_SEED["cs constantine"] === 277392);

console.log("== 5. the normaliser must not merge DIFFERENT clubs (why there is no generic suffix rule) ==");
// A generic "drop any trailing all-caps token" rule was prototyped and REJECTED:
// it merges Paris FC (باريس إف سي) with Paris SG (باريس سان جيرمان) — two
// different Ligue 1 clubs — and would risk returning the wrong crest. Only
// the explicit "fa" entry ships; the spelling-proof identity is the fm id.
ok("Paris SG != Paris FC (no generic rule)", teamKey("Paris SG").k !== teamKey("Paris FC").k);
ok("Paris SG stays paris sg", teamKey("Paris SG").k === "paris sg");
ok("Manchester United != Manchester City", teamKey("Manchester United").k !== teamKey("Manchester City").k);
ok("Al Ain keeps ain (not an acronym)", teamKey("Al Ain").k === "al ain");
ok("USA alone stays usa", teamKey("USA").k === "usa");

console.log("== 6. table-wide sweep: no NEW teamKey collision from this change ==");
// Group every table spelling by its teamKey; the ONLY group with two distinct
// Arabic values must be the pre-existing Témouchent one ("cr" was already in
// NM_DROP, so it collides on old code too — verified by the sweep prototype).
const byKey = {};
for (const [n, ar] of Object.entries({ ...TEAMS, ...TEAMS_EXTRA })) {
  const k = teamKey(n).k;
  (byKey[k] = byKey[k] || []).push([n, ar]);
}
const collisions = [];
for (const [k, list] of Object.entries(byKey)) {
  if (new Set(list.map((x) => x[1])).size > 1) collisions.push([k, list]);
}
ok("exactly one name-table collision (pre-existing temouchent)", collisions.length === 1 && collisions[0][0] === "temouchent");
if (collisions.length !== 1) console.log("  collisions:", JSON.stringify(collisions));
const bySeed = {};
for (const [n, id] of Object.entries({ ...FM_BADGE_SEED, ...FM_BADGE_ALIAS })) {
  const k = teamKey(n).k;
  (bySeed[k] = bySeed[k] || []).push([n, id]);
}
const seedCollisions = Object.entries(bySeed).filter(([, list]) => new Set(list.map((x) => x[1])).size > 1);
ok("no seed/alias id collision", seedCollisions.length === 0);
if (seedCollisions.length) console.log("  seed collisions:", JSON.stringify(seedCollisions));

console.log("== 7. source invariants: both KO paths claim the same keys, and release them ==");
// Feed (run__0): pair key first, fm key second, retained for release.
ok("feed claims koFmKey with koMid", src.includes("koFmKey(ymd(new Date(p.indexedAt)), koMid)"));
ok("feed releases the fm key on failure", (src.match(/if \(skFmK\) await unclaim\(env, skFmK\);/g) || []).length === 5);
// 2026-11-26 (KO status gate): the feed KO no longer calls fmFindMatch directly —
// verifyFeedKo resolves the id via fmFindMatch one level down (same args, same
// league filter), and the KO hook consumes a verify slot like FT/HT. Assert the new
// shape: the hook calls verifyFeedKo, and verifyFeedKo + verifyFeedFt are the two
// callers of fmFindMatch(env, sc, wantKey).
ok("feed KO goes through verifyFeedKo", src.includes("await verifyFeedKo(env, sc0, actor)"));
ok("verifyFeedKo resolves the FotMob id via fmFindMatch", (src.match(/const mid = await fmFindMatch\(env, sc, wantKey\);/g) || []).length === 2);
// Detector (kickoffTick): ev: first, pair key, fm key, then ko:fire.
ok("detector claims the ev: KO key", src.includes('evKey("ko", ar)'));
ok("detector claims koFmKey with detFm", src.includes("koFmKey(ymd(new Date(e.date)), detFm)"));
ok("detector resolves detFm via fmFindMatch", src.includes('detFm = await fmFindMatch(env, { home: e.home, away: e.away }, "")'));
ok("koFmKey exported", src.includes("koFmKey, koPublish"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
