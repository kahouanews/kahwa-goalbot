// Wave 6 P2 — G1: F3 verifyFtDecide null header score; F5 fetch timeouts.
// Run against pristine main 6136a11c: the F3 checks FAIL, the F5 checks FAIL.
// After the fix all PASS.
import * as W from "./worker.js";
const { verifyFtDecide, wdLabels, resolveNames, verifyEspnGoal, fmFetch } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}

// ---------- G1-F3: missing header score is unknown, not 0 ----------
{
  const det = {
    header: { status: { finished: true }, teams: [{ name: "AC Milan", score: null }, { name: "Inter", score: null }] },
    content: { matchFacts: { events: { events: [{ type: "Goal", time: 23, isHome: true, player: { name: "Leao" } }] } } },
  };
  const sc = { home: "AC Milan", away: "Inter", hs: 1, as: 0 };
  const r1 = verifyFtDecide(det, sc);
  check("G1-F3 null header + 1 goal event: 1-0 claim confirmed via events", r1.v === "confirmed" && r1.why === "C3-final-score", JSON.stringify(r1));
  const r0 = verifyFtDecide(det, { home: "AC Milan", away: "Inter", hs: 0, as: 0 });
  check("G1-F3 null header + 1 goal event: 0-0 claim contradicted (not invented)", r0.v === "contradicted" && r0.why === "P4-score-mismatch", JSON.stringify(r0));
  // Pin: numeric header scores still decide directly (no behaviour change).
  const detN = {
    header: { status: { finished: true }, teams: [{ name: "AC Milan", score: 1 }, { name: "Inter", score: 0 }] },
    content: { matchFacts: { events: { events: [{ type: "Goal", time: 23, isHome: true, player: { name: "Leao" } }] } } },
  };
  const rN = verifyFtDecide(detN, sc);
  check("G1-F3 pin: numeric header 1-0 still confirms", rN.v === "confirmed" && rN.why === "C3-final-score", JSON.stringify(rN));
  // Pin: one side missing still falls through to events (not a 0).
  const detHalf = {
    header: { status: { finished: true }, teams: [{ name: "AC Milan", score: 1 }, { name: "Inter", score: null }] },
    content: { matchFacts: { events: { events: [{ type: "Goal", time: 23, isHome: true, player: { name: "Leao" } }, { type: "Goal", time: 60, isHome: false, player: { name: "Thuram" } }] } } },
  };
  const rH = verifyFtDecide(detHalf, { home: "AC Milan", away: "Inter", hs: 1, as: 1 });
  check("G1-F3 half-null header: 1-1 claim confirmed via events (away 0 not invented)", rH.v === "confirmed", JSON.stringify(rH));
}

// ---------- G1-F5: every fetch in L1-3194 carries a timeout signal ----------
const realFetch = globalThis.fetch;
{
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), signal: init && init.signal ? "yes" : "no" });
    return { ok: true, json: async () => ({ entities: {} }) };
  };
  try { await wdLabels(["Q1"]); } catch {}
  check("G1-F5 wdLabels fetch carries a signal", seen.length > 0 && seen.every((s) => s.signal === "yes"), JSON.stringify(seen));
}
{
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), signal: init && init.signal ? "yes" : "no" });
    return { ok: true, json: async () => ({ query: { pages: [] } }) };
  };
  const env = makeEnv();
  try { await resolveNames(["TZhetysu Taldykorgan"], env, 1); } catch {}
  const wikiCalls = seen.filter((s) => /wikipedia|wikidata/.test(s.url));
  check("G1-F5 resolveNames wiki/wikidata fetches carry a signal", wikiCalls.length > 0 && wikiCalls.every((s) => s.signal === "yes"), JSON.stringify(seen));
}
{
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), signal: init && init.signal ? "yes" : "no" });
    return { ok: true, json: async () => ({ events: [] }) };
  };
  const env = makeEnv();
  try { await verifyEspnGoal(env, { league: "Premier League", home: "Arsenal", away: "Chelsea" }, "10", "Arsenal", "Saka"); } catch {}
  check("G1-F5 verifyEspnGoal scoreboard fetch carries a signal", seen.length > 0 && seen.every((s) => s.signal === "yes"), JSON.stringify(seen));
}
{
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), signal: init && init.signal ? "yes" : "no" });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  try { await fmFetch("https://example.com/x"); } catch {}
  check("G1-F5 fmFetch passthrough fetch carries a signal", seen.length > 0 && seen.every((s) => s.signal === "yes"), JSON.stringify(seen));
}
globalThis.fetch = realFetch;

console.log(`\nG1-P2: ${pass} pass / ${fail} fail`);
if (fail) process.exitCode = 1;
