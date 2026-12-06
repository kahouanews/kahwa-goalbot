// test-boca-ko-playoff-signal-2026-11-26.mjs — owner order 2026-11-26 01:07 CET (Momo:
// "لم يتم نشر بطاقة بداية المباراة … أصلح الامر جذريا" + "ماشي نتا اللي تنشرها
// لازم كلشي اوتوماتيكي"): the Boca Juniors vs Independiente Rivadavia kickoff
// card never posted because PR #33 wired the playoff bypass into koGatePass
// but NEVER into kickoffTick — koFetchDay builds the ESPN event with only
// {id, date, st, home, away, lgName} (no stage, no isPlayoff), so the gate
// returned "argentina" (2x ko_skip 01:07:35/01:08:35 CET). Fix: kickoffTick
// attaches ev.isPlayoff before the gate (same FotMob matchDetails round lookup
// mustCoverTick already does at L5178), lineupKoWatch stops being blind to
// playoff ties, and a PLAYOFF tie gets a 90-min rescue window so a deploy
// landing after the 30-min MAX_AGE still recovers the KO by itself.
//
// THE PR #33 TEST GAP, CLOSED HERE: PR #33's test only ever called koGatePass
// with SYNTHETIC events that already carried stage/isPlayoff. Every case below
// builds the event THE WAY koFetchDay DOES (mocked ESPN scoreboard, no stage /
// no isPlayoff on the raw event) and proves the PATCHED kickoffTick path passes.
// A test that only feeds synthetic events carrying the signal is the exact gap
// that let this bug ship — this file never does that for the KO-path cases.
//
// Run: node test-boca-ko-playoff-signal-2026-11-26.mjs (exit 1 on any FAIL)
// Live values used (26 Nov 2026): ESPN league "Argentine Liga Profesional de
// Fútbol", FotMob tournamentStage/matchRound "Clausura - 8th Finals",
// FotMob match id 1000023197, ESPN event id 401933757, KO 01:00 CET.
import {
  kickoffTick, lineupKoWatch, koFetchDay, koGatePass, koArgPlayoff, koKey,
  PLAYOFF_KO_MAX_AGE_MS, guardFlush,
} from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const BOCA = "Boca Juniors", RIV = "Independiente Rivadavia", BEL = "Belgrano", RIVER = "River Plate";
const ESPN_LG = "Argentine Liga Profesional de Fútbol";
const FM_ID = 1000023197, ESPN_ID = "401933757";
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
// 2026-12-06 (FIX 1 PR A, burst lanes): the bundle's KO times are TODAY (Algiers), not the
// hardcoded 2026-11-26 of the live incident — the lane plan tiers leagues from the bundle's KO
// dates, and the stale 26-Nov times tiered arg.1 as C, so the ring could defer it and the
// single-tick flip never fired. The bundle represents TODAY's FotMob data (as in production,
// where a league with a live match today is Tier A and never deferred); the ESPN events
// already use dynamic (today) KO times. Match ids/rounds stay the 26-Nov live values.
const TODAY_ALG = new Date(Date.now() + 3600000).toISOString().slice(0, 10); // Algiers = UTC+1, no DST
const FM_KO_UTC = TODAY_ALG + "T00:00:00.000Z";

