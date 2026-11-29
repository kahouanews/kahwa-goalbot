// test-tick-koclaim-2026-11-28.mjs — tick_overlap PR 3: per-KO atomic claim +
// write state "in" ONLY after a verified post.
//
// Design (TICK-MSG3-COMPARISON.md §5, agreed by Opus 5.5 / Fable 5.2 / GPT-6.2):
//  - kickoffTick claims ko:claim:<date>:<id> FIRST (before koSharedKey) — the
//    flip-path guard. The loser skips as "dup_ko_claim" having claimed nothing.
//  - the pre-publish `d.next !== prev` state write skips "in" when d.fire is
//    true; state becomes "in" ONLY next to the ko:posted: write (verified post).
//  - on ANY publish failure the ko:claim: key is released with the other four
//    claims, so the next tick re-fires via the flip (prev still "pre").
//  - on make_accepted/ap_accepted the claim stays HELD (no code change —
//    pinned by source assertion that the accepted branch releases nothing).
//  - after a verified post the claim key is overwritten with a 24 h "posted"
//    dedupe (Fable's detail), next to the ko:posted: marker.
//
// Harness: source assertions on worker.js text + unit tests on the exported
// helpers (koClaimKey / koClaimTake / koClaimRelease / koClaimMarkPosted) and
// koDecide regression. A full kickoffTick integration test is NOT attempted:
// koPublish calls the real publish chain (bufferPost -> Make/FB) and cannot
// be stubbed cleanly; the helpers ARE the claim/release logic kickoffTick
// calls, so their take/release/markPosted semantics are tested directly.
// Mock env: same pattern as test-audit-e1-score-keys-2026-11-27.mjs
// (Map KV; KV_BUDGET "false" skips the KV-budget gate in claimOnce).
import { readFileSync } from "node:fs";
import {
  koClaimKey, koClaimTake, koClaimRelease, koClaimMarkPosted,
  koKey, koDecide, claimOnce, unclaim,
} from "./worker.js";

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

function makeEnv(vars = {}) {
  const store = new Map();
  const putOpts = {};
  const STATE = {
    get: async (k, _t) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, opts) => { store.set(k, String(v)); putOpts[k] = opts || null; },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, KV_BUDGET: "false", STATE, _store: store, _putOpts: putOpts };
}

