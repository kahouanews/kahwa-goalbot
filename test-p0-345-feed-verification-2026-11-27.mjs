// test-p0-345-feed-verification-2026-11-27.mjs — P0-3 + P0-4 + P0-5 (group B, feed verification).
//
// P0-3: a feed goal with a blind clock (U2-clock-unknown: liveTime "HT", no FotMob
//   events) used to post unverified — the goal hook only held U3/U4. Now U2 holds
//   like U3/U4 (25-min deadline, then explicit drop) and gets the ESPN second
//   source in verifyFeedGoal.
// P0-4: a feed HT score was never verified — the hook was identity-only and the
//   truth gate checks fixture state only. Now verifyHtDecide compares FotMob's
//   header score at HT (or the first-half goal events once HT has passed) with
//   the claimed score; unknown holds, mismatch drops.
// P0-5: feed reds / VAR disallowances / missed penalties were never event-
//   verified. Now FotMob matchDetails must carry the event: Card Red/YellowRed
//   at minute ±1 for the named player/team (red), MissedPenalty at minute ±1
//   (pen), a VAR goal-cancelled event — or no goal standing at that minute
//   after the settle window (VAR). Unknown holds; a positively contradicted
//   item drops. FotMob event shapes verified live 27 Nov 2026:
//   Barcelona–Villarreal 5868133 (MissedPenalty 23' Yamal; Card Red 75'
//   Fermín López; Card YellowRed 90+3' Pau Navarro) and match 6106310
//   (VAR 46' Ayase Ueda, decision var_goal_cancelled).
//
// Each fix gets a test that FAILS on main (fa44fb9a) and PASSES with the fix:
//   A2 (P0-3 e2e), B2 (P0-4 e2e), C1 (P0-5 red e2e), D1 (P0-5 pen e2e),
//   E1 (P0-5 VAR e2e). Positive controls prove real items still post.
// Same harness as test-truth-feed-gate-2026-11-26.mjs (Map KV, mock DO, Buffer
// + Cloudinary stubs, Bluesky feed stub). One HT positive control (B3) takes a
// real 45 s scorers-retry sleep (a 0-0 HT has no scorers list to find); run
// with plain `node` if the harness times out. Run: node test-p0-345-feed-verification-2026-11-27.mjs
import { verifyGoalDecide, verifyHtDecide, verifyRedDecide, verifyPenDecide, verifyVarDecide, redInfo, penInfo, varInfo, run as runFeed, guardFlush, wrapState, koFmKey } from "./worker.js";

// 2026-12-08 (Q-071 KO-gate fix): the 29 Nov trio Auxerre KO-order fix
// (worker.js:6886-6920) holds in-match posts (goal/ht/ft/red) until the
// fixture's KO is sealed (koSealSource). The harness never posts a KO, so
// the positive controls below seed the seal live code reads — the KO claim
// key koFmKey(day, fmId) a posted KO card holds — before the run. The
// hold-path checks (A2/B2/C1/D1/E1/E3) are NOT seeded: they must still hold.
const sealKo = async (env, fmId) => { await env.STATE.put(koFmKey(ymd(new Date()), fmId), "1"); };

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name, extra); } };

const realFetch = globalThis.fetch;

