// test-preflight-2026-12-06-copa-brasil.mjs — Copa do Brasil coverage (Momo 6 Dec 2026,
// pre-flight §5 item 1): FULL coverage (lineup + KO + goals + FT) for
// Copa do Brasil ties, not feed-only.
//
// Diagnosis (6 Dec pre-flight): fmLgKey returned "" for Copa do Brasil
// and ESPN_LG carried NO cup keys for Brazil, so the automated paths were blind by
// design — only the feed path could carry goals/FT for a tie. The final itself
// (Grêmio–Palmeiras, Sun 6 Dec 2026 20:00 CET, Mané Garrincha) is already lost on
// the automated paths today — this fix covers future Copa do Brasil ties.
// Wiring added here (worker.js), mirroring PR #397 (Coppa Italia, 4 Dec):
//   (1) fmLgKey: "Copa do Brasil" (BRA) -> "bra.copa_do_brazil" (anchored +
//       dash-qualified only; "Copa do Brasil U20" must NOT map).
//   (2) ESPN_LG: { k: "bra.copa_do_brazil", ar: "كأس البرازيل" } (no src, no
//       dom) — kickoffTick (ESPN arm) + lineupRun + mustCoverTick now see it.
//   (3) LG_EN: "bra.copa_do_brazil" -> "Copa do Brasil" (lineup luLg +
//       mustCover lgEn display names; leagueAr then gives "كأس البرازيل").
//   (4) ESPN_FALLBACK_LG: "Copa do Brasil" / "bra.copa_do_brazil" ->
//       "bra.copa_do_brazil" (ESPN corroboration for
//       espnLiveCheck/espnFinalCheck/espnStatsFor); "Supercoppa do Brasil"
//       stays unmapped (fail-closed).
//   (5) COVERED_LG_PROBES + MAPPING_LIVE_KEYWORDS: copa probe/keyword so
//       the mapping-health guard watches the new branch.
//   (6) FM_LG: ["Copa do Brasil", "BRA"] — forward map now agrees.
//   (7) CUPS: { k: "bra.copa_do_brazil", ar: "كأس البرازيل" } — the cx cup
//       jobs (cupDay/cupRun) now iterate it; no logo field, so the card
//       falls back to the generic "cup" logo (no Brazil trophy asset exists).
// Deliberate NON-changes, pinned below: CX_ROUNDS holds only 4 windowed round
// configs and Coppa Italia is not among them — no Brazil entry (inventing a
// window + slug map is out of scope); CX_FINALS is one-match finals OUTSIDE
// ESPN with fixed windows and the Copa final IS on ESPN; BR_PAGES needs a
// verified standing Wikipedia bracket page (season-scoped titles, unverified
// template); fpDaily's explicit list is for leagues NOT in ESPN_LG — the
// ESPN_LG spread already carries the cup (Coppa's explicit entry is vestigial
// duplication); CX_LOGO has no Brazil trophy asset (generic "cup" fallback
// applies); koGatePass needs no edit (both-big passes; a both-small FINAL
// passes via the new-league cup-final always-pass — Brazil IS a new league,
// unlike Italy); standings/scorers skip the cup (no dom).
// Known mirror gap (same shape as the Coppa branch): ESPN_FALLBACK_LG's
// \b guard blocks "Supercopa do Brasil" but NOT a trailing "Copa do Brasil
// U20" — the fallback would still match it; ESPN corroboration then finds
// no U20 fixture on the senior board and fails closed. fmLgKey (anchored +
// youth guard) refuses U20 outright.
// ESPN slug bra.copa_do_brazil is probe-CONFIRMED (6 Dec): scoreboard 200,
// 1 event Grêmio vs Palmeiras 19:00Z STATUS_SCHEDULED, season slug "final".
// FotMob live name UNVERIFIED (FotMob 401/404, 5th day) — the fmLgKey branch
// assumes FotMob names it "Copa do Brasil" (ccode BRA), same as ESPN.
// The kickoffTick section replays the final as live-now (KO 9 min ago, stub
// clock) so the pre->in flip fires in dry mode; the real final is 20:00 CET.
// Run: node test-preflight-2026-12-06-copa-brasil.mjs (exit 1 on any FAIL)
import { readFileSync } from "node:fs";
import { fmLgKey, FM_LG, ESPN_LG, LG_EN, leagueAr, ESPN_FALLBACK_LG, koGatePass, COVERED_LG_PROBES, kickoffTick, koKey, subReset, guardFlush, coldBurstPlan } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "  PASS " : "  FAIL ") + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const checkEq = (name, got, want) => check(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));
const src = readFileSync("./worker.js", "utf8");

