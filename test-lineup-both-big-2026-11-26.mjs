// test-lineup-both-big-2026-11-26.mjs — Momo's decision Thu 26 Nov 2026 09:07 CET
// ("اولا لازم اي تشكيلة تتنشر لازم تفوت المباراة هاذي باينة باش تكون كاينة
// مصداقية، والناس واش ندير بالتشكيلة كي تعود المباراة ماتجوزش، نخليو هاكذا
// الفرق الكبيرة فقط"): any lineup that posts, the match MUST follow — a
// lineup for a match that never gets covered is useless; keep it big-teams-only.
//
// The fix: lineupRun now requires the SAME koGatePass the KO/goal/FT path uses
// (both-big for Argentina/Brazil/Egypt/Saudi/Algeria), instead of the old
// one-sided popular() gate. The Argentina playoff one-big exception (PR #33 +
// #35, koArgPlayoff / isArgPlayoffRound) still applies to lineups too — a
// Clausura playoff tie IS covered on one big team, so its lineup posts.
// Regular-season Argentina stays both-big. The Boca fix (PR #35) is not broken:
// the playoff signal is resolved the same way kickoffTick resolves it.
//
// Every lineupRun case below builds the event THE WAY espnEvents DOES (mocked
// FotMob day bundle + mocked ESPN scoreboard/summary, no stage/isPlayoff on
// the raw event unless the bundle carries a tournamentStage) and proves the
// PATCHED lineupRun path posts or skips. A test that only feeds synthetic
// events to koGatePass is the exact gap that let PR #33's bug ship — the
// lineupRun sections below never do that.
//
// Run: node test-lineup-both-big-2026-11-26.mjs (exit 1 on any FAIL)
// Live values used: ESPN league names "Argentine Liga Profesional de Fútbol" /
// "Brazilian Serie A"; FotMob rounds "Clausura - 8th Finals" (playoff) /
// "Clausura" (regular); the 4 known gated-lineup cases (River–Lanús 22 Nov,
// Bragantino–Vasco 22 Nov, Botafogo–São Paulo 23 Nov, Boca–Rivadavia 26 Nov).
import {
  lineupRun, koGatePass, koArgPlayoff, isArgPlayoffRound, isArgBig, isBraBig,
  popular, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const BOCA = "Boca Juniors", RIV = "Independiente Rivadavia", BEL = "Belgrano";
const RIVER = "River Plate", LANUS = "Lanús";
const BRAG = "Red Bull Bragantino", VASCO = "Vasco da Gama";
const BOTA = "Botafogo", SAO = "São Paulo";
const ARG_LG = "Argentine Liga Profesional de Fútbol";
const BRA_LG = "Brazilian Serie A";
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

// ---------- mocked network: FotMob bundle + FotMob details + ESPN scoreboard/summary ----------
// Scenario state: one match at a time (the lineupRun dry run returns after the
// first posted lineup, and a gated tie continues the scan — a single event per
// scenario keeps the assertion exact).
let scen = null; // { lg: "arg.1"|"bra.1", home, away, fmId, espnId, koMs, stage (bundle tournamentStage or undefined), round (fmDetails matchRound or undefined) }
const fetchUrls = [];
const xi = (prefix) => Array.from({ length: 11 }, (_, i) => ({
  athlete: { displayName: `${prefix} Player ${i + 1}`, position: { abbreviation: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW"][i] } },
  jersey: i + 1, starter: true,
}));
const rostersFor = (home, away) => ({ rosters: [
  { team: { displayName: home }, homeAway: "home", formation: "4-3-3", roster: xi("Home") },
  { team: { displayName: away }, homeAway: "away", formation: "4-4-2", roster: xi("Away") },
] });
globalThis.fetch = async (url) => {
  const u = String(url);
  fetchUrls.push(u);
  if (u.includes("fotmob.com/api/data/matches")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
    const leagueName = scen.lg === "arg.1"
      ? (scen.stage && isArgPlayoffRound(scen.stage) ? `Liga Profesional - Clausura - ${scen.stage.split(" - ")[1] || scen.stage}` : "Liga Profesional - Clausura")
      : "Série A";
    const m = { id: scen.fmId, home: { name: scen.home }, away: { name: scen.away },
      status: { utcTime: new Date(scen.koMs).toISOString(), started: false, ongoing: false, finished: false } };
    if (scen.stage !== undefined) m.tournamentStage = scen.stage;
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: leagueName, ccode: scen.lg === "arg.1" ? "ARG" : "BRA", primaryId: scen.lg === "arg.1" ? 112 : 113, matches: [m] }] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (!scen || String(scen.fmId) !== String(id) || scen.round === undefined) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ general: { matchRound: scen.round, leagueRoundName: scen.round, leagueName: "Liga Profesional" }, header: { teams: [{ name: scen.home, score: 0 }, { name: scen.away, score: 0 }], status: { started: false, finished: false } } }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard")) {
    if (!scen) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    const lg = u.match(/soccer\/([^/]+)\/scoreboard/)?.[1] || "";
    if (lg !== scen.lg) return { ok: true, status: 200, json: async () => ({ events: [] }) };
    return { ok: true, status: 200, json: async () => ({ events: [{ id: scen.espnId, date: new Date(scen.koMs).toISOString(),
      status: { type: { state: "pre", name: "STATUS_SCHEDULED", detail: "" } },
      competitions: [{ competitors: [
        { homeAway: "home", team: { displayName: scen.home } },
        { homeAway: "away", team: { displayName: scen.away } },
      ] }] }] }) };
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary")) {
    if (!scen) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => rostersFor(scen.home, scen.away) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

// ---------- mock env (same shape as test-boca-ko-playoff-signal) ----------
function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const captured = [];
  return {
    captured,
    CARD_TEMPLATE: "legacy", // legacy card path: pure URL building, no render fetch
    STATE: {
      get: async (k, fmt) => {
        if (k === "guard:log") return "[]";
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      putBatched: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
    },
  };
}
const lineupCount = (out) => out.filter((x) => x.kind === "lineup").length;
async function runLineup(s) {
  scen = s;
  const env = fakeEnv();
  const out = await lineupRun(env, true);
  scen = null;
  return out;
}
const mkScen = (o) => ({ fmId: 1000023197, espnId: "401933757", koMs: Date.now() + 30 * 60000, stage: undefined, round: undefined, ...o });

// ---------- (0) the gate itself: koGatePass on the 4 known cases ----------
// River–Lanús 22 Nov was a Clausura Round of 16 PLAYOFF tie (verified via
// Sportradar/Xinhua/besoccer in the root-cause report §4) — so its lineup
// DOES post under the new rule, because the match itself is now covered
// (one-big playoff). Only a REGULAR-season one-big tie stays silent.
ok("gate river-lanus REGULAR would be 'argentina'", koGatePass({ home: RIVER, away: LANUS, lgName: ARG_LG }, ARG_LG) === "argentina");
ok("gate river-lanus PLAYOFF passes (stage 8th Finals)", koGatePass({ home: RIVER, away: LANUS, lgName: ARG_LG, stage: "Clausura - 8th Finals" }, ARG_LG) === "");
ok("gate river-lanus PLAYOFF passes (isPlayoff)", koGatePass({ home: RIVER, away: LANUS, lgName: ARG_LG, isPlayoff: true }, ARG_LG) === "");
ok("gate bragantino-vasco regular is 'brazil'", koGatePass({ home: BRAG, away: VASCO, lgName: BRA_LG }, BRA_LG) === "brazil");
ok("gate botafogo-sao paulo regular passes (both-big post-PR#12)", koGatePass({ home: BOTA, away: SAO, lgName: BRA_LG }, BRA_LG) === "");
ok("gate boca-rivadavia REGULAR would be 'argentina'", koGatePass({ home: BOCA, away: RIV, lgName: ARG_LG }, ARG_LG) === "argentina");
ok("gate boca-rivadavia PLAYOFF passes (stage 8th Finals)", koGatePass({ home: BOCA, away: RIV, lgName: ARG_LG, stage: "Clausura - 8th Finals" }, ARG_LG) === "");
ok("gate boca-belgrano regular stays 'argentina'", koGatePass({ home: BOCA, away: BEL, lgName: ARG_LG }, ARG_LG) === "argentina");
ok("gate river-boca regular passes (both-big)", koGatePass({ home: RIVER, away: BOCA, lgName: ARG_LG }, ARG_LG) === "");
ok("membership: lanus not arg-big, river/boca are", !isArgBig(LANUS) && isArgBig(RIVER) && isArgBig(BOCA));
ok("membership: bragantino not bra-big, vasco/botafogo/sao paulo are", !isBraBig(BRAG) && isBraBig(VASCO) && isBraBig(BOTA) && isBraBig(SAO));
ok("old gate still one-sided: popular(boca) passes alone", popular(BOCA) === true);

// ---------- (a) one-big REGULAR-season tie: NO lineup ----------
{
  const out = await runLineup(mkScen({ lg: "arg.1", home: BOCA, away: BEL, stage: "Clausura", round: "Clausura" }));
  ok("(a) boca-belgrano regular: NO lineup", lineupCount(out) === 0, JSON.stringify(out.map((x) => x.kind)));
}

// ---------- (b) both-big tie: lineup posts ----------
{
  const out = await runLineup(mkScen({ lg: "arg.1", home: RIVER, away: BOCA, stage: "Clausura", round: "Clausura" }));
  ok("(b) river-boca regular: lineup posts", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind)));
  ok("(b) river-boca lineup caption is the official XI", out.some((x) => x.kind === "lineup" && x.message.includes("التشكيلة الرسمية")), (out.find((x) => x.kind === "lineup")?.message || "").slice(0, 120)); // N-P1-8: the gate now pushes a lineup_fm_pass diagnostic entry BEFORE the post, so out[0] is no longer the lineup entry — find it by kind
}

