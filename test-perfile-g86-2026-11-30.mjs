// test-perfile-g86-2026-11-30.mjs — per-file fix program, part g86
// (worker.js live L8814–L8900 at a0d04e03: koPublish monthly count,
// fmKoEvent / srcFbKoEvent, kickoffTick fetch loops).
//
// F01 (B) — TSDB (Algeria) fetch loop ignored the burst budget: after the
//   45 s / SUB_LIM-5 budget was spent the loop still ran srcFootballAlgDay
//   twice per tsdb league, eating the 5-subrequest reserve meant for lease
//   renewal / unclaimIf / kvFlush. Fix: `if (burstStopped) break;` +
//   `if (!burstBudgetLeft()) { burstStopped = true; break; }` at the TSDB
//   loop top; FotMob loop also sets burstStopped now (it used to bare-break,
//   leaving the flag false). Proof: with 2 s-delayed ESPN fetches the budget
//   is spent mid-ESPN-loop (ESPN loop itself stops at 23 fetches), yet
//   pre-fix the 365Scores leg still fired twice; post-fix it fires zero
//   times. NOTE: presetting subN before kickoffTick cannot prove this —
//   kickoffTick calls runReset(env) first — so the proof spends the
//   wall-clock budget instead.
// F02 (C) — fmKoEvent / srcFbKoEvent threw RangeError on a truthy but
//   unparseable ko (`new Date("garbage").toISOString()`), uncaught inside
//   kickoffTick's mapping loops, killing the whole tick. Fix: validate with
//   getTime()/Number.isFinite first, return null ("no KO time", per the
//   functions' own contract). Not reachable via live upstream data today
//   (fotmobDay drops non-finite ko; srcFb365Base forces a finite number) —
//   defence-in-depth for two exported pure functions.
// F03 (B) — koPublish monthly-count NaN poisoning: a corrupt stored
//   count:<month> read NaN, so `NaN >= 480` never tripped the cap and the
//   increment wrote "NaN" back forever. Fix: `parseInt(...) || 0` at the
//   read (self-heals to "1" on the next accepted post) + `|| 480` fallback
//   on the MONTHLY_CAP parses (a non-numeric cap bypassed the cap the same
//   way). The refund race (F03b, non-atomic read-modify-write) is NOT fixed
//   here — KV has no atomic decrement; noted in reports/g86-resume.md.
//
// Run: node test-perfile-g86-2026-11-30.mjs   (exit 1 on any FAIL; ~50 s,
// mostly the F01 wall-clock proof)
import { fmKoEvent, srcFbKoEvent, kickoffTick, koPublish, subCount } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const realFetch = globalThis.fetch;
const jsonResp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
function makeEnv(vars = {}, seeds = {}) {
  const store = new Map(Object.entries(seeds));
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, KV_BUDGET: "false", STATE, _store: store };
}
const NOW = Date.now();
const koISO = (m) => new Date(NOW - m * 60000).toISOString();
const MON = new Date().toISOString().slice(0, 7);
const AR = "🔔 انطلاق المباراة: اختبار";
const EV = { id: "123", home: "MC Alger", away: "USM Alger", date: koISO(5), lgName: "Algerian Ligue 1" };

// ---------- F02: unparseable KO time returns null, never throws ----------
console.log("== F02 fmKoEvent / srcFbKoEvent ==");
{
  let threwFm = null, threwFb = null, rFm = undefined, rFb = undefined;
  try { rFm = fmKoEvent({ k: "saudi" }, { id: "1", home: "X", away: "Y", ko: "garbage" }); } catch (e) { threwFm = e; }
  try { rFb = srcFbKoEvent({ k: "alg" }, { id: "s365:1", home: "X", away: "Y", ko: "garbage" }); } catch (e) { threwFb = e; }
  check("fmKoEvent('garbage') returns null, does not throw", threwFm === null && rFm === null, String(threwFm));
  check("srcFbKoEvent('garbage') returns null, does not throw", threwFb === null && rFb === null, String(threwFb));
  check("fmKoEvent numeric ko still maps to ISO date", fmKoEvent({ k: "saudi" }, { id: "1", home: "X", away: "Y", ko: Date.parse("2026-11-30T18:00:00.000Z") })?.date === "2026-11-30T18:00:00.000Z");
  check("srcFbKoEvent numeric ko still maps to ISO date", srcFbKoEvent({ k: "alg" }, { id: "s365:1", home: "X", away: "Y", ko: Date.parse("2026-11-30T18:00:00.000Z") })?.date === "2026-11-30T18:00:00.000Z");
  check("fmKoEvent falsy ko still null", fmKoEvent({ k: "saudi" }, { id: "1", home: "X", away: "Y" }) === null);
}

