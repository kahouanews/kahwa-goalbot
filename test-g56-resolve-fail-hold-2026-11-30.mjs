// test-g56-resolve-fail-hold-2026-11-30.mjs — L5892 unguarded resolve() (g56).
//
// Defect (proven live on head eb7ff1b, worker.js L5846–5939): the per-item
// `ar = tagify(await resolve(ar, env))` at L5892 sat outside ANY try block
// (AST-verified: zero enclosing trys; the identical call at L8898 IS guarded
// with a resolve_fail skip). A name-cache KV failure inside resolveNames
// (unguarded `await env.STATE.get(ck(tn))` for a p4: key) threw out of
// run__0 — run() has try/finally but no catch — and killed the WHOLE tick:
// later actors were never fetched, the high-water mark write never ran.
// Trigger: any item whose caption carries an unmapped team/player
// ({{T:/{{P: placeholder) while the name cache is unreadable (raw/unwrapped
// env — no QUOTA / STORE_DO=false, the shape wrapState explicitly supports).
//
// Fix: wrap L5892 in try/catch — guardLog "resolve_fail", blockedAny=true,
// continue (hold the item; the v78 rule keeps the high-water mark behind
// it so the next tick retries it). Never post the unresolved caption.
//
// 2026-11-30 (followup-e2): the resolve_fail expectation below is STALE
// against main — gL1-R3 (PR #164, merged 18:35:11Z, AFTER this test was
// written) wrapped the KV p4-read inside resolveNames in try/catch (live
// L265), so resolve() no longer throws on the poison and the L5909 guard
// never fires. The poison item is instead held at its truth gate
// (truth_unknown, FotMob down in this harness) — same tick-safety outcome
// (run resolves, later actor fetched, mark held), different hold reason.
// The test now asserts the NEW hold path: NO resolve_fail line, and a
// truth_unknown line pinned to the poison item's actor (epl.goalbot.dev).
// The L5909 guard stays as defense-in-depth for any future unguarded
// await inside resolve(); it simply never fires on current live bytes.
//
// Tests: (1) poison red item (unknown player -> {{P: placeholder) with a
// p4:-only KV failure: run() must RESOLVE (not throw); (2) the later
// actor's feed must still be fetched (tick continued); (3) the epl mark
// must NOT advance (item held); (4) NO resolve_fail guard line is logged
// (resolve() no longer throws) AND the poison item is held at its truth
// gate (truth_unknown for epl.goalbot.dev).
// Run: node test-g56-resolve-fail-hold-2026-11-30.mjs
import { run, toArabic, guardFlush } from "./worker.js";

let pass = 0, fail = 0;
const check = (n, c, e = "") => { console.log((c ? "PASS" : "FAIL") + " — " + n + (c ? "" : " " + e)); c ? pass++ : fail++; };

const now = Date.now();
const lastAt = new Date(now - 3600e3).toISOString();   // high-water mark: 60 min ago
const freshAt = new Date(now - 300e3).toISOString();  // item indexed 5 min ago

const POISON = "🟥 Red Card 67' — ZZZ Unknown Player (Real Madrid). Real Madrid 1–0 Barcelona. La Liga";
const BENIGN = "🟥 Red Card 67' — Cristiano Ronaldo (Real Madrid). Real Madrid 1–0 Barcelona. La Liga";

check("poison caption carries an unmapped-player placeholder", /{{[TP]:/.test(toArabic(POISON, "epl.goalbot.dev") || ""));
check("benign caption carries no placeholder", !/{{[TP]:/.test(toArabic(BENIGN, "laliga.goalbot.dev") || ""));

const feedFor = {
  "epl.goalbot.dev": [{ post: { uri: "at://x/p1", author: { handle: "epl.goalbot.dev" }, indexedAt: freshAt, record: { text: POISON } } }],
  "laliga.goalbot.dev": [{ post: { uri: "at://x/p2", author: { handle: "laliga.goalbot.dev" }, indexedAt: freshAt, record: { text: BENIGN } } }],
};
const fetchedActors = new Set();
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  const m = u.match(/getAuthorFeed\?actor=([^&]+)/);
  if (m) {
    const actor = decodeURIComponent(m[1]);
    fetchedActors.add(actor);
    return { ok: true, status: 200, json: async () => ({ feed: feedFor[actor] || [] }) };
  }
  return { ok: false, status: 404, json: async () => ({}) }; // FotMob/ESPN/Wiki: down
};

const store = new Map();
store.set("last:epl.goalbot.dev", lastAt);
store.set("last:laliga.goalbot.dev", lastAt);
const STATE = {
  get: async (k) => {
    if (typeof k === "string" && (k.startsWith("p4:") || k.startsWith("p4i:"))) throw new Error("kv down (simulated p4 read)");
    return store.has(k) ? store.get(k) : null;
  },
  put: async (k, v) => { store.set(k, String(v)); },
  putBatched: async (k, v) => { store.set(k, String(v)); },
  delete: async (k) => { store.delete(k); },
};
STATE.raw = STATE;
const env = { KV_BUDGET: "false", BUFFER_ON: "true", DAILY_CAP: "200", ENABLED: "true", ENABLED2: "true", STATE };

let threw = null, out = null;
try { out = await run(env, false); } catch (e) { threw = e; }
globalThis.fetch = realFetch;

check("run() resolves despite the name-cache KV failure (no tick kill)", !threw, threw ? String(threw && threw.message || threw) : "");
check("later actor (laliga) feed still fetched — tick continued", fetchedActors.has("laliga.goalbot.dev"));
check("epl high-water mark NOT advanced (poison item held for retry)", store.get("last:epl.goalbot.dev") === lastAt);
await guardFlush(env);
const gl = JSON.parse(store.get("guard:log") || "[]");
check("no resolve_fail guard line — resolve() no longer throws (gL1-R3, PR #164)", !gl.some((l) => l.what === "resolve_fail"), JSON.stringify(gl.map((l) => l.what)));
check("poison item held at its truth gate (truth_unknown for epl.goalbot.dev)", gl.some((l) => l.what === "truth_unknown" && (l.issues || []).includes("epl.goalbot.dev")), JSON.stringify(gl));
check("benign item reached its own gate (truth_unknown with FotMob down)", gl.some((l) => l.what === "truth_unknown"), JSON.stringify(gl.map((l) => l.what)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
