// Contract tests — CONTRACT.md §14 step 4 (OPEN-15/16/17) + §6.1/§6.3.
// Clauses covered: C-PUB-01 (amended), C-PUB-11, C-PUB-12, C-PUB-13, C-PUB-14, C-PUB-15.
// Evidence: extraction from worker.js at live main 01f5f14b
// (item4-outcome-sites.json + item4-all-occurrences.json in the §14 record).
// Run: node contract/test-contract-pub-outcomes-2026-12-10.mjs (repo root).
import { bufferPost, claimOnce } from "../worker.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const src = readFileSync(join(ROOT, "worker.js"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + String(extra).slice(0, 300)));
  cond ? pass++ : fail++;
};
const TEXT = "⚽ هدف!\n\n🔸 النصر: 2\n🔸 الهلال: 0";
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const st = new Map();
  async function handle(b) {
    if (b.op === "kc_claim") { const e = st.get("kc:" + b.k); if (e && (!e.e || e.e > Date.now())) return { ok: false, v: e.v }; st.set("kc:" + b.k, { v: String(b.v || "1"), e: Date.now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || [])) { const e = st.get("kc:" + k); if (e && (!e.e || e.e > Date.now())) m[k] = { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_del") { st.set("kc:" + b.k, { tomb: 1, e: Date.now() + 30 * 864e5 }); return { ok: true }; }
    return { ok: true };
  }
  const QUOTA = { idFromName: () => "page", get: () => ({ fetch: async (_u, o) => ({ json: async () => handle(JSON.parse(o.body)) }) }) };
  return { STATE, QUOTA, ENABLED: "true", ENABLED2: "true", BUFFER_ON: "true", BUFFER_KEY: "test", BUFFER_ORG_ID: "x", BUFFER_DAILY: "230", ...vars, _store: store };
}

// ---- C-PUB-01 (amended 11 Dec 2026): 10 returned outcomes incl. make_failed; "guard" never returned ----
{
  const returned = ["ap_failed", "budget", "disabled", "dup", "dup_block", "guard_block", "make_cap", "make_failed", "plan_block", "quota_skip"];
  for (const o of returned) {
    const asReturn = new RegExp(`return\\s+["']${o}["']`).test(src);
    const asVia = src.includes(`via: "${o}"`) || src.includes(`via:"${o}"`);
    const asWhy = src.includes(`why: "${o}"`);
    ok(`C-PUB-01 ${o} is a returned outcome (return/via/why)`, asReturn || asVia || asWhy, o);
  }
  const guardReturned = /return\s+["']guard["']/.test(src) || src.includes('via: "guard"') || src.includes('why: "guard"');
  ok("C-PUB-01 guard is never a returned outcome", !guardReturned);
  ok("C-PUB-01 guard appears only in guard-log internals", src.includes('issues: ["guard"]') || src.includes('"guard_overflow"'));
}

// ---- C-PUB-11: bufferPost pre-chain returns ----
ok("C-PUB-11 plan_block is the unplanned-story return", /if \(fbType === "story" && !\(opts && opts\.planned\)\)[\s\S]{0,200}return "plan_block";/.test(src));
ok("C-PUB-11 guard_block follows the guard", /if \(g\.block\) \{ await guardLog\(env, "blocked", text,/.test(src) && src.includes('return "guard_block";'));
ok("C-PUB-11 dup_block follows the pub: claim", src.includes('return "dup_block";') && src.includes('await guardLog(env, "dup_publish", text, [fbType])'));
ok("C-PUB-11 quota_skip follows publishGate", /if \(!g\.type\) return "quota_skip";/.test(src));
{
  const env = makeEnv();
  ok("C-PUB-11 unplanned story returns plan_block", (await bufferPost(env, TEXT, "", "", "story", {})) === "plan_block");
  const env2 = makeEnv();
  ok("C-PUB-11 pre-claimed dedupKey returns dup_block", (await claimOnce(env2, "pub:mykey", 3600)) === true && (await bufferPost(env2, TEXT, "", "", "post", { dedupKey: "mykey" })) === "dup_block");
}

// ---- C-PUB-12: chain order + only "budget" short-circuits ----
ok("C-PUB-12 story chain is zernio then buffer", src.includes('? [["zernio", zernioPost], ["buffer", bufferPost0]]'));
ok("C-PUB-12 post chain is buffer, zernio, woop, hermoso, shapeless", src.includes(': [["buffer", bufferPost0], ["zernio", zernioPost], ["woop", woopPost], ["hermoso", hermosoPost], ["shapeless", shapelessPost]]'));
ok("C-PUB-12 only budget breaks the chain", /if \(r === "budget"\) \{ ok = "budget"; break; \}/.test(src));
ok("C-PUB-12 finally releases pubK on non-publish", /finally \{ if \(!published && pubK\) await unclaim\(env, pubK\)/.test(src));
{
  const env = makeEnv();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Too many subrequests by single Worker invocation"); };
  ok("C-PUB-12 pre-send error returns budget (chain stopped)", (await bufferPost(env, TEXT, "", "", "post", {})) === "budget");
  globalThis.fetch = realFetch;
}

// ---- C-PUB-13: legs return budget on pre-send error ----
for (const [fn, pat] of [["woopPost", /return wBudget \? "budget" : ok;/], ["zernioPost", /return zBudget \? "budget" : ok;/], ["hermosoPost", /return hBudget \? "budget" : \(ok \? \{ ok: true/], ["shapelessPost", /return sBudget \? "budget" : \(ok \? \{ ok: true/], ["bufferPost0", /return bBudget \? "budget" : ok;/]]) {
  ok(`C-PUB-13 ${fn} returns budget on pre-send error`, pat.test(src), fn);
}
ok("C-PUB-13 foPost maps dup_block to dup (never retried)", src.includes('if (r === "dup_block")') && src.includes('return "dup";'));
ok("C-PUB-13 foPost maps guard_block to blocked (never retried)", src.includes('if (r === "guard_block")') && src.includes('return "blocked";'));
ok("C-PUB-13 foPost releases the fo: claim on failure", src.includes("await unclaim(env, ck); // nothing went out: release the fo claim so the next tick can retry inside MAX_AGE"));

// ---- C-PUB-14: ap_failed / make_cap / disabled are via-objects of the webhook legs ----
ok("C-PUB-14 ap_failed is koPublish via (AP webhook refused)", src.includes('if (!apRes.accepted) { await refundMonthly(env, apk); return { via: "ap_failed" }; }'));
ok("C-PUB-14 make_cap is koPublish via (monthly cap)", src.includes('if (n >= (parseInt(env.MONTHLY_CAP || "480") || 480)) return { via: "make_cap" };'));
ok("C-PUB-14 disabled is koPublish via (ENABLED false)", src.includes('if (env.ENABLED === "false") return { via: "disabled" };'));
ok("C-PUB-14 disabled is send2 why (ENABLED2 off)", src.includes('return { delivered: false, settled: true, why: "disabled" };'));
ok("C-PUB-14 make_cap is send2 why (count2 cap)", src.includes('return { delivered: false, settled: false, why: "make_cap" };'));

// ---- C-PUB-15: feed:ap_accepted / feed:make_accepted are the same legs' handoffs ----
ok("C-PUB-15 both handoffs go through makeAccept", /let apRes = \{ accepted: false, postId: null \}; try \{ apRes = await makeAccept\(env, env\.AP_WEBHOOK/.test(src) && /let mkRes = \{ accepted: false, postId: null \}; try \{ mkRes = await makeAccept\(env, env\.MAKE_WEBHOOK/.test(src));
ok("C-PUB-15 feed:ap_accepted is the handoff record", src.includes('via: "feed:ap_accepted"'));
ok("C-PUB-15 feed:make_accepted is the handoff record", src.includes('via: "feed:make_accepted"'));
ok("C-PUB-15 handoff keeps claims held (no re-fire)", src.includes("the KO claims stay held so it cannot re-fire"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