// ---------- mocked network: ESPN scoreboard + FotMob bundle/details (live-shaped) ----------
let espnArgEvents = []; // set per scenario: [{id, home, away, koMs, st, detail}]
const fetchUrls = [];
const espnEv = (e) => ({
  id: e.id, date: new Date(e.koMs).toISOString(),
  status: { type: { state: e.st, name: e.st === "in" ? "STATUS_IN_PROGRESS" : "STATUS_SCHEDULED", detail: e.detail || "" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: e.home } },
    { homeAway: "away", team: { displayName: e.away } },
  ] }],
});
const FM_BUNDLE = {
  leagues: [
    { name: "Liga Profesional - Clausura - 8th Finals", ccode: "ARG", primaryId: 112, matches: [
      { id: FM_ID, home: { name: BOCA }, away: { name: RIV }, status: { utcTime: FM_KO_UTC, started: true, ongoing: true, finished: false }, tournamentStage: "Clausura - 8th Finals" },
    ] },
    { name: "Liga Profesional - Clausura", ccode: "ARG", primaryId: 112, matches: [
      { id: 1000023200, home: { name: BOCA }, away: { name: BEL }, status: { utcTime: FM_KO_UTC, started: true, ongoing: true, finished: false } },
      { id: 1000023201, home: { name: RIVER }, away: { name: BOCA }, status: { utcTime: FM_KO_UTC, started: true, ongoing: true, finished: false } },
      { id: 1000023202, home: { name: BOCA }, away: { name: "Vélez Sarsfield" }, status: { utcTime: FM_KO_UTC, started: true, ongoing: true, finished: false } },
    ] },
  ],
};
const FM_DETAILS = {
  [FM_ID]: { general: { matchRound: "Clausura - 8th Finals", leagueRoundName: "Clausura - 8th Finals", leagueName: "Liga Profesional", matchTimeUTC: "Thu, Nov 26, 2026, 00:00 UTC" }, header: { teams: [{ name: BOCA, score: 0 }, { name: RIV, score: 0 }], status: { started: true, finished: false } } },
  1000023200: { general: { matchRound: "Clausura", leagueRoundName: "Clausura", leagueName: "Liga Profesional" }, header: { teams: [{ name: BOCA, score: 0 }, { name: BEL, score: 0 }], status: { started: true, finished: false } } },
  1000023201: { general: { matchRound: "Clausura", leagueRoundName: "Clausura", leagueName: "Liga Profesional" }, header: { teams: [{ name: RIVER, score: 0 }, { name: BOCA, score: 0 }], status: { started: true, finished: false } } },
  // 1000023202 (Boca–Vélez) deliberately has NO details entry: FotMob down for it -> fail-closed false
};
globalThis.fetch = async (url) => {
  const u = String(url);
  fetchUrls.push(u);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/scoreboard/);
    const lg = m ? m[1] : "";
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: lg === "arg.1" ? ESPN_LG : lg }], events: lg === "arg.1" ? espnArgEvents.map(espnEv) : [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => FM_BUNDLE };
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    const det = FM_DETAILS[id];
    if (!det) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => det };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