// ---------- 1. fmLgKey: the FotMob map (plain name var + ccode, egypt-guard convention) ----------
const copaName = "Copa do Brasil";
checkEq('"Copa do Brasil" + BRA -> bra.copa_do_brazil', fmLgKey(copaName, "BRA"), "bra.copa_do_brazil");
checkEq('"Copa do Brasil" (no ccode, legacy) -> bra.copa_do_brazil', fmLgKey(copaName), "bra.copa_do_brazil");
checkEq('"Copa do Brasil" + ENG -> "" (ccode gate)', fmLgKey(copaName, "ENG"), "");
checkEq('"Copa do Brasil U20" + BRA -> "" (youth guard + anchor)', fmLgKey("Copa do Brasil U20", "BRA"), "");
checkEq('"Copa do Brasil Feminino" + BRA -> "" (women guard)', fmLgKey("Copa do Brasil Feminino", "BRA"), "");
checkEq('"Supercopa do Brasil" + BRA -> "" (super cup is not the Copa)', fmLgKey("Supercopa do Brasil", "BRA"), "");
checkEq('"Copa do Brasil - Round of 16" + BRA -> bra.copa_do_brazil (dash-qualified)', fmLgKey("Copa do Brasil - Round of 16", "BRA"), "bra.copa_do_brazil");
checkEq('"Série A" + BRA -> bra.1 (unchanged)', fmLgKey("Série A", "BRA"), "bra.1");

// ---------- 2. FM_LG reverse map already knew it — forward map now agrees ----------
check('FM_LG["bra.copa_do_brazil"] is ["Copa do Brasil", "BRA"]', JSON.stringify(FM_LG["bra.copa_do_brazil"]) === JSON.stringify(["Copa do Brasil", "BRA"]), JSON.stringify(FM_LG["bra.copa_do_brazil"]));

// ---------- 3. ESPN_LG: the KO/lineup/must-cover reachability switch ----------
{
  const e = ESPN_LG.find((x) => x.k === "bra.copa_do_brazil");
  check('ESPN_LG carries bra.copa_do_brazil (old code: absent — no KO/lineup path could see it)', !!e, JSON.stringify(e));
  checkEq('ESPN_LG copa ar is "كأس البرازيل"', e && e.ar, "كأس البرازيل");
  check('ESPN_LG copa has NO src (ESPN scoreboard arm, not fotmob/tsdb)', !!e && !e.src, JSON.stringify(e));
  check('ESPN_LG copa has NO dom (standings/scorers skip it, same as uefa.*)', !!e && !e.dom, JSON.stringify(e));
}

// ---------- 4. LG_EN + leagueAr: display names on the lineup/must-cover paths ----------
checkEq('LG_EN["bra.copa_do_brazil"] is "Copa do Brasil"', LG_EN["bra.copa_do_brazil"], "Copa do Brasil");
checkEq('leagueAr("Copa do Brasil") is "كأس البرازيل"', leagueAr("Copa do Brasil"), "كأس البرازيل");

