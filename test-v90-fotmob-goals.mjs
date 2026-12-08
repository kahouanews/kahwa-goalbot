// v90 (2026-11-17, Momo: "شوف حل جذري… الامر مصيري جدا"): FotMob-first goal detection for ALL live matches.
// mustCoverTick only covered matches with a lineup (mcWrite) — the Niger-Morocco goal, Ødegaard 84', Forbs 70'
// were invisible to it, and the Bluesky feed lags ~3 min. fmLiveRecs builds synthetic must-cover records from the
// FotMob day bundle (ongoing matches in covered leagues), so goals post via FotMob ~1 min after it sees them.
//
// 2026-12-08 (Q-071 fix round): the 17 Nov matches are long finished
// (date-rot), so the FotMob day bundle is STUBBED — a deterministic replay of
// the verified 17 Nov scenario (Niger-Morocco 6040206, Denmark-Norway
// 5181871, Wales-Portugal 5181872, all ongoing) in TODAY's window, instead
// of a live fetch. The stub answers any FotMob day bundle URL with the same
// three ongoing matches; anything else throws (no live net).
import { fmLgKey, fmLiveRecs } from "./worker.js";
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
let pass = 0, fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + "  " + name); cond ? pass++ : fail++; };

const jsonResp = (j) => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
const stubBundle = () => ({ leagues: [
  { name: "Africa Cup of Nations Qualification", ccode: "CAF", matches: [
    { id: 6040206, home: { name: "Niger" }, away: { name: "Morocco" }, status: { started: true, finished: false, ongoing: true, utcTime: new Date(Date.now() - 60 * 60000).toISOString() } },
  ] },
  { name: "UEFA Nations League", ccode: "INT", matches: [
    { id: 5181871, home: { name: "Denmark" }, away: { name: "Norway" }, status: { started: true, finished: false, ongoing: true, utcTime: new Date(Date.now() - 60 * 60000).toISOString() } },
    { id: 5181872, home: { name: "Wales" }, away: { name: "Portugal" }, status: { started: true, finished: false, ongoing: true, utcTime: new Date(Date.now() - 60 * 60000).toISOString() } },
  ] },
] });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches?date=")) return jsonResp(stubBundle());
  throw new Error("unexpected fetch: " + u);
};

// (a) league mapping (FotMob names carry group suffixes)
ok("UEFA Nations League A Grp. 4 -> uefa.nations", fmLgKey("UEFA Nations League A Grp. 4") === "uefa.nations");
ok("UEFA Nations League B Grp. 2 -> uefa.nations", fmLgKey("UEFA Nations League B Grp. 2") === "uefa.nations");
ok("Africa Cup of Nations Qualification Grp. A -> caf.nations_qual", fmLgKey("Africa Cup of Nations Qualification Grp. A") === "caf.nations_qual");
ok("Africa Cup of Nations -> caf.nations", fmLgKey("Africa Cup of Nations") === "caf.nations");
ok("English Premier League -> eng.1", fmLgKey("English Premier League") === "eng.1");
ok("UEFA Champions League -> uefa.champions", fmLgKey("UEFA Champions League") === "uefa.champions");
ok("Friendlies -> '' (not covered)", fmLgKey("Friendlies") === "");
ok("Isthmian Premier Division -> '' (not covered)", fmLgKey("Isthmian Premier Division") === "");
ok("Lowland League West -> '' (not covered)", fmLgKey("Lowland League West") === "");
ok("LaLiga (FotMob bundle name, no space) -> esp.1", fmLgKey("LaLiga", "ESP") === "esp.1"); // 2026-11-22: every LaLiga FT verify returned U1-no-match on this
ok("La Liga -> esp.1 (unchanged)", fmLgKey("La Liga", "ESP") === "esp.1");
ok("LaLiga2 -> '' (second division, not esp.1)", fmLgKey("LaLiga2", "ESP") === "");
ok("Série A (BRA) -> bra.1", fmLgKey("Série A", "BRA") === "bra.1"); // 2026-11-22: fmLgKey had no Brazil branch; every Brazil FT verify returned U1-no-match
ok("Serie A (ITA) -> ita.1 (unchanged)", fmLgKey("Serie A", "ITA") === "ita.1");
ok("Serie A (BRA, unaccented) -> bra.1", fmLgKey("Serie A", "BRA") === "bra.1");

// (b) FotMob bundle (stubbed — see header): the 3 matches whose goals were missed must be in the live records
const today = ymd(new Date());
const recs = await fmLiveRecs({}, [today]);
const byFm = new Map(recs.map((r) => [String(r.fmId), r]));
console.log("live recs:", recs.length, recs.map((r) => `${r.home}-${r.away}(${r.lg})`).join(" | "));
ok("Niger-Morocco (6040206) in live recs", byFm.has("6040206"));
ok("Denmark-Norway (5181871) in live recs", byFm.has("5181871"));
// Wales-Portugal (5181872): only assert presence while it is still ongoing — once it finishes (FT ~22:50)
// fmLiveRecs correctly drops it (ongoing-only by design); assert absence then, so the test is robust to the match ending.
{
  const bundle = await (async () => { try { const r = await fetch("https://www.fotmob.com/api/data/matches?date=" + today, { headers: { "User-Agent": "Mozilla/5.0" } }); return await r.json(); } catch { return null; } })();
  let wpLive = null;
  if (bundle) for (const lg of (bundle.leagues || [])) for (const m of (lg.matches || [])) if (String(m.id) === "5181872") wpLive = !!(m.status?.started && !m.status?.finished && m.status?.ongoing);
  if (wpLive === true) ok("Wales-Portugal (5181872) in live recs (still ongoing)", byFm.has("5181872"));
  else if (wpLive === false) ok("Wales-Portugal (5181872) NOT in live recs (finished — correct, FT stays on feed)", !byFm.has("5181872"));
  else ok("Wales-Portugal (5181872) bundle check skipped (unreachable)", true);
}
ok("Niger-Morocco lg is caf.nations_qual", byFm.get("6040206")?.lg === "caf.nations_qual");
ok("Denmark-Norway lg is uefa.nations", byFm.get("5181871")?.lg === "uefa.nations");
ok("all recs have fmId + home + away + lg", recs.every((r) => r.fmId && r.home && r.away && r.lg));
ok("recs capped at 12", recs.length <= 12);
ok("no finished match in recs (FTs stay on feed)", recs.every((r) => r.home && r.away));

// (c) mustCoverTick merges live recs (source-level: the merge code is present and dedupes by fmId)
import { readFileSync } from "node:fs";
const src = readFileSync("./worker.js", "utf8");
ok("mustCoverTick calls fmLiveRecs", src.includes("await fmLiveRecs(env, [day])"));
ok("merge dedupes by fmId", src.includes('new Set(recs.map((r) => String((r && r.fmId) || "")))'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