// ---------- (c) one-big PLAYOFF tie, NO stage on the event: lineup posts (koArgPlayoff resolve) ----------
// The PR #35 gap shape, now for lineups: the raw event carries no signal, the
// round comes from FotMob matchDetails via koArgPlayoff — exactly like kickoffTick.
{
  const env = fakeEnv();
  scen = mkScen({ lg: "arg.1", home: BOCA, away: RIV, stage: undefined, round: "Clausura - 8th Finals" });
  const before = fetchUrls.length;
  const out = await lineupRun(env, true);
  scen = null;
  ok("(c) boca-rivadavia playoff (no stage): lineup posts", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind)));
  ok("(c) boca-rivadavia playoff (no stage): a matchDetails lookup ran", fetchUrls.slice(before).some((u) => u.includes("matchDetails")), fetchUrls.slice(before).join(" | ").slice(0, 300));
}

// ---------- (d) one-big PLAYOFF tie, stage on the event: lineup posts (direct signal) ----------
{
  const out = await runLineup(mkScen({ lg: "arg.1", home: BOCA, away: RIV, stage: "Clausura - 8th Finals", round: "Clausura - 8th Finals" }));
  ok("(d) boca-rivadavia playoff (stage on event): lineup posts", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind)));
}

// ---------- (e) one-big REGULAR Brazil tie: NO lineup (Bragantino–Vasco shape) ----------
{
  const out = await runLineup(mkScen({ lg: "bra.1", home: BRAG, away: VASCO, fmId: 1000023200, espnId: "401933760" }));
  ok("(e) bragantino-vasco regular: NO lineup", lineupCount(out) === 0, JSON.stringify(out.map((x) => x.kind)));
}

