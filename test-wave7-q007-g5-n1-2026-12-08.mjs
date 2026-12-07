// test-wave7-q007-g5-n1-2026-12-08.mjs — Wave 7 Round 2 Q-007 (G5-N1):
// `t2RoundAlbum` hist/snap writes were STILL unguarded after send2 / after
// queue — the exact F5 hole, missed by the fix round.
//   - emerald branch: bare JSON.parse after send2Ok(albRes) passed.
//   - markHistSnap (held/queued path after albQueue; direct path after a
//     successful publishAlbum): bare JSON.parse, no try/catch.
//   - caller table2Tick is try/finally only, no catch — a throw aborted the
//     whole tick, skipped the dayKey seal AND the t2Unclaim (a throw is
//     neither true nor false), and the t2pub: claim stayed held for its
//     30-day TTL, so the round table could never re-post for 30 days even
//     though it had already gone out.
// Fix (radical — eliminate the pattern, not a third copy-paste): ONE shared
// helper markT2HistSnap(env, C, T, kind, album, now), used by t2Publish
// (emerald + legacy, replacing the F5 guards with the same behaviour plus
// repair), the t2RoundAlbum emerald branch (album 0) and markHistSnap
// (album 1). The helper NEVER throws:
//   - corrupt history value (parse fails / not an array): logged
//     (t2_hist_fail) and REPAIRED in place (fresh [] + the new entry — the
//     read side, G5-F6, already treats a corrupt history as empty, so the
//     repair loses nothing the tick had not already lost, and it stops the
//     300-day repeat-abort the tolerate-only F5 shape would leave behind).
//   - failed history READ (get throws): logged, NOTHING is written — the
//     stored history may be perfectly good, and repairing here would
//     overwrite good history with a single entry.
//   - failing put (throw, or wrapState's false — cf. Q-002: a live put
//     never throws, it returns false): logged, the post stands — the claim,
//     not the mark, is the dedupe guard. t2hist is written before t2snap
//     (the history is what the same-sig/prov-done guards read; a
//     half-written mark is acceptable).
//   - dry behaviour unchanged: callers keep their !dry guards.
// Every section below must FAIL on unpatched main 019cc02e and PASS fixed.
// No live network: global fetch is stubbed to throw.
// Run: node test-wave7-q007-g5-n1-2026-12-08.mjs
import { markT2HistSnap, t2Publish, getGuardBuf, resetGuardBuf } from "./worker.js";

globalThis.fetch = async () => { throw new Error("no network in test"); };

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

const C = { lg: "eng.1", ar: "الدوري الإنجليزي" };
const T = (sig = "sig-1") => ({
  n: 13, sig, psig: "psig-1",
  rows: [
    { id: "t1", P: 30, ar: "ليفربول" },
    { id: "t2", P: 28, ar: "أرسنال" },
  ],
});
const NOW = 1796000000000;

function makeState(seed = {}, faults = {}) {
  const m = new Map(Object.entries(seed));
  return {
    _map: m,
    async get(k) { if (faults.throwOnGet && faults.throwOnGet.has(k)) throw new Error("get boom"); return m.has(k) ? m.get(k) : null; },
    async put(k, v) {
      if (faults.throwOnPut && faults.throwOnPut.has(k)) throw new Error("put boom");
      if (faults.falseOnPut && faults.falseOnPut.has(k)) return false;
      m.set(k, String(v)); return undefined; // plain-KV semantics: void on success
    },
    async delete(k) { m.delete(k); },
  };
}
const makeEnv = (state, extra = {}) => ({ STATE: state, ENABLED: "true", ENABLED2: "true", T2_NORENDER: true, ...extra });
const histFails = () => getGuardBuf().filter((l) => l.what === "t2_hist_fail");
const readHist = (st) => { const v = st._map.get("t2hist:eng.1"); return v === undefined ? undefined : JSON.parse(v); };
const readSnap = (st) => { const v = st._map.get("t2snap:eng.1"); return v === undefined ? undefined : JSON.parse(v); };