// ---------- F03: corrupt monthly count self-heals, cap holds ----------
// MAKE_WEBHOOK stubbed 200 "Accepted" (accepted) or 502 (refused).
console.log("== F03 koPublish monthly count ==");
{
  const acceptedFetch = async () => ({ ok: true, status: 200, text: async () => "Accepted", json: async () => ({}) });
  const refusedFetch = async () => ({ ok: false, status: 502, text: async () => "", json: async () => ({}) });
  globalThis.fetch = acceptedFetch;
  const env = makeEnv({ ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", MONTHLY_CAP: "480" }, { ["count:" + MON]: "garbage" });
  const r = await koPublish(env, AR, "", true, EV, "ko", "detector");
  check("corrupt count 'garbage' does not bypass cap into NaN (via make_accepted)", r?.via === "make_accepted", String(r?.via));
  check("corrupt count self-heals to '1' after accepted post", (await env.STATE.get("count:" + MON)) === "1", await env.STATE.get("count:" + MON));
  const env2 = makeEnv({ ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", MONTHLY_CAP: "480" }, { ["count:" + MON]: "9999" });
  const r2 = await koPublish(env2, AR, "", true, EV, "ko", "detector");
  check("numeric 9999 still hits make_cap", r2?.via === "make_cap", String(r2?.via));
  const env3 = makeEnv({ ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", MONTHLY_CAP: "garbage" }, { ["count:" + MON]: "500" });
  const r3 = await koPublish(env3, AR, "", true, EV, "ko", "detector");
  check("non-numeric MONTHLY_CAP falls back to 480 (500 >= 480 -> make_cap)", r3?.via === "make_cap", String(r3?.via));
  globalThis.fetch = refusedFetch;
  const env4 = makeEnv({ ENABLED: "true", MAKE_WEBHOOK: "https://example.invalid/make", MONTHLY_CAP: "480" }, { ["count:" + MON]: "garbage" });
  const r4 = await koPublish(env4, AR, "", true, EV, "ko", "detector");
  check("corrupt count + refused webhook refunds to '0' (not 'NaN')", r4?.via === "make_failed" && (await env4.STATE.get("count:" + MON)) === "0", String(r4?.via) + " stored=" + await env4.STATE.get("count:" + MON));
  globalThis.fetch = realFetch;
}

// ---------- F01: TSDB loop stops when the burst budget is spent ----------
console.log("== F01 kickoffTick TSDB burst budget ==");
{
  const s365 = { games: [{ id: 4890799, startTime: koISO(5), statusGroup: 3, statusText: "مباشر", gameTime: 5, homeCompetitor: { id: 1, name: "MC Alger", score: 0 }, awayCompetitor: { id: 2, name: "USM Alger", score: 0 } }] };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let t0 = 0; // tick start, set before each kickoffTick call — the stub records fetch times against it
  const stub = (delayEspnMs) => {
    const count = { espn: 0, s365list: 0, s365times: [], fmBundle: 0, tsdb: 0, other: 0 };
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("365scores.com/web/games/current")) { count.s365list++; count.s365times.push(Date.now() - t0); return jsonResp(s365); }
      if (u.includes("365scores.com/web/game/")) return new Response("{}", { status: 500 });
      if (u.includes("fotmob.com/api/data/matches?date=")) { count.fmBundle++; return jsonResp({ leagues: [] }); }
      if (u.includes("fotmob.com/api/data/matchDetails?matchId=")) return new Response("{}", { status: 500 });
      if (u.includes("site.api.espn.com")) { count.espn++; if (delayEspnMs) await sleep(delayEspnMs); return jsonResp({ events: [] }); }
      if (u.includes("thesportsdb.com")) { count.tsdb++; return new Response("{}", { status: 429 }); }
      count.other++; return new Response("{}", { status: 404 });
    };
    return count;
  };
  // Spent budget: 2 s per ESPN fetch spends the 45 s wall-clock budget
  // mid-ESPN-loop (ESPN loop itself stops, 23 fetches) — the TSDB leg must
  // NOT run AFTER the budget is spent.
  // 2026-12-06 (FIX 1 PR A): the Algeria leg moved to the PREFIX (before the
  // ESPN burst) — it runs while the budget is fresh, never after it is spent.
  // The old pin (s365list === 0) assumed the leg could only run after the
  // ESPN loop; the invariant is TIMING, so the test now records WHEN the 365
  // list fetches happened and asserts they all landed in the prefix (first
  // second of the tick, long before the 45 s budget was spent).
  const cSpent = stub(2000);
  t0 = Date.now();
  const envSpent = makeEnv({ ENABLED: "true", KO_DETECT: "true" });
  await kickoffTick(envSpent, true);
  const elapsed = Date.now() - t0;
  console.log("  spent-budget tick: elapsedMs=" + elapsed, JSON.stringify(cSpent), "subN=" + subCount(envSpent));
  check("budget was spent mid-tick (elapsed > 45 s, ESPN loop stopped early)", elapsed > 45000 && cSpent.espn < 30, "elapsed=" + elapsed + " espn=" + cSpent.espn);
  check("TSDB leg ran only in the prefix (both 365 fetches before the budget was spent)", cSpent.s365list === 2 && cSpent.s365times.every((t) => t < 1000), JSON.stringify(cSpent));
  // Control: fast fetches, fresh budget — the Algeria loop still runs.
  const cFresh = stub(0);
  t0 = Date.now();
  const envFresh = makeEnv({ ENABLED: "true", KO_DETECT: "true" });
  const outFresh = await kickoffTick(envFresh, true);
  console.log("  fresh-budget tick:", JSON.stringify(cFresh), "tickOut=" + outFresh.length);
  check("control: Algeria loop still runs on a fresh budget (s365list === 2)", cFresh.s365list === 2, JSON.stringify(cFresh));
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