// ---------- 5. ESPN_FALLBACK_LG: ESPN corroboration for the must-cover verify legs ----------
checkEq('ESPN_FALLBACK_LG("Copa do Brasil") -> bra.copa_do_brazil', ESPN_FALLBACK_LG("Copa do Brasil"), "bra.copa_do_brazil");
checkEq('ESPN_FALLBACK_LG("bra.copa_do_brazil") -> bra.copa_do_brazil (canonical passthrough)', ESPN_FALLBACK_LG("bra.copa_do_brazil"), "bra.copa_do_brazil");
checkEq('ESPN_FALLBACK_LG("Supercopa do Brasil") -> "" (fail-closed)', ESPN_FALLBACK_LG("Supercopa do Brasil"), "");

// ---------- 6. koGatePass: both-big passes; both-small stays dark except the new-league final ----------
checkEq('koGatePass Grêmio vs Palmeiras ("Copa do Brasil") -> "" (both-big passes)', koGatePass({ home: "Grêmio", away: "Palmeiras", lgName: "Copa do Brasil" }, "Copa do Brasil"), "");
checkEq('koGatePass Remo vs Paysandu ("Copa do Brasil") -> "small" (both-small stays dark)', koGatePass({ home: "Remo", away: "Paysandu", lgName: "Copa do Brasil" }, "Copa do Brasil"), "small");
checkEq('koGatePass Remo vs Paysandu FINAL -> "" (new-league cup-final always-pass; Brazil IS a new league, unlike Italy)', koGatePass({ home: "Remo", away: "Paysandu", lgName: "Copa do Brasil" }, "Copa do Brasil", true), "");

// ---------- 7. Mapping-health guard watches the new branch ----------
{
  const probe = COVERED_LG_PROBES.find((p) => p[0] === "bra.copa_do_brazil");
  check('COVERED_LG_PROBES carries the copa probe', !!probe, JSON.stringify(probe));
  checkEq('mapping-health static layer: fmLgKey("Copa do Brasil", "BRA") === "bra.copa_do_brazil"', probe ? fmLgKey(probe[1], probe[2]) : "", "bra.copa_do_brazil");
  const kwLine = src.slice(src.indexOf("const MAPPING_LIVE_KEYWORDS = [")).split("\n")[0];
  check('MAPPING_LIVE_KEYWORDS carries "Copa do Brasil"', kwLine.includes('"Copa do Brasil"'), kwLine.slice(0, 120));
}