// ---------- mock env (same shape as test-allowlist-radical-fix) ----------
function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const captured = [];
  return {
    captured,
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
async function guardLines(env) {
  await guardFlush(env);
  const put = env.captured.find(([k]) => k === "guard:log");
  return put ? JSON.parse(put[1]) : [];
}
const koStateKey = (id, koMs) => koKey({ date: new Date(koMs).toISOString(), id });

// ---------- (0) the patched builder, not a synthetic event: replay row 9 ----------
// Row 9 of work/replay.mjs called koGatePass on the koFetchDay-shaped event and
// got "argentina" — the live bug. The patched path must turn that SAME event
// (built by the REAL koFetchDay, no stage/isPlayoff) into "".
{
  const now = Date.now();
  const koMs = now - 5 * 60000;
  espnArgEvents = [{ id: ESPN_ID, home: BOCA, away: RIV, koMs, st: "in", detail: "5'" }];
  const env = fakeEnv();
  const evs = await koFetchDay(env, "arg.1", ymdOf(koMs));
  const ev = evs.find((x) => String(x.id) === ESPN_ID);
  ok("row9 raw koFetchDay event has no stage/isPlayoff", !!ev && !("stage" in ev) && !("isPlayoff" in ev), JSON.stringify(ev));
  ok("row9 raw event still gates 'argentina' (bug shape, gate unchanged)", koGatePass(ev, ev.lgName) === "argentina");
  ok("row9 koArgPlayoff resolves the FotMob round (8th Finals)", (await koArgPlayoff(env, ev)) === true);
  ok("row9 patched builder event passes the gate", koGatePass(ev, ev.lgName) === "");
  ok("row9 isPlayoff memoised on the event", ev.isPlayoff === true);
}

// ---------- (1) kickoffTick dry-run: the flip path (pre -> in) posts ----------
{
  const now = Date.now();
  const koMs = now - 5 * 60000;
  espnArgEvents = [{ id: ESPN_ID, home: BOCA, away: RIV, koMs, st: "in", detail: "5'" }];
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("ko flip fires (why=flip, no skip)", !!row && row.why === "flip" && !row.skip, JSON.stringify(row));
  ok("ko flip dry message is the Arabic KO caption", !!row && !!row.message && row.message.includes("انطلاق المباراة") && row.message.includes("بوكا جونيورز"), row && row.message);
  ok("ko flip dry image is the emerald kickoff card", !!row && typeof row.image === "string" && row.image.includes("kahwa_emerald_kickoff"), row && row.image);
}

// ---------- (2) kickoffTick dry-run: LATE rescue, 45 min after KO (deploy after 01:30) ----------
// The whole point of the fix: MAX_AGE is 30 min, so at 45 min the old code
// returned already_in -> stale. The playoff 90-min window must rescue it.
{
  const now = Date.now();
  const koMs = now - 45 * 60000;
  espnArgEvents = [{ id: ESPN_ID, home: BOCA, away: RIV, koMs, st: "in", detail: "45'" }];
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "in" }); // state already "in": the 01:07/01:08 gate-blocked ticks left it there
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("ko late rescue fires (why=rescue_no_ko, no skip)", !!row && row.why === "rescue_no_ko" && !row.skip, JSON.stringify(row));
  ok("ko late rescue dry message is the Arabic KO caption", !!row && !!row.message && row.message.includes("انطلاق المباراة"), row && row.message);
  ok("ko late rescue dry image is the emerald kickoff card", !!row && typeof row.image === "string" && row.image.includes("kahwa_emerald_kickoff"), row && row.image);
}