console.log("== Q-007 §1 — helper, corrupt history, emerald shape (album 0) ==");
{
  resetGuardBuf();
  const st = makeState({ "t2hist:eng.1": "{{corrupt" });
  let threw = null;
  try { await markT2HistSnap(makeEnv(st), C, T(), "round", 0, NOW); } catch (e) { threw = e; }
  check("corrupt-hist-album0-no-throw", threw === null, threw);
  check("corrupt-hist-album0-logged-once", histFails().length === 1 && histFails()[0].text.includes("corrupt history repaired"), JSON.stringify(histFails()));
  const h = readHist(st);
  check("corrupt-hist-album0-repaired", Array.isArray(h) && h.length === 1 && h[0].sig === "sig-1" && h[0].album === 0 && h[0].n === 13, JSON.stringify(h));
  check("corrupt-hist-album0-snap-written", JSON.stringify(readSnap(st)) === JSON.stringify({ t1: 30, t2: 28 }), JSON.stringify(readSnap(st)));
}

console.log("== Q-007 §2 — helper, corrupt history, markHistSnap shape (album 1) ==");
{
  resetGuardBuf();
  const st = makeState({ "t2hist:eng.1": "not json at all" });
  let threw = null;
  try { await markT2HistSnap(makeEnv(st), C, T("sig-2"), "round", 1, NOW); } catch (e) { threw = e; }
  check("corrupt-hist-album1-no-throw", threw === null, threw);
  check("corrupt-hist-album1-logged", histFails().length === 1, JSON.stringify(histFails()));
  const h = readHist(st);
  check("corrupt-hist-album1-repaired", Array.isArray(h) && h.length === 1 && h[0].sig === "sig-2" && h[0].album === 1, JSON.stringify(h));
}

console.log("== Q-007 §3 — helper, corrupt history, plain-table shape (no album field) ==");
{
  resetGuardBuf();
  const st = makeState({ "t2hist:eng.1": "[1,2" });
  await markT2HistSnap(makeEnv(st), C, T("sig-3"), "round", undefined, NOW);
  const h = readHist(st);
  check("corrupt-hist-plain-no-album-field", Array.isArray(h) && h.length === 1 && !("album" in h[0]) && h[0].sig === "sig-3", JSON.stringify(h));
  check("corrupt-hist-plain-logged", histFails().length === 1, JSON.stringify(histFails()));
}

console.log("== Q-007 §4 — helper, valid history: prepend + slice(0,12) + snap ==");
{
  resetGuardBuf();
  const old = Array.from({ length: 13 }, (_, i) => ({ t: 1000 + i, sig: "old-" + i, n: 1, kind: "round" }));
  const st = makeState({ "t2hist:eng.1": JSON.stringify(old) });
  await markT2HistSnap(makeEnv(st), C, T("sig-4"), "round", 1, NOW);
  const h = readHist(st);
  check("valid-hist-prepended", h[0].sig === "sig-4" && h[1].sig === "old-0", JSON.stringify(h.slice(0, 2)));
  check("valid-hist-sliced-12", h.length === 12 && h[11].sig === "old-10", "len=" + h.length);
  check("valid-hist-no-fail-log", histFails().length === 0, JSON.stringify(histFails()));
  check("valid-hist-snap", JSON.stringify(readSnap(st)) === JSON.stringify({ t1: 30, t2: 28 }), JSON.stringify(readSnap(st)));
}

console.log("== Q-007 §5 — helper, snap put throws: no throw, hist still written ==");
{
  resetGuardBuf();
  const st = makeState({}, { throwOnPut: new Set(["t2snap:eng.1"]) });
  let threw = null;
  try { await markT2HistSnap(makeEnv(st), C, T("sig-5"), "round", 0, NOW); } catch (e) { threw = e; }
  check("snap-put-throw-no-throw", threw === null, threw);
  check("snap-put-throw-logged", histFails().length === 1 && histFails()[0].text.includes("put boom"), JSON.stringify(histFails()));
  const h = readHist(st);
  check("snap-put-throw-hist-written-first", Array.isArray(h) && h[0].sig === "sig-5", JSON.stringify(h));
  check("snap-put-throw-snap-absent", readSnap(st) === undefined, JSON.stringify(readSnap(st)));
}