// ---------- 8. kickoffTick (dry): the Grêmio–Palmeiras final fires on new code, nothing on old ----------
// Harness mirrors test-auxerre-ko-order-2026-11-29.mjs §1a: stubbed fetch +
// in-memory STATE, prev state seeded "pre" so one kickoffTick call is the
// firing tick (a first-seen-"in" would hold one tick). The stub replays the
// real final (ESPN id 401913106, scoreboard leagues[0].name "Copa do Brasil")
// as live-now (KO 9 min ago) so the pre->in flip fires; the real final is
// 20:00 CET. The FotMob twin id is a clearly-labelled SYNTHETIC id — the
// real FotMob id is unknown (FotMob 401/404, 5th day).
{
  const FM_ID = 9999991; // SYNTHETIC (see header) — FotMob id unknown while FotMob is 401/404
  const ESPN_ID = "401913106"; // real ESPN id, saved payload espn-bra_copa_do_brazil-20261206.json
  const koMs = Date.now() - 9 * 60000;
  let braSb = 0;
  const espnEv = {
    id: ESPN_ID, date: new Date(koMs).toISOString(),
    status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "9'" }, displayClock: "09:00" },
    competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: "Grêmio" } },
      { homeAway: "away", team: { displayName: "Palmeiras" } },
    ] }],
  };
  const fmBundle = () => ({
    leagues: [{ name: "Copa do Brasil", ccode: "BRA", primaryId: 1,
      matches: [{ id: FM_ID, home: { name: "Grêmio" }, away: { name: "Palmeiras" },
        status: { utcTime: new Date(koMs).toISOString(), started: true, ongoing: true, finished: false } }] }],
  });
  const fmDetails = () => ({
    header: {
      teams: [{ name: "Grêmio", score: 0 }, { name: "Palmeiras", score: 0 }],
      status: { started: true, finished: false, ongoing: true, utcTime: new Date(koMs).toISOString() },
    },
    general: { matchTimeUTCDate: new Date(koMs).toISOString() },
    content: { matchFacts: { events: { events: [] } } },
  });
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
      const m = u.match(/soccer\/([^/]+)\/scoreboard/);
      const lg = m ? m[1] : "";
      if (lg === "bra.copa_do_brazil") { braSb++; return { ok: true, status: 200, json: async () => ({ leagues: [{ name: "Copa do Brasil" }], events: [espnEv] }) }; }
      return { ok: true, status: 200, json: async () => ({ events: [] }) };
    }
    if (u.includes("fotmob.com/api/data/matches")) return { ok: true, json: async () => fmBundle() };
    if (u.includes("fotmob.com/api/data/matchDetails")) {
      const id = Number(u.match(/matchId=(\d+)/)?.[1]);
      if (id !== FM_ID) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => fmDetails() };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
  };
  const fakeEnv = (initial = {}) => {
    const store = new Map(Object.entries(initial));
    return {
      STATE: {
        get: async (k, fmt) => {
          if (k === "guard:log") return "[]";
          if (!store.has(k)) return null;
          const v = store.get(k);
          if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
          return v;
        },
        put: async (k, v) => { store.set(k, String(v)); },
        putBatched: async (k, v) => { store.set(k, String(v)); },
        delete: async (k) => { store.delete(k); },
      },
    };
  };
  const drainGuard = async () => { await guardFlush(fakeEnv()); };
  subReset(0); await drainGuard();
  const env = fakeEnv({ [koKey({ date: new Date(koMs).toISOString(), id: ESPN_ID })]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  check('kickoffTick dry: bra.copa_do_brazil scoreboard fetched both days (old code: 0 — league never iterated)', braSb === 2, "braSb=" + braSb);
  check('kickoffTick dry: Grêmio–Palmeiras final fires (why=flip, dry, message)', !!row && row.why === "flip" && !row.skip && row.dry === true && !!row.message, JSON.stringify(row));
  check('kickoffTick dry: message names غريميو ضد بالميراس in كأس البرازيل', !!row && typeof row.message === "string" && row.message.includes("غريميو") && row.message.includes("بالميراس") && row.message.includes("كأس البرازيل"), row ? String(row.message).slice(0, 200) : "no row");
}

// ---------- 9. lane plan (FIX 1 PR A interaction, post-rebase bar 28/28) ----------
// With the real 17-league ESPN_LG, all cold, prefix 4, the plan includes 15
// leagues (30 boards, projected subN 34, room 11) — and the Copa league is
// included, never truncated: it tiers A here because the §8 bundle carries its
// final with KO today. Negative controls: on pre-PR-A code coldBurstPlan does
// not exist (the import above fails the whole file); on PR-A code without FIX 1
// the Copa league is not in ESPN_LG at all, so the inclusion check fails.
// This is the check the FIX 1 commit's original 36/36/9 pins got wrong: the
// reserve now governs the whole lane-planned burst, not the ESPN loop alone.
{
  const planInput = ESPN_LG.filter((x) => !x.src).map((L, i) => ({ k: L.k, tier: L.k === "bra.copa_do_brazil" ? "A" : "B", cold: 2, idx: i }));
  const plan = coldBurstPlan(planInput, { prefixSubN: 4, ringOffset: 0 });
  check("lane plan: bra.copa_do_brazil (Tier A) included, never deferred; 15 leagues / 30 boards / subN 34 / room 11",
    plan.included.includes("bra.copa_do_brazil") && !plan.deferred.includes("bra.copa_do_brazil") && !plan.tierATruncated && plan.included.length === 15 && plan.boards === 30 && plan.projectedSubN === 34 && plan.room === 11,
    JSON.stringify(plan));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