// ---------- (3) the 90-min window is BOUNDED: 100 min after KO, no rescue ----------
{
  const now = Date.now();
  const koMs = now - 100 * 60000;
  espnArgEvents = [{ id: ESPN_ID, home: BOCA, away: RIV, koMs, st: "in", detail: "90+10'" }];
  const env = fakeEnv({ [koStateKey(ESPN_ID, koMs)]: "in" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === ESPN_ID);
  ok("ko 100 min after KO does NOT rescue (already_in, not fired)", !!row && row.skip === "already_in" && !row.message, JSON.stringify(row));
}

// ---------- (4) non-playoff Argentina UNCHANGED: Boca–Belgrano regular ----------
// Flip at 5 min: resolver finds the regular round ("Clausura") -> still blocked.
// Rescue at 45 min: NO widening — the regular tie is not rescued either.
{
  const now = Date.now();
  const koMs = now - 5 * 60000;
  espnArgEvents = [{ id: "401933758", home: BOCA, away: BEL, koMs, st: "in", detail: "5'" }];
  const env = fakeEnv({ [koStateKey("401933758", koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === "401933758");
  ok("regular boca-belgrano flip still blocked (skip=argentina)", !!row && row.skip === "argentina", JSON.stringify(row));
}
{
  const now = Date.now();
  const koMs = now - 45 * 60000;
  espnArgEvents = [{ id: "401933758", home: BOCA, away: BEL, koMs, st: "in", detail: "45'" }];
  const env = fakeEnv({ [koStateKey("401933758", koMs)]: "in" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === "401933758");
  ok("regular boca-belgrano 45 min NOT rescued (already_in)", !!row && row.skip === "already_in" && !row.message, JSON.stringify(row));
}

// ---------- (5) River–Boca regular still passes (both-big, no signal needed) ----------
{
  const now = Date.now();
  const koMs = now - 5 * 60000;
  espnArgEvents = [{ id: "401933759", home: RIVER, away: BOCA, koMs, st: "in", detail: "5'" }];
  const env = fakeEnv({ [koStateKey("401933759", koMs)]: "pre" });
  const out = await kickoffTick(env, true);
  const row = out.find((x) => String(x.id) === "401933759");
  ok("river-boca regular flip still passes", !!row && row.why === "flip" && !row.skip && !!row.message, JSON.stringify(row));
}

// ---------- (6) koArgPlayoff unit checks: fail-closed + no fetch off-league ----------
{
  const env = fakeEnv();
  ok("playoff window is 90 min", PLAYOFF_KO_MAX_AGE_MS === 90 * 60 * 1000, String(PLAYOFF_KO_MAX_AGE_MS));
  const evNoTwin = { home: BOCA, away: "Platense", lgName: ESPN_LG }; // no FotMob twin in the bundle
  ok("no fotmob twin -> false (fail-closed)", (await koArgPlayoff(env, evNoTwin)) === false);
  const evNoDet = { home: BOCA, away: "Vélez Sarsfield", lgName: ESPN_LG }; // twin found, details 404
  ok("twin found but details missing -> false (fail-closed)", (await koArgPlayoff(env, evNoDet)) === false);
  const evRegular = { home: BOCA, away: BEL, lgName: ESPN_LG };
  ok("regular round -> false", (await koArgPlayoff(env, evRegular)) === false);
  const before = fetchUrls.length;
  const evBra = { home: "Flamengo", away: "Corinthians", lgName: "Brazilian Serie A" };
  ok("non-argentine league -> false with ZERO fetches", (await koArgPlayoff(env, evBra)) === false && fetchUrls.length === before, `fetches=${fetchUrls.length - before}`);
  const evMemo = { home: BOCA, away: RIV, lgName: ESPN_LG, isPlayoff: true };
  const n0 = fetchUrls.length;
  ok("already-resolved event pays no second fetch", (await koArgPlayoff(env, evMemo)) === true && fetchUrls.length === n0);
}

// ---------- (7) lineupKoWatch: playoff tie alerts now, regular tie still gated ----------
{
  const now = Date.now();
  const koMs = now - 20 * 60000; // inside the 10–40 min watch window
  const koIso = new Date(koMs).toISOString();
  const day = ymdOf(koMs);
  const mkRec = (home, away, espnId) => ({ day, espnId, fmId: "", home, away, lg: "arg.1", lgAr: "الدوري الأرجنتيني", ko: koIso });
  const env = fakeEnv({ ["mcday:" + day]: JSON.stringify([mkRec(BOCA, RIV, ESPN_ID)]) });
  await guardFlush(env); env.captured.length = 0;
  const out = await lineupKoWatch(env, true);
  ok("watchdog boca-rivadavia playoff ALERTS (not gated)", out.length === 1 && out[0].watch === "alert", JSON.stringify(out));
  const lines = await guardLines(env);
  ok("watchdog alert line logged", lines.some((l) => l.what === "lineup_no_ko" && l.text.includes("Boca Juniors")), JSON.stringify(lines.map((l) => l.what)));
}
{
  const now = Date.now();
  const koMs = now - 20 * 60000;
  const koIso = new Date(koMs).toISOString();
  const day = ymdOf(koMs);
  const mkRec = (home, away, espnId) => ({ day, espnId, fmId: "", home, away, lg: "arg.1", lgAr: "الدوري الأرجنتيني", ko: koIso });
  const env = fakeEnv({ ["mcday:" + day]: JSON.stringify([mkRec(BOCA, BEL, "401933758")]) });
  await guardFlush(env); env.captured.length = 0;
  const out = await lineupKoWatch(env, true);
  ok("watchdog boca-belgrano regular still gated", out.length === 1 && out[0].watch === "gated" && out[0].gate === "argentina", JSON.stringify(out));
  ok("watchdog gated regular logs no alert", (await guardLines(env)).some((l) => l.what === "lineup_no_ko") === false);
}

console.log(`\nboca-ko-playoff-signal: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