console.log("== Q-007 §6 — helper, hist put returns false (wrapState-style): no throw, snap not attempted ==");
{
  resetGuardBuf();
  const st = makeState({}, { falseOnPut: new Set(["t2hist:eng.1"]) });
  let threw = null;
  try { await markT2HistSnap(makeEnv(st), C, T("sig-6"), "round", 1, NOW); } catch (e) { threw = e; }
  check("hist-put-false-no-throw", threw === null, threw);
  check("hist-put-false-logged", histFails().length === 1 && histFails()[0].text.includes("put refused"), JSON.stringify(histFails()));
  check("hist-put-false-nothing-written", readHist(st) === undefined && readSnap(st) === undefined, "hist=" + JSON.stringify(readHist(st)));
}

console.log("== Q-007 §7 — helper, hist put throws: no throw, snap not attempted ==");
{
  resetGuardBuf();
  const st = makeState({}, { throwOnPut: new Set(["t2hist:eng.1"]) });
  let threw = null;
  try { await markT2HistSnap(makeEnv(st), C, T("sig-7"), "round", 0, NOW); } catch (e) { threw = e; }
  check("hist-put-throw-no-throw", threw === null, threw);
  check("hist-put-throw-logged", histFails().length === 1, JSON.stringify(histFails()));
  check("hist-put-throw-nothing-written", readHist(st) === undefined && readSnap(st) === undefined, "hist=" + JSON.stringify(readHist(st)));
}

console.log("== Q-007 §8 — helper, history parses but is not an array: repaired ==");
{
  resetGuardBuf();
  const st = makeState({ "t2hist:eng.1": "{\"sig\":\"x\"}" });
  await markT2HistSnap(makeEnv(st), C, T("sig-8"), "round", 1, NOW);
  const h = readHist(st);
  check("non-array-hist-repaired", Array.isArray(h) && h.length === 1 && h[0].sig === "sig-8", JSON.stringify(h));
  check("non-array-hist-logged", histFails().length === 1 && histFails()[0].text.includes("not an array"), JSON.stringify(histFails()));
}

console.log("== Q-007 §9 — helper, history READ throws: logged, NOTHING written (good history preserved) ==");
{
  resetGuardBuf();
  const st = makeState({ "t2hist:eng.1": JSON.stringify([{ t: 1, sig: "good", n: 1, kind: "round" }]) }, { throwOnGet: new Set(["t2hist:eng.1"]) });
  let threw = null;
  try { await markT2HistSnap(makeEnv(st), C, T("sig-9"), "round", 0, NOW); } catch (e) { threw = e; }
  check("read-throw-no-throw", threw === null, threw);
  check("read-throw-logged", histFails().length === 1 && histFails()[0].text.includes("read failed"), JSON.stringify(histFails()));
  check("read-throw-history-preserved", st._map.get("t2hist:eng.1") === JSON.stringify([{ t: 1, sig: "good", n: 1, kind: "round" }]), st._map.get("t2hist:eng.1"));
  check("read-throw-snap-absent", readSnap(st) === undefined, JSON.stringify(readSnap(st)));
}

