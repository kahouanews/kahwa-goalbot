// test-perfile-g99-truth-throw-2026-11-30.mjs — per-file fix g99 (worker.js L10351)
// F1: mustCoverTick called fixtureTruthDecide(det, ...) UNGUARDED. The decide
// is pure, but its live branch reads the clock via fmClock, whose event
// fallback iterates det.content.matchFacts.events.events:
//   for (const e of (det?.content?.matchFacts?.events?.events || [])) ...
// A truncated/corrupt FotMob matchDetails payload (fmDetails returns raw
// r.json(), no shape check) can carry a non-iterable events value (plain
// object / number) and throw TypeError out of fmClock -> decide -> the tick.
// The scheduled chain only catches at tick level (L13900), so one malformed
// live det lost the WHOLE tick's must-cover coverage (every remaining record
// got no goals/FT that tick). Node-proven on verbatim live bytes (a0d04e03)
// in work/g99/proof-g99.mjs: fixtureTruthDecide throws, mustCoverTick rejects.
// Fix: guard the decide call; on throw, hold the record visibly (guard log +
// out entry kind "gate", skip "truth_undecidable") and continue — the next
// tick re-sweeps it. Run: node test-perfile-g99-truth-throw-2026-11-30.mjs
// (exit 1 on any FAIL)
import { mustCoverTick, fixtureTruthDecide } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const today = ymd(new Date());

// Malformed-but-plausible det: LIVE match, no liveTime (fmClock takes the
// event fallback), events.events a plain object instead of an array.
const MALFORMED_LIVE_DET = {
  header: {
    status: { utcTime: "2026-11-30T19:00:00.000Z", started: true, finished: false, cancelled: false },
    teams: [{ name: "Ural", score: 1 }, { name: "Arsenal Tula", score: 0 }],
  },
  content: { matchFacts: { events: { events: { 0: { time: 10, type: "Goal" } } } } },
};
// Well-formed finished det for the second record (Ural/Arsenal Tula are not
// AlgBig7, so the alg gate at L10415 fires with skip "algeria").
const FINISHED_DET = {
  header: {
    status: { utcTime: "2026-11-30T19:00:00.000Z", started: true, finished: true, cancelled: false },
    teams: [{ name: "Ural", score: 2 }, { name: "Arsenal Tula", score: 1 }],
  },
  content: { matchFacts: { events: { events: [] } } },
};

const store = new Map();
store.set(`mcday:${today}`, JSON.stringify([
  { fmId: "1111111", lg: "rus.1", espnId: "fm1111111" },
  { fmId: "2222222", lg: "alg", espnId: "fm2222222" },
]));
const env = {
  STATE: {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    putBatched: async (k, v) => { store.set(k, v); },
  },
};
const realFetch = globalThis.fetch;
const seenUrls = [];
globalThis.fetch = async (url) => {
  seenUrls.push(String(url));
  if (String(url).includes("matchDetails?matchId=1111111")) {
    return { ok: true, status: 200, json: async () => MALFORMED_LIVE_DET };
  }
  if (String(url).includes("matchDetails?matchId=2222222")) {
    return { ok: true, status: 200, json: async () => FINISHED_DET };
  }
  return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
};

let threw = null, out = null;
try { out = await mustCoverTick(env, true); } catch (e) { threw = e; }
globalThis.fetch = realFetch;

ok("G99-1 mustCoverTick resolves (does not reject) on a malformed live det", !threw && Array.isArray(out), "threw=" + String(threw));
const gate1 = (out || []).find((o) => o.fmId === "1111111");
ok("G99-2 malformed record is held visibly as a gate entry", !!gate1 && gate1.kind === "gate" && gate1.skip === "truth_undecidable", JSON.stringify(gate1));
const gate2 = (out || []).find((o) => o.fmId === "2222222");
ok("G99-3 tick continues: next record still processed (algeria gate)", !!gate2 && gate2.kind === "gate" && gate2.skip === "algeria", JSON.stringify(gate2));
ok("G99-4 gate entries are in record order (malformed first, alg second)", (out || []).indexOf(gate1) < (out || []).indexOf(gate2) && (out || []).indexOf(gate1) >= 0, JSON.stringify(out));
ok("G99-5 no Facebook/publish URL was fetched (dry run)", !seenUrls.some((u) => /facebook|graph\.|send2|publish/i.test(u)), seenUrls.join(" | ").slice(0, 300));
// The underlying hazard still lives in the pure decide (the guard is at the
// mustCoverTick call site, by design): document it so a future refactor that
// removes the guard fails loudly here first.
let decideThrew = null;
try { fixtureTruthDecide(MALFORMED_LIVE_DET, { home: "Ural", away: "Arsenal Tula", league: "First League" }, Date.now()); } catch (e) { decideThrew = e; }
ok("G99-6 pure fixtureTruthDecide still throws on the malformed shape (guard is at the call site)", decideThrew instanceof TypeError, String(decideThrew));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