// ---------- Canned FotMob matchDetails ----------
const det = (status, teams, events, lineup) => ({
  header: { status, teams },
  content: { matchFacts: { events: { events: events || [] } }, ...(lineup ? { lineup } : {}) },
});
const goalEv = (time, player, isHome, extra = {}) => ({ type: "Goal", time, overloadTime: 0, isHome, homeScore: 0, awayScore: 0, player: { name: player }, ...extra });
const CRB = { home: "CR Belouizdad", away: "CS Constantine" };
const MCA = { home: "MC Alger", away: "JS Kabylie" };
const HT00_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "HT", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }], []
); // P0-3 window: scoreless first half at HT, FotMob blind (no events)
const LIVE46_GOAL44_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "46'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }],
  [goalEv(44, "A. Player", true)]
);
const LIVE55_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }],
  [goalEv(32, "A. Player", true)]
); // live, no red at 50', no missed pen at 50', no VAR at 32'
const RED50_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'", long: "", maxTime: 90 } },
  [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }],
  [goalEv(32, "E. Player", true), { type: "Card", time: 50, overloadTime: 0, isHome: true, card: "Red", player: { name: "E. Player" }, homeScore: 1, awayScore: 0 }]
);
const PEN50_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'", long: "", maxTime: 90 } },
  [{ name: "MC Alger", score: 0 }, { name: "JS Kabylie", score: 0 }],
  [{ type: "MissedPenalty", time: 50, overloadTime: 0, isHome: true, player: { name: "E. Player" }, homeScore: 0, awayScore: 0 }]
);
const VAR32_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'", long: "", maxTime: 90 } },
  [{ name: "MC Alger", score: 0 }, { name: "JS Kabylie", score: 0 }],
  [{ type: "VAR", time: 32, overloadTime: 0, isHome: true, player: { name: "E. Player" }, VAR: { pendingDecision: false, decision: { key: ["var_goal_cancelled", "foul"], value: ["Goal ruled out", "foul"] } } }]
);
const VAR_STOOD_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }],
  [goalEv(32, "A. Player", true)]
); // a goal STOOD at 32' — a VAR disallowance at 32' is false
const LIVE65_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "65'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }],
  [goalEv(32, "A. Player", true)]
); // live, clock past the 50' settle window, still no red / no missed pen
const NO_GOAL32_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }],
  [goalEv(20, "A. Player", true)]
); // live 0-0; no goal at 32' (the only goal was 20') — a VAR at 32' is consistent
const FT11_DET = det(
  { cancelled: false, started: true, finished: true },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }],
  [goalEv(20, "A. Player", true), goalEv(40, "B. Player", false)]
); // finished 1-1; first-half goals 20' + 40' -> HT score was 1-1
const LIVE30_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "30'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }], []
);
const LIVE50_11_DET = det(
  { cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "50'", long: "", maxTime: 90 } },
  [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 1 }],
  [goalEv(20, "A. Player", true)]
); // 50': header 1-1 but the only first-half goal was 20' (1-0 at HT; the equaliser came at 47')

const ALG_BUNDLE = { leagues: [{ name: "Ligue 1", ccode: "ALG", matches: [
  { id: 5989893, home: { name: "CR Belouizdad" }, away: { name: "CS Constantine" }, status: { started: true, finished: false } },
  { id: 5989900, home: { name: "MC Alger" }, away: { name: "JS Kabylie" }, status: { started: true, finished: false } },
] }] };