// ---------- (f) both-big Brazil tie: lineup posts (Botafogo–São Paulo shape) ----------
{
  const out = await runLineup(mkScen({ lg: "bra.1", home: BOTA, away: SAO, fmId: 1000023201, espnId: "401933761" }));
  ok("(f) botafogo-sao paulo regular: lineup posts", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind)));
}

// ---------- (g) known case #1, end to end: River–Lanús playoff posts its lineup ----------
{
  const out = await runLineup(mkScen({ lg: "arg.1", home: RIVER, away: LANUS, fmId: 1000023202, espnId: "401933762", stage: "Clausura - 8th Finals", round: "Clausura - 8th Finals" }));
  ok("(g) river-lanus playoff: lineup posts", lineupCount(out) === 1, JSON.stringify(out.map((x) => x.kind)));
}

// ---------- (h) koArgPlayoff still resolves the playoff signal for lineups (Boca fix intact) ----------
{
  const env = fakeEnv();
  scen = mkScen({ lg: "arg.1", home: BOCA, away: RIV, stage: undefined, round: "Clausura - 8th Finals" });
  ok("(h) koArgPlayoff resolves boca-rivadavia playoff true", (await koArgPlayoff(env, { home: BOCA, away: RIV, lgName: ARG_LG })) === true);
  ok("(h) koArgPlayoff resolves boca-belgrano regular false", (await koArgPlayoff(env, { home: BOCA, away: BEL, lgName: ARG_LG })) === false);
  scen = null;
}

console.log(`\nlineup-both-big: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