// ---------- (A) source assertions: the change is where the spec says ----------
console.log("== A. source assertions ==");
{
  // A1: koClaimKey defined with the ko:claim: prefix, distinct from koKey's ko: state key.
  const m = src.match(/const koClaimKey = \(day, id\) => `ko:claim:\$\{day\}:\$\{id\}`;/);
  ok("A1 koClaimKey defined as ko:claim:<day>:<id>", !!m);
  ok("A2 koClaimKey prefix differs from koKey state prefix", src.includes("const koKey = (e) => `ko:${ymd(new Date(e.date))}:${e.id}`;") && !src.includes("const koClaimKey = (day, id) => `ko:${day}:${id}`;"));
  // A3: the pre-publish state write skips "in" when d.fire is true.
  const stateWrite = src.match(/if \(!dry && d\.next !== prev && !\(d\.fire && d\.next === "in"\)\)/);
  ok("A3 d.next!==prev write skips \"in\" when d.fire", !!stateWrite);
  // A4: ko:claim: is claimed FIRST — koClaimTake call sits before the koSharedKey claimOnce in kickoffTick.
  const takeIdx = src.indexOf("koClaimTake(env, ymd(new Date(e.date)), String(e.id))");
  const sharedIdx = src.indexOf("claimOnce(env, skDet, 6 * 3600");
  ok("A4 koClaimTake precedes the koSharedKey claim", takeIdx > 0 && sharedIdx > 0 && takeIdx < sharedIdx, `take=${takeIdx} shared=${sharedIdx}`);
  // A5: the dup_ko_claim loser path — capUndo + skip, releasing nothing (no unclaim on that line).
  const dupLine = src.split("\n").find((l) => l.includes('skip: "dup_ko_claim"'));
  ok("A5 loser skips as dup_ko_claim after capUndo, releasing nothing", !!dupLine && dupLine.includes("capUndo(env,") && !dupLine.includes("unclaim") && !dupLine.includes("koClaimRelease"));
  // A6: released in the publish-failure block (the line carrying the budget/guard_block failure list).
  const failLine = src.split("\n").find((l) => l.includes('res.via === "budget"') && l.includes("capUndo(env,"));
  ok("A6 failure block releases the ko:claim: key too", !!failLine && failLine.includes("koClaimRelease(env, ymd(new Date(e.date)), String(e.id))"));
  // A7: 24 h overwrite + deferred "in" write sit next to the ko:posted: marker write.
  const lines = src.split("\n");
  const postedIdx = lines.findIndex((l) => l.includes("koPostedKey(ymd(new Date(e.date)), String(e.id))") && l.includes("putBatched"));
  const markIdx = lines.findIndex((l) => l.includes("koClaimMarkPosted(env, ymd(new Date(e.date)), String(e.id))"));
  const inIdx = lines.findIndex((l, i) => i > postedIdx && l.includes('putBatched(key, "in"'));
  ok("A7 koClaimMarkPosted sits next to the ko:posted: write", postedIdx >= 0 && markIdx > 0 && Math.abs(markIdx - postedIdx) <= 3, `posted=${postedIdx} mark=${markIdx}`);
  ok("A8 deferred \"in\" write sits next to the ko:posted: write", postedIdx >= 0 && inIdx > 0 && Math.abs(inIdx - postedIdx) <= 3, `posted=${postedIdx} in=${inIdx}`);
  ok("A9 24 h TTL (86400) present in the mark-posted helper", src.includes("expirationTtl: 86400"));
  // A10: the new skip reason is surfaced by logTickSkips.
  const skipLine = src.split("\n").find((l) => l.startsWith("const TICK_SKIP_LOG"));
  ok("A10 \"dup_ko_claim\" in TICK_SKIP_LOG", !!skipLine && skipLine.includes('"dup_ko_claim"'));
  // A11: make_accepted/ap_accepted still HOLD the claims (that branch releases nothing).
  const accLine = src.split("\n").find((l) => l.includes('res.via === "make_accepted"'));
  ok("A11 accepted branch holds claims (no release)", !!accLine && !accLine.includes("unclaim") && !accLine.includes("koClaimRelease"));
  // A12: the claim order comment now names ko:claim: first.
  ok("A12 claim-order comment names ko:claim: first", src.includes("ko:claim:") && /ko:claim:.*koSharedKey.*koFmKey.*ev:.*ko:fire:/s.test(src.slice(src.indexOf("ONE canonical claim order"), src.indexOf("ONE canonical claim order") + 1200)));
}

// ---------- (B) koClaimKey format ----------
console.log("== B. koClaimKey format ==");
{
  ok("B1 koClaimKey(2026-11-28, 123) format", koClaimKey("2026-11-28", "123") === "ko:claim:2026-11-28:123", koClaimKey("2026-11-28", "123"));
  ok("B2 claim key != state key for the same match", koClaimKey("2026-11-28", "123") !== koKey({ date: "2026-11-28T20:00:00.000Z", id: 123 }), koKey({ date: "2026-11-28T20:00:00.000Z", id: 123 }));
  ok("B3 claim key != posted marker for the same match", koClaimKey("2026-11-28", "123") !== "ko:posted:2026-11-28:123");
}