// ---------- (U) Unit: the pure deciders ----------
console.log("== U. unit deciders ==");
{
  // P0-3 decider: HT, 0-0, no events, 44' goal claim -> U2-clock-unknown (already G3f in the 21 Nov file; the e2e half below is the new proof)
  check("U1 blind clock (HT, no events) -> U2-clock-unknown", JSON.stringify(verifyGoalDecide(HT00_DET, { ...CRB, hs: "1", as: "0" }, 44, "CR Belouizdad")) === JSON.stringify({ v: "unknown", why: "U2-clock-unknown" }), JSON.stringify(verifyGoalDecide(HT00_DET, { ...CRB, hs: "1", as: "0" }, 44, "CR Belouizdad")));
  check("U1b live 46' + FotMob 44' goal -> C1 confirmed (control)", verifyGoalDecide(LIVE46_GOAL44_DET, { ...CRB, hs: "1", as: "0" }, 44, "CR Belouizdad").v === "confirmed");
  // P0-4 decider
  check("U2 HT 0-0, claim 1-1 -> contradicted P5-ht-score-mismatch", JSON.stringify(verifyHtDecide(HT00_DET, { ...CRB, hs: "1", as: "1" })) === JSON.stringify({ v: "contradicted", why: "P5-ht-score-mismatch" }), JSON.stringify(verifyHtDecide(HT00_DET, { ...CRB, hs: "1", as: "1" })));
  check("U3 HT 0-0, claim 0-0 -> confirmed C5-ht-score", verifyHtDecide(HT00_DET, { ...CRB, hs: "0", as: "0" }).v === "confirmed" && verifyHtDecide(HT00_DET, { ...CRB, hs: "0", as: "0" }).why === "C5-ht-score");
  check("U4 finished 1-1, first-half goals 20'+40', HT claim 1-1 -> confirmed via events", verifyHtDecide(FT11_DET, { ...CRB, hs: "1", as: "1" }).v === "confirmed");
  check("U5 finished 1-1, HT claim 1-0 -> contradicted (events prove 1-1 at HT)", verifyHtDecide(FT11_DET, { ...CRB, hs: "1", as: "0" }).v === "contradicted");
  check("U6 live 30', HT claim -> unknown U5-ht-not-yet (half not over)", verifyHtDecide(LIVE30_DET, { ...CRB, hs: "0", as: "0" }).why === "U5-ht-not-yet", JSON.stringify(verifyHtDecide(LIVE30_DET, { ...CRB, hs: "0", as: "0" })));
  check("U7 live 50' header 1-1, only 20' first-half goal, HT claim 1-1 -> unknown (lag possible, never contradict live)", verifyHtDecide(LIVE50_11_DET, { ...CRB, hs: "1", as: "1" }).v === "unknown");
  check("U8 null det -> unknown U1-fotmob-down", verifyHtDecide(null, { ...CRB, hs: "0", as: "0" }).why === "U1-fotmob-down");
  // P0-5 red decider
  check("U9 red 50' listed (Card Red) -> confirmed C6-red-card", verifyRedDecide(RED50_DET, { ...MCA, hs: "1", as: "0" }, 50, "E. Player", "MC Alger").v === "confirmed");
  check("U10 red 50' absent, clock 55' (inside settle) -> unknown U6-red-settle", verifyRedDecide(LIVE55_DET, { ...CRB, hs: "1", as: "0" }, 50, "A. Player", "CR Belouizdad").why === "U6-red-settle", JSON.stringify(verifyRedDecide(LIVE55_DET, { ...CRB, hs: "1", as: "0" }, 50, "A. Player", "CR Belouizdad")));
  check("U11 red 50' absent, clock 65' (settle passed) -> unknown U6-red-unconfirmed (hold, never contradict on absence)", verifyRedDecide(LIVE65_DET, { ...CRB, hs: "1", as: "0" }, 50, "A. Player", "CR Belouizdad").why === "U6-red-unconfirmed", JSON.stringify(verifyRedDecide(LIVE65_DET, { ...CRB, hs: "1", as: "0" }, 50, "A. Player", "CR Belouizdad")));
  check("U12 second-yellow red (Card YellowRed) -> confirmed", verifyRedDecide(det({ cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'" } }, [{ name: "MC Alger", score: 1 }, { name: "JS Kabylie", score: 0 }], [{ type: "Card", time: 50, overloadTime: 0, isHome: true, card: "YellowRed", player: { name: "E. Player" } }]), { ...MCA, hs: "1", as: "0" }, 50, "E. Player", "MC Alger").v === "confirmed");
  // 2026-11-27 (F-wave P0-F): a FINISHED match's event list is NOT proven complete (FotMob's finished snapshot lags at the whistle) — an unlisted red HOLDS for re-check instead of dropping a real card + trust -10.
  check("U13 red absent in a FINISHED match -> unknown U6-red-unlisted (hold, list may lag)", verifyRedDecide(FT11_DET, { ...CRB, hs: "1", as: "1" }, 50, "A. Player", "CR Belouizdad").why === "U6-red-unlisted", JSON.stringify(verifyRedDecide(FT11_DET, { ...CRB, hs: "1", as: "1" }, 50, "A. Player", "CR Belouizdad")));
  check("U14 red for the WRONG team at the same minute -> not confirmed", verifyRedDecide(RED50_DET, { ...MCA, hs: "1", as: "0" }, 50, "E. Player", "JS Kabylie").v === "unknown");
  check("U15 redInfo parses the actor line", JSON.stringify(redInfo("🟥 Red Card 50' — A. Player (CR Belouizdad). CR Belouizdad 1–0 CS Constantine. Ligue 1")) === JSON.stringify({ min: "50", player: "A. Player", team: "CR Belouizdad" }), JSON.stringify(redInfo("🟥 Red Card 50' — A. Player (CR Belouizdad). CR Belouizdad 1–0 CS Constantine. Ligue 1")));
  // P0-5 pen decider
  check("U16 missed pen 50' listed (MissedPenalty) -> confirmed C6-pen-missed", verifyPenDecide(PEN50_DET, { ...MCA, hs: "0", as: "0" }, 50, "E. Player", "MC Alger").v === "confirmed");
  check("U17 missed pen 50' absent, clock 55' -> unknown U6-pen-settle (hold)", verifyPenDecide(LIVE55_DET, { ...CRB, hs: "1", as: "0" }, 50, "A. Player", "CR Belouizdad").why === "U6-pen-settle", JSON.stringify(verifyPenDecide(LIVE55_DET, { ...CRB, hs: "1", as: "0" }, 50, "A. Player", "CR Belouizdad")));
  check("U18 same player SCORED at 50' -> contradicted P6-pen-scored (it went in)", verifyPenDecide(det({ cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'" } }, [{ name: "CR Belouizdad", score: 1 }, { name: "CS Constantine", score: 0 }], [goalEv(50, "A. Player", true, { goalDescription: "Penalty" })]), { ...CRB, hs: "1", as: "0" }, 50, "A. Player", "CR Belouizdad").why === "P6-pen-scored");
  // 2026-11-27 (F-wave P0-F): same as U13 — a finished pen unlisted HOLDS (U6-pen-unlisted), never contradicts on a possibly-lagging list.
  check("U19 pen absent in a FINISHED match -> unknown U6-pen-unlisted (hold, list may lag)", verifyPenDecide(FT11_DET, { ...CRB, hs: "1", as: "1" }, 50, "A. Player", "CR Belouizdad").why === "U6-pen-unlisted", JSON.stringify(verifyPenDecide(FT11_DET, { ...CRB, hs: "1", as: "1" }, 50, "A. Player", "CR Belouizdad")));
  check("U20 penInfo parses the named form", JSON.stringify(penInfo("PENALTY MISSED! 50' — A. Player's penalty is missed for CR Belouizdad. CR Belouizdad 0–0 CS Constantine. Ligue 1")) === JSON.stringify({ min: "50", player: "A. Player", team: "CR Belouizdad" }), JSON.stringify(penInfo("PENALTY MISSED! 50' — A. Player's penalty is missed for CR Belouizdad. CR Belouizdad 0–0 CS Constantine. Ligue 1")));
  check("U21 penInfo parses the unnamed form (minute-only)", JSON.stringify(penInfo("PENALTY MISSED! 67' — penalty is missed. Egypt 0–0 Morocco. Friendlies")) === JSON.stringify({ min: "67", player: null, team: null }), JSON.stringify(penInfo("PENALTY MISSED! 67' — penalty is missed. Egypt 0–0 Morocco. Friendlies")));
  // P0-5 VAR decider
  check("U22 VAR goal-cancelled 32' listed -> confirmed C6-var-goal-cancelled", verifyVarDecide(VAR32_DET, { ...MCA, hs: "0", as: "0" }, 32, "E. Player").v === "confirmed");
  check("U23 a goal STOOD at 32' -> contradicted P6-var-goal-stood", verifyVarDecide(VAR_STOOD_DET, { ...CRB, hs: "1", as: "0" }, 32, "A. Player").why === "P6-var-goal-stood");
  // 2026-11-27 (F-wave F-8): absence is NOT a confirmation — a wholly invented VAR used to confirm here (C6-var-no-goal). A VAR post needs a positive VAR trace; without one the item HOLDS (U6-var-unconfirmed) and ages out, never posts unverified.
  check("U24 no goal at 32', clock 55' (settle passed) -> unknown U6-var-unconfirmed (hold, no VAR trace)", verifyVarDecide(NO_GOAL32_DET, { ...CRB, hs: "0", as: "0" }, 32, "B. Player").why === "U6-var-unconfirmed", JSON.stringify(verifyVarDecide(NO_GOAL32_DET, { ...CRB, hs: "0", as: "0" }, 32, "B. Player")));
  check("U25 no goal at 32', clock 35' (settle) -> unknown U6-var-settle", verifyVarDecide(det({ cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "35'" } }, [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }], []), { ...CRB, hs: "0", as: "0" }, 32, "A. Player").why === "U6-var-settle");
  check("U26 named scorer absent from both squads -> contradicted P6-var-no-player", verifyVarDecide(det({ cancelled: false, started: true, finished: false, ongoing: true, liveTime: { short: "55'" } }, [{ name: "CR Belouizdad", score: 0 }, { name: "CS Constantine", score: 0 }], [], { homeTeam: { starters: [{ name: "X. One" }], substitutes: [] }, awayTeam: { starters: [{ name: "Y. Two" }], substitutes: [] } }), { ...CRB, hs: "0", as: "0" }, 32, "A. Player").why === "P6-var-no-player");
  check("U27 varInfo parses VARX", JSON.stringify(varInfo("VARX 32' — A. Player. CR Belouizdad 1–0 CS Constantine. Ligue 1")) === JSON.stringify({ min: "32", player: "A. Player" }), JSON.stringify(varInfo("VARX 32' — A. Player. CR Belouizdad 1–0 CS Constantine. Ligue 1")));
}

// ---------- (F) End-to-end: run__0 ----------
// Same harness as test-truth-feed-gate-2026-11-26.mjs.
console.log("== F. run__0 end-to-end ==");
function makeEnv(vars = {}) {
  const store = new Map(); const putCalls = [];
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, opts) => { store.set(k, String(v)); putCalls.push([k, opts || null]); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store, _puts: putCalls };
}
const BASE_ENV = { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make" };
function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub } };
}
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  const w = wrapState({ STATE, QUOTA });
  await guardFlush(w);
  return JSON.parse((await w.STATE.get("guard:log")) || "[]");
};
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();
const posted = []; // captured Buffer post texts, in order
let feedPosts = []; // Bluesky posts for the algeria actor this scenario
let currentDet = HT00_DET; // FotMob matchDetails returned for any matchId this scenario
function bskyFeed(posts) {
  return { feed: posts.map((p) => ({ post: { uri: "at://x/" + p.uri, author: { handle: "algeria.goalbot.dev" }, indexedAt: p.at, record: { text: p.text } } })) };
}
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("matchDetails?matchId=")) return { ok: true, json: async () => currentDet };
  if (u.includes("matches?date=")) return { ok: true, json: async () => ALG_BUNDLE };
  if (u.includes("api.buffer.com")) {
    try { const b = JSON.parse(opts?.body || "{}"); const t = b?.variables?.i?.text; if (t) posted.push(t); } catch {}
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }) };
  }
  if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, headers: { get: (h) => (String(h).toLowerCase() === "content-type" ? "image/jpeg" : null) }, json: async () => ({}), text: async () => "" };
  if (u.includes("public.api.bsky.app")) {
    if (u.includes("algeria.goalbot.dev")) return { ok: true, json: async () => bskyFeed(feedPosts) };
    return { ok: true, json: async () => ({ feed: [] }) };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
};
const GOAL44 = "GOAL! 44' — A. Player scores for CR Belouizdad. CR Belouizdad 1–0 CS Constantine. Ligue 1";
const GOAL44_MCA = "GOAL! 44' — E. Player scores for MC Alger. MC Alger 1–0 JS Kabylie. Ligue 1";
const HT11 = "⏸️ HALFTIME — CR Belouizdad 1–1 CS Constantine. Ligue 1";
const HT00 = "⏸️ HALFTIME — CR Belouizdad 0–0 CS Constantine. Ligue 1";
const RED50 = "🟥 Red Card 50' — A. Player (CR Belouizdad). CR Belouizdad 1–0 CS Constantine. Ligue 1";
const RED50_MCA = "🟥 Red Card 50' — E. Player (MC Alger). MC Alger 1–0 JS Kabylie. Ligue 1";
const PEN50 = "PENALTY MISSED! 50' — A. Player's penalty is missed for CR Belouizdad. CR Belouizdad 0–0 CS Constantine. Ligue 1";
const PEN50_MCA = "PENALTY MISSED! 50' — E. Player's penalty is missed for MC Alger. MC Alger 0–0 JS Kabylie. Ligue 1";
const VAR32 = "VARX 32' — A. Player. CR Belouizdad 1–0 CS Constantine. Ligue 1";
const VAR32_MCA = "VARX 32' — E. Player. MC Alger 0–0 JS Kabylie. Ligue 1";
const GOAL20_CRB = "GOAL! 20' — A. Player scores for CR Belouizdad. CR Belouizdad 1–0 CS Constantine. Ligue 1";
const GOAL30_CSC = "GOAL! 30' — B. Player scores for CS Constantine. CR Belouizdad 1–1 CS Constantine. Ligue 1";
{
  // A2 (P0-3 e2e): phantom 44' goal at HT, FotMob blind (liveTime HT, zero
  // events) — the truth gate passes (fixture IS live) and the goal used to
  // post. Now it HOLDS (verify_hold_goal, U2-clock-unknown) and the HWM does
  // NOT advance, so the next tick re-checks it.
  currentDet = HT00_DET;
  feedPosts = [{ uri: "a2", at: iso(5), text: GOAL44 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  check("A2 phantom 44' goal at HT (blind clock): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  check("A2b guard log records verify_hold_goal U2-clock-unknown", g.some((x) => x.what === "verify_hold_goal" && String(x.issues || []).includes("U2-clock-unknown")), JSON.stringify(g.map((x) => [x.what, x.issues]).slice(-6)));
  check("A2c high-water mark did NOT advance (held item retries next tick)", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // A3 (P0-3 control): the same 44' goal, FotMob lists it at 46' -> posts (C1).
  currentDet = LIVE46_GOAL44_DET;
  feedPosts = [{ uri: "a3", at: iso(5), text: GOAL44 }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  await sealKo(env, 5989893); // CR Belouizdad–CS Constantine: KO sealed, goal posts
  const mark0 = posted.length;
  await runFeed(env, false);
  check("A3 real 44' goal (FotMob lists it): posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
}
{
  // B2 (P0-4 e2e): feed HT claims 1-1, FotMob is at HT 0-0 -> the HT DROPS
  // (verify_drop_ht, P5-ht-score-mismatch) + trust -10. The two goal posts
  // below the HWM (iso 40) exist only so the scorers block finds a list and
  // skips its 45 s retry — they are never processed as items.
  currentDet = HT00_DET;
  feedPosts = [
    { uri: "b2", at: iso(5), text: HT11 },
    { uri: "b2g1", at: iso(40), text: GOAL20_CRB },
    { uri: "b2g2", at: iso(40), text: GOAL30_CSC },
  ];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  check("B2 phantom HT 1-1 (FotMob HT 0-0): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  check("B2b guard log records verify_drop_ht P5-ht-score-mismatch", g.some((x) => x.what === "verify_drop_ht" && String(x.issues || []).includes("P5-ht-score-mismatch")), JSON.stringify(g.map((x) => [x.what, x.issues]).slice(-6)));
}
{
  // B3 (P0-4 control): a real HT 0-0 (FotMob agrees) still posts. Takes a real
  // 45 s scorers-retry sleep (a 0-0 HT has no scorers list to find).
  currentDet = HT00_DET;
  feedPosts = [{ uri: "b3", at: iso(5), text: HT00 }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  await sealKo(env, 5989893); // same fixture as A3: KO sealed, HT posts
  const mark0 = posted.length;
  await runFeed(env, false);
  check("B3 real HT 0-0 (FotMob agrees): posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  check("B3b real HT text is the HT (⏸️)", (posted[mark0] || "").startsWith("⏸️"), (posted[mark0] || "").slice(0, 60));
}
{
  // C1 (P0-5 red e2e): phantom red 50' — FotMob lists the match live with NO
  // red-card event -> HOLDS (verify_hold_red), HWM does NOT advance.
  currentDet = LIVE55_DET;
  feedPosts = [{ uri: "c1", at: iso(5), text: RED50 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  check("C1 phantom red 50' (no FotMob red event): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  check("C1b guard log records verify_hold_red (U6-red-*)", g.some((x) => x.what === "verify_hold_red" && /U6-red-/.test(String(x.issues || []))), JSON.stringify(g.map((x) => [x.what, x.issues]).slice(-6)));
  check("C1c high-water mark did NOT advance", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // C2 (P0-5 red control): FotMob lists the red 50' for the same player/team -> posts.
  currentDet = RED50_DET;
  feedPosts = [{ uri: "c2", at: iso(5), text: RED50_MCA }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  await sealKo(env, 5989900); // MC Alger–JS Kabylie: KO sealed, red posts
  const mark0 = posted.length;
  await runFeed(env, false);
  check("C2 real red 50' (FotMob lists it): posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  check("C2b real red text is the red (🟥)", (posted[mark0] || "").startsWith("🟥"), (posted[mark0] || "").slice(0, 60));
}
{
  // D1 (P0-5 pen e2e): phantom missed pen 50' — FotMob live, no MissedPenalty
  // event -> HOLDS (verify_hold_pen), HWM does NOT advance.
  currentDet = LIVE55_DET;
  feedPosts = [{ uri: "d1", at: iso(5), text: PEN50 }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  check("D1 phantom missed pen 50' (no FotMob MissedPenalty): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  check("D1b guard log records verify_hold_pen (U6-pen-*)", g.some((x) => x.what === "verify_hold_pen" && /U6-pen-/.test(String(x.issues || []))), JSON.stringify(g.map((x) => [x.what, x.issues]).slice(-6)));
  check("D1c high-water mark did NOT advance", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}
{
  // D2 (P0-5 pen control): FotMob lists the MissedPenalty 50' -> posts.
  currentDet = PEN50_DET;
  feedPosts = [{ uri: "d2", at: iso(5), text: PEN50_MCA }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  check("D2 real missed pen 50' (FotMob lists it): posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  check("D2b real pen text is the missed pen (❌)", (posted[mark0] || "").startsWith("❌"), (posted[mark0] || "").slice(0, 60));
}
{
  // E1 (P0-5 VAR e2e): VAR disallowance at 32' — but FotMob shows a goal STOOD
  // at 32' for the same player -> the VAR claim is false: DROPS
  // (verify_drop_var, P6-var-goal-stood).
  currentDet = VAR_STOOD_DET;
  feedPosts = [{ uri: "e1", at: iso(5), text: VAR32 }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  check("E1 phantom VAR 32' (a goal stood at 32'): NOT posted", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  check("E1b guard log records verify_drop_var P6-var-goal-stood", g.some((x) => x.what === "verify_drop_var" && String(x.issues || []).includes("P6-var-goal-stood")), JSON.stringify(g.map((x) => [x.what, x.issues]).slice(-6)));
}
{
  // E2 (P0-5 VAR control): FotMob lists the VAR goal-cancelled event -> posts.
  currentDet = VAR32_DET;
  feedPosts = [{ uri: "e2", at: iso(5), text: VAR32_MCA }];
  const env = makeEnv(BASE_ENV);
  await env.STATE.put("last:algeria.goalbot.dev", iso(10));
  const mark0 = posted.length;
  await runFeed(env, false);
  check("E2 real VAR 32' (FotMob lists var_goal_cancelled): posted", posted.length - mark0 === 1, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  check("E2b real VAR text is the disallowance (❌)", (posted[mark0] || "").startsWith("❌"), (posted[mark0] || "").slice(0, 60));
}
{
  // E3 (F-wave F-8 — behaviour changed from P0-5): no VAR event in FotMob,
  // no goal stood at 32', clock (55') past the settle window. The old
  // C6-var-no-goal CONFIRMED this and posted — an invented VAR with no
  // incident at all passed the same step. Now the item HOLDS
  // (verify_hold_var, U6-var-unconfirmed): a VAR post needs a positive
  // VAR trace, and the HWM does NOT advance, so the next tick re-checks
  // it while fresh.
  currentDet = NO_GOAL32_DET;
  feedPosts = [{ uri: "e3", at: iso(5), text: "VARX 32' — B. Player. CR Belouizdad 0–0 CS Constantine. Ligue 1" }];
  const env = makeEnv(BASE_ENV);
  const seededLast = iso(10);
  await env.STATE.put("last:algeria.goalbot.dev", seededLast);
  const mark0 = posted.length;
  await runFeed(env, false);
  check("E3 VAR 32', no goal stood, settle passed: NOT posted (holds U6-var-unconfirmed)", posted.length === mark0, JSON.stringify(posted.slice(mark0).map((t) => t.slice(0, 60))));
  const g = await readGuardLog();
  check("E3b guard log records verify_hold_var U6-var-unconfirmed", g.some((x) => x.what === "verify_hold_var" && String(x.issues || []).includes("U6-var-unconfirmed")), JSON.stringify(g.map((x) => [x.what, x.issues]).slice(-6)));
  check("E3c high-water mark did NOT advance", (await env.STATE.get("last:algeria.goalbot.dev")) === seededLast, "mark=" + JSON.stringify(await env.STATE.get("last:algeria.goalbot.dev")) + " seeded=" + seededLast);
}

// ---------- (G) Source-level: the wiring is present ----------
console.log("== G. source-level ==");
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  check("G1 goal hook holds U2-clock-unknown like U3/U4", src.includes('v.why === "U2-clock-unknown"') && src.includes('if (v.v === "unknown" && (v.why === "U3-settle" || v.why === "U4-late-unconfirmed" || v.why === "U2-clock-unknown"))'));
  check("G2 verifyFeedGoal offers ESPN for U2", src.includes('v.why === "U3-settle" || v.why === "U4-late-unconfirmed" || v.why === "U2-clock-unknown"'));
  check("G3 verifyHtDecide + verifyFeedHt exist and gate #3 calls them", src.includes("function verifyHtDecide") && src.includes("function verifyFeedHt") && src.includes("await verifyFeedHt(env, scH, actor)"));
  check("G4 verifyRed/verifyPen/verifyVarDecide + feed wrappers exist and gate #3 calls them", src.includes("function verifyRedDecide") && src.includes("function verifyPenDecide") && src.includes("function verifyVarDecide") && src.includes("await verifyFeedRed(env, scH, ri, actor)") && src.includes("await verifyFeedPen(env, scH, pi, actor)") && src.includes("await verifyFeedVar(env, scH, vi, actor)"));
  check("G5 no fail-open left for ht/red/var/pen unknowns (unknown holds)", src.includes('"verify_hold_ht"') && src.includes('"verify_hold_red"') && src.includes('"verify_hold_var"') && src.includes('"verify_hold_pen"'));
}

globalThis.fetch = realFetch;
console.log(`\np0-345-feed-verification: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
