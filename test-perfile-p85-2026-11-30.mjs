// test-perfile-p85-2026-11-30.mjs — per-file fix program, part p85
// (worker.js live L8664–L8735 at 89d32f1: lineupKoWatch tail + koCaption +
// koPublish head).
//
// F1 — watchdog truth-block day (live L8688): truthBlockWrite was passed
//   day: rec.day — the LINEUP-SEED day (lineupRun__0 seeds day = ymd(now) at
//   lineup time). A KO just after UTC midnight is seeded the previous day
//   (rec.day = koDay - 1), while every isBlocked reader checks the
//   fixture's SCHEDULED day (t.day from fixtureTruth = FotMob utcTime day,
//   the P1-5 contract). The block landed under blocked:<rec.day>:fm<id> and
//   no hook ever saw it, so the postponed/cancelled fixture kept posting.
//   Fix: day: tL.day || koDay (koDay = ESPN KO day, computed above).
//   Proof: a record with rec.day = koDay - 1, FotMob truth postponed with
//   utcTime on koDay. Pre-fix isBlocked(day: koDay) is false (block hid
//   under rec.day); post-fix it is true and isBlocked(day: rec.day) false.
//
// F2 — AP overflow counter burn (live L8726/L8729): the apcount increment
//   ran BEFORE makeAccept, and the ap_failed return never refunded it —
//   unlike the Make path, which refunds `mon` on make_failed. Every refused
//   AP webhook permanently burned one of the 900 monthly AP slots, so a
//   sustained AP outage exhausted the cap and forced premature Make
//   fallback. Fix: refund apcount on !accepted, mirroring Make.
//   Proof: koPublish with a refusing AP webhook returns ap_failed and
//   leaves apcount at 0. Pre-fix it leaves 1.
//
// Run: node test-perfile-p85-2026-11-30.mjs   (exit 1 on any FAIL)
import {
  lineupKoWatch, isBlocked, koPublish, truthBlockKeyFm,
  getGuardBuf, resetGuardBuf,
} from "./worker.js";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const ymdShift = (y, n) => ymd(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra));
  cond ? pass++ : fail++;
};

// ---------- fake env (Map KV; KV_BUDGET false keeps claimOnce on the KV path) ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    putBatched: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", ...vars, STATE, _store: store };
}

// ---------- fetch stub: FotMob bundle + details, refusing AP webhook ----------
const koMs = Date.now() - 20 * 60000; // 20 min ago: inside the watchdog's 10–40 min window
const koISO = new Date(koMs).toISOString();
const koDay = ymd(new Date(koMs));
const recDay = ymdShift(koDay, -1); // lineup seeded the previous UTC day (KO just after midnight)
const FM_ID = 999001;
const bundle = { leagues: [{ name: "LaLiga", ccode: "ESP", matches: [{ id: FM_ID, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { utcTime: koISO, started: false, finished: false } }] }] };
const details = { header: { status: { reason: { longKey: "postponed", long: "Postponed" }, utcTime: koISO }, teams: [{ name: "Real Madrid", score: 0 }, { name: "Barcelona", score: 0 }] } };
let apCalls = 0;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches?date=")) return { ok: true, status: 200, json: async () => bundle, text: async () => "" };
  if (u.includes("fotmob.com/api/data/matchDetails?matchId=")) return { ok: true, status: 200, json: async () => details, text: async () => "" };
  if (u === "https://example.invalid/ap") { apCalls++; return { ok: false, status: 502, json: async () => ({}), text: async () => "" }; }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
};

// ---------- F1: watchdog block lands under the fixture's scheduled day ----------
{
  resetGuardBuf();
  const env = makeEnv();
  const rec = { day: recDay, espnId: "esp123", home: "Real Madrid", away: "Barcelona", lg: "esp.1", ko: koISO };
  // lineupKoWatch reads mcday:<yesterday> + mcday:<today>; seed both so the
  // record is found whatever the wall clock is — the record's own day stays recDay.
  for (const d of [ymd(new Date(Date.now() - 86400000)), ymd(new Date())]) {
    env._store.set("mcday:" + d, JSON.stringify([rec]));
  }
  const out = await lineupKoWatch(env);
  ok("F1 alert fires for the midnight-boundary record", out.some((e) => e && e.watch === "alert" && e.espnId === "esp123"), JSON.stringify(out));
  ok("F1 lineup_no_ko_postponed logged", getGuardBuf().some((l) => l.what === "lineup_no_ko_postponed"));
  ok("F1 block IS visible under the scheduled day (tL.day = koDay)",
    (await isBlocked(env, { fmId: String(FM_ID), day: koDay })) === true);
  ok("F1 block is NOT under the stale seed day (rec.day)",
    (await isBlocked(env, { fmId: String(FM_ID), day: recDay })) === false);
  ok("F1 block key shape is day-scoped fmId", env._store.has(truthBlockKeyFm(String(FM_ID), koDay)));
}

// ---------- F2: refused AP webhook refunds the AP counter ----------
{
  const env = makeEnv({ AP_WEBHOOK: "https://example.invalid/ap", AP_OVERFLOW: "true", MONTHLY_CAP: "480" });
  const mon = "count:" + new Date().toISOString().slice(0, 7);
  const apk = "apcount:" + new Date().toISOString().slice(0, 7);
  env._store.set(mon, "480"); // monthly cap reached -> AP overflow path is taken
  const res = await koPublish(env, "🔔 انطلاق المباراة: اختبار", "", false,
    { id: "esp123", home: "Real Madrid", away: "Barcelona", date: koISO }, "ko", "detector");
  ok("F2 refused AP webhook returns ap_failed", res && res.via === "ap_failed", JSON.stringify(res));
  ok("F2 AP webhook was actually attempted", apCalls === 1, "apCalls=" + apCalls);
  ok("F2 apcount refunded to 0 after the refusal (no quota burned)",
    env._store.get(apk) === "0", "apcount=" + JSON.stringify(env._store.get(apk)));
}

// ---------- source pins ----------
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
ok("S1 watchdog passes the truth day to truthBlockWrite", src.includes("day: tL.day || koDay"));
ok("S2 no rec.day block write remains in the watchdog", !src.includes("day: rec.day, reason: tL.state"));
ok("S3 ap_failed refunds apcount (via refundMonthly — the ONE refund path, worker.js:21, Q-004 G3-F04; koPublish :9889)", src.includes('if (!apRes.accepted) { await refundMonthly(env, apk); return { via: "ap_failed" }; }'));

console.log(`\nperfile-p85: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