// ---------- (C) koDecide regression (unchanged by PR 3) ----------
console.log("== C. koDecide regression ==");
{
  const now = Date.parse("2026-11-28T20:05:00.000Z");
  const ev = { home: "Real Madrid", away: "Barcelona", st: "in" };
  const flip = koDecide("pre", ev, now);
  ok("C1 flip pre->in still fires", flip.fire === true && flip.next === "in" && flip.why === "flip", JSON.stringify(flip));
  const ai = koDecide("in", ev, now);
  ok("C2 already_in unchanged", ai.fire === false && ai.next === "in" && ai.why === "already_in", JSON.stringify(ai));
  const fsi = koDecide(null, ev, now);
  ok("C3 first_seen_in unchanged", fsi.fire === false && fsi.next === "in" && fsi.why === "first_seen_in", JSON.stringify(fsi));
  const pre = koDecide("pre", { ...ev, st: "pre" }, now);
  ok("C4 pre stays pre", pre.fire === false && pre.next === "pre" && pre.why === "pre", JSON.stringify(pre));
  const dead = koDecide("pre", { ...ev, st: "post" }, now);
  ok("C5 post is terminal-ish (no fire)", dead.fire === false, JSON.stringify(dead));
}

// ---------- (D) helper semantics on a fake env ----------
// NOTE: CLAIM_MEM is module-level, so every sub-case uses a DISTINCT day/id
// (and releases at the end) to avoid cross-case pollution.
console.log("== D. koClaimTake / koClaimRelease / koClaimMarkPosted ==");
{
  // D1: first take wins, second take loses (atomicity), value is "espn".
  const env = makeEnv();
  const t1 = await koClaimTake(env, "2026-11-28", "9001");
  const t2 = await koClaimTake(env, "2026-11-28", "9001");
  ok("D1 first take wins", t1 === true);
  ok("D2 second take loses (same KO)", t2 === false);
  ok("D3 claim value is \"espn\"", env._store.get("ko:claim:2026-11-28:9001") === "espn");
  // D4: release (the publish-failure path) frees the key — next take wins again.
  await koClaimRelease(env, "2026-11-28", "9001");
  ok("D4 released key is gone from the store", env._store.get("ko:claim:2026-11-28:9001") == null);
  const t3 = await koClaimTake(env, "2026-11-28", "9001");
  ok("D5 take after release wins again", t3 === true);
  await koClaimRelease(env, "2026-11-28", "9001");
  // D6: a different KO id is an independent claim (no cross-match blocking).
  const env2 = makeEnv();
  const a = await koClaimTake(env2, "2026-11-28", "9002");
  const b = await koClaimTake(env2, "2026-11-28", "9003");
  ok("D6 different KO ids claim independently", a === true && b === true);
  await koClaimRelease(env2, "2026-11-28", "9002");
  await koClaimRelease(env2, "2026-11-28", "9003");
  // D7: markPosted overwrites the held claim with "posted" + 24 h TTL.
  const env3 = makeEnv();
  await koClaimTake(env3, "2026-11-28", "9004");
  await koClaimMarkPosted(env3, "2026-11-28", "9004");
  ok("D7 markPosted value is \"posted\"", env3._store.get("ko:claim:2026-11-28:9004") === "posted");
  ok("D8 markPosted TTL is 86400", env3._putOpts["ko:claim:2026-11-28:9004"] && env3._putOpts["ko:claim:2026-11-28:9004"].expirationTtl === 86400, JSON.stringify(env3._putOpts["ko:claim:2026-11-28:9004"]));
  // D9: after markPosted the key still blocks a fresh take (24 h dedupe holds).
  const t4 = await koClaimTake(env3, "2026-11-28", "9004");
  ok("D9 take after markPosted still loses (dedupe)", t4 === false);
  await koClaimRelease(env3, "2026-11-28", "9004");
  // D10: claimOnce directly on the claim key agrees with the helper (same key, same TTL family).
  const env4 = makeEnv();
  const c1 = await claimOnce(env4, koClaimKey("2026-11-28", "9005"), 90, "espn");
  const c2 = await koClaimTake(env4, "2026-11-28", "9005");
  ok("D10 helper take loses against a direct claimOnce on the same key", c1 === true && c2 === false);
  await unclaim(env4, koClaimKey("2026-11-28", "9005"));
}

console.log(`\nRESULT pass=${pass} fail=${fail}`);
if (fail) process.exit(1);
