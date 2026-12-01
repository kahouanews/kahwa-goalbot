// test-perfile-g25-f01-2026-12-01.mjs — goalbot g25-F01 (phase 2, slice g04).
// ko_truth_override guardLog fires unthrottled inside fixtureTruth: the
// guardLog call at the ESPN-live override has no claim, throttle, or dedupe
// around it, so it fires once per fixtureTruth call per soft-held fixture
// while ESPN says live — once per tick per fixture per consumer — and a burst
// of identical lines can evict unrelated guard evidence via the 50-line
// GUARD_BUF cap (overflow drop). Fix: gate the line behind a claimOnce alert
// key (the lineupKoWatch pattern: "alert:lineup_no_ko:" + day + ":" + id,
// 6 h TTL, fail-open toward visibility), so the override forensic line is
// emitted once per fixture/override episode. The override VERDICT itself is
// unchanged — only the log is throttled.
// Run: node test-perfile-g25-f01-2026-12-01.mjs (exit 1 on any FAIL)
// Base: goalbot main 911a0d54 (live worker.js sha256 9d9550b0…).
import { fixtureTruth, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name + (extra ? " " + extra : "")); } };

const YANGA = "Young Africans", MCA = "MC Alger";
const FM_ID = 6530901;
const BOCA = "Boca Juniors", RIV = "River Plate";
const FM_ID2 = 6530902;

// ---------- mocked network: ESPN scoreboard + FotMob bundle/details ----------
// FotMob snapshot is STALE: started=false, KO 20 min ago -> postponed-late
// (soft hold). ESPN already says live ("in") -> ko_truth_override fires.
let bundleKoMs = Date.now() - 20 * 60000;
const fmBundleFor = (koMs, fmId, home, away) => ({
  leagues: [
    { name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [
      { id: fmId, home: { name: home }, away: { name: away }, status: { utcTime: new Date(koMs).toISOString(), started: false, ongoing: false, finished: false } },
    ] },
  ],
});
const fmDetailsFor = (koMs, home, away) => ({
  header: { teams: [{ name: home, score: 0 }, { name: away, score: 0 }], status: { started: false, finished: false, utcTime: new Date(koMs).toISOString() } },
});
const espnEv = (id, home, away, koMs) => ({
  id, date: new Date(koMs).toISOString(),
  status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "20'" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: home } },
    { homeAway: "away", team: { displayName: away } },
  ] }],
});
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    return { ok: true, status: 200, json: async () => ({ events: [
      espnEv("401932181", YANGA, MCA, bundleKoMs),
      espnEv("401932182", BOCA, RIV, bundleKoMs),
    ] }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    return { ok: true, status: 200, json: async () => ({
      leagues: [
        { name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [
          { id: FM_ID, home: { name: YANGA }, away: { name: MCA }, status: { utcTime: new Date(bundleKoMs).toISOString(), started: false, ongoing: false, finished: false } },
          { id: FM_ID2, home: { name: BOCA }, away: { name: RIV }, status: { utcTime: new Date(bundleKoMs).toISOString(), started: false, ongoing: false, finished: false } },
        ] },
      ],
    }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (String(id) === String(FM_ID)) return { ok: true, status: 200, json: async () => fmDetailsFor(bundleKoMs, YANGA, MCA) };
    if (String(id) === String(FM_ID2)) return { ok: true, status: 200, json: async () => fmDetailsFor(bundleKoMs, BOCA, RIV) };
    return { ok: false, status: 404, json: async () => ({}) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

// ---------- mock env (truth-hold test shape) ----------
function fakeEnv() {
  const store = new Map();
  const captured = [];
  return {
    captured, _store: store,
    KV_BUDGET: "false", // claimOnce KV path: skip the kvbAllow governor in tests
    STATE: {
      get: async (k, fmt) => {
        // NOTE: no "guard:log" -> "[]" special case (unlike the truth-hold
        // harness): guardFlush merges into the STORED array, so the fake must
        // return the last flushed value for the count to be cumulative across
        // flushes — otherwise every flush looks like exactly one line.
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      putBatched: async (k, v) => { store.set(k, String(v)); captured.push([k, v]); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
async function guardLines(env) {
  await guardFlush(env);
  const puts = env.captured.filter(([k]) => k === "guard:log");
  const last = puts.length ? puts[puts.length - 1][1] : "[]";
  try { return JSON.parse(last); } catch { return []; }
}
const countOvr = (lines) => lines.filter((l) => l.what === "ko_truth_override").length;
const opts = (home, away) => ({ home, away, league: "CAF Champions League", actor: "test", lgKey: "caf.champions" });

const env = fakeEnv();

// ---------- The override verdict fires on every call; the LOG fires once ----------
{
  const t1 = await fixtureTruth(env, opts(YANGA, MCA));
  check("call 1: verdict is live via ko_truth_override", t1 && t1.state === "live" && t1.why === "ko_truth_override", JSON.stringify(t1));
  let lines = await guardLines(env);
  check("call 1: exactly one ko_truth_override line", countOvr(lines) === 1, "lines=" + countOvr(lines));
  const t2 = await fixtureTruth(env, opts(YANGA, MCA));
  check("call 2: verdict still live via ko_truth_override (verdict unchanged)", t2 && t2.state === "live" && t2.why === "ko_truth_override", JSON.stringify(t2));
  lines = await guardLines(env);
  check("call 2: still exactly one ko_truth_override line (throttled)", countOvr(lines) === 1, "lines=" + countOvr(lines));
  const t3 = await fixtureTruth(env, opts(YANGA, MCA));
  check("call 3: verdict still live via ko_truth_override", t3 && t3.state === "live" && t3.why === "ko_truth_override", JSON.stringify(t3));
  lines = await guardLines(env);
  check("call 3: still exactly one ko_truth_override line (throttled)", countOvr(lines) === 1, "lines=" + countOvr(lines));
}

// ---------- The throttle is per fixture: a second soft-held fixture logs its own line ----------
{
  const t = await fixtureTruth(env, opts(BOCA, RIV));
  check("second fixture: verdict is live via ko_truth_override", t && t.state === "live" && t.why === "ko_truth_override", JSON.stringify(t));
  const lines = await guardLines(env);
  check("second fixture: total is now two ko_truth_override lines (one per fixture)", countOvr(lines) === 2, "lines=" + countOvr(lines));
  const t2 = await fixtureTruth(env, opts(BOCA, RIV));
  check("second fixture, call 2: verdict still live", t2 && t2.state === "live" && t2.why === "ko_truth_override", JSON.stringify(t2));
  const lines2 = await guardLines(env);
  check("second fixture, call 2: total stays two (throttled)", countOvr(lines2) === 2, "lines=" + countOvr(lines2));
}

// ---------- The alert key is recorded (6 h claim, day + fmId scoped) ----------
{
  const fday = new Date(bundleKoMs).toISOString().slice(0, 10).replace(/-/g, ""); // ymd() compact form, as fixtureTruth builds fday
  const key = "alert:ko_truth_override:" + fday + ":fm" + FM_ID;
  check("alert claim key recorded for fixture 1", env._store.get(key) === "watch", "key=" + key + " val=" + env._store.get(key));
  const key2 = "alert:ko_truth_override:" + fday + ":fm" + FM_ID2;
  check("alert claim key recorded for fixture 2", env._store.get(key2) === "watch", "key=" + key2 + " val=" + env._store.get(key2));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