console.log("== Q-007 §10 — t2Publish emerald sim path, corrupt history: returns true, repaired ==");
{
  resetGuardBuf();
  const st = makeState({ "t2hist:eng.1": "{{corrupt" });
  const out = [];
  let ret = null, threw = null;
  try { ret = await t2Publish(makeEnv(st), C, T("sig-10"), "round", true, out, "test", true, NOW); } catch (e) { threw = e; }
  check("publish-emerald-corrupt-returns-true", ret === true && threw === null, "ret=" + ret + " threw=" + threw);
  check("publish-emerald-corrupt-logged", histFails().length === 1, JSON.stringify(histFails()));
  const h = readHist(st);
  check("publish-emerald-corrupt-repaired", Array.isArray(h) && h[0].sig === "sig-10" && !("album" in h[0]), JSON.stringify(h));
  check("publish-emerald-corrupt-snap", JSON.stringify(readSnap(st)) === JSON.stringify({ t1: 30, t2: 28 }), JSON.stringify(readSnap(st)));
}

console.log("== Q-007 §11 — t2Publish legacy sim path, corrupt history: returns true, repaired ==");
{
  resetGuardBuf();
  const st = makeState({ "t2hist:eng.1": "garbage{" });
  const out = [];
  let ret = null, threw = null;
  try { ret = await t2Publish(makeEnv(st, { CARD_TEMPLATE: "legacy" }), C, T("sig-11"), "round", true, out, "test", true, NOW); } catch (e) { threw = e; }
  check("publish-legacy-corrupt-returns-true", ret === true && threw === null, "ret=" + ret + " threw=" + threw);
  check("publish-legacy-corrupt-logged", histFails().length === 1, JSON.stringify(histFails()));
  const h = readHist(st);
  check("publish-legacy-corrupt-repaired", Array.isArray(h) && h[0].sig === "sig-11" && !("album" in h[0]), JSON.stringify(h));
}

console.log("== Q-007 §12 — t2Publish emerald sim path, snap put throws: returns true, hist written ==");
{
  resetGuardBuf();
  const st = makeState({}, { throwOnPut: new Set(["t2snap:eng.1"]) });
  const out = [];
  let ret = null, threw = null;
  try { ret = await t2Publish(makeEnv(st), C, T("sig-12"), "round", true, out, "test", true, NOW); } catch (e) { threw = e; }
  check("publish-emerald-snapfail-returns-true", ret === true && threw === null, "ret=" + ret + " threw=" + threw);
  check("publish-emerald-snapfail-logged", histFails().length === 1, JSON.stringify(histFails()));
  const h = readHist(st);
  check("publish-emerald-snapfail-hist-written", Array.isArray(h) && h[0].sig === "sig-12", JSON.stringify(h));
}

console.log("== Q-007 §13 — t2Publish legacy sim path, valid history: happy path unchanged ==");
{
  resetGuardBuf();
  const st = makeState({ "t2hist:eng.1": JSON.stringify([{ t: 1, sig: "old", n: 12, kind: "round" }]) });
  const out = [];
  const ret = await t2Publish(makeEnv(st, { CARD_TEMPLATE: "legacy" }), C, T("sig-13"), "round", true, out, "test", true, NOW);
  check("publish-legacy-valid-returns-true", ret === true, "ret=" + ret);
  check("publish-legacy-valid-no-fail-log", histFails().length === 0, JSON.stringify(histFails()));
  const h = readHist(st);
  check("publish-legacy-valid-prepended", h[0].sig === "sig-13" && h[1].sig === "old", JSON.stringify(h));
}

console.log("== Q-007 §14 — dry without sim: no STATE writes at all (helper not called) ==");
{
  resetGuardBuf();
  const st = makeState({ "t2hist:eng.1": "{{corrupt" });
  const out = [];
  const ret = await t2Publish(makeEnv(st), C, T("sig-14"), "round", true, out, "test", false, NOW);
  check("dry-no-sim-returns-true", ret === true, "ret=" + ret);
  check("dry-no-sim-history-untouched", st._map.get("t2hist:eng.1") === "{{corrupt", st._map.get("t2hist:eng.1"));
  check("dry-no-sim-no-snap", readSnap(st) === undefined, JSON.stringify(readSnap(st)));
  check("dry-no-sim-no-fail-log", histFails().length === 0, JSON.stringify(histFails()));
}

console.log(`\nQ-007: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
