// Contract static tests — CONTRACT.md §14 step 1 (OPEN-00) + §1.1.
// Clauses covered: C-WKR-01, C-WKR-02, C-WKR-03, C-WKR-04, C-WKR-05.
// The evidence is the re-extraction of kahwa-worker worker.js at exactly
// 785a5895 (contract/worker-785a5895-evidence.json); the test pins the
// extraction's counts and identifiers, so a later re-extraction that
// disagrees fails here instead of silently drifting the contract.
// Pinned to kahwa-worker main 785a589518ac8a8ec3839480f5e060153f5e8633 (29 Nov 2026).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DIR = dirname(fileURLToPath(import.meta.url));
const ev = JSON.parse(readFileSync(join(DIR, "worker-785a5895-evidence.json"), "utf8"));
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + extra));
  cond ? pass++ : fail++;
};
const eqSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

// ---- C-WKR-01: no D1 surface at 785a5895 ----
ok("C-WKR-01 env.DB refs 0", ev.d1.env_DB_refs === 0, String(ev.d1.env_DB_refs));
ok("C-WKR-01 D1 helper calls 0", ev.d1.d1_helper_calls === 0, String(ev.d1.d1_helper_calls));
ok("C-WKR-01 CREATE TABLE 0", ev.d1.create_table === 0, String(ev.d1.create_table));
ok("C-WKR-01 INSERT INTO 0", ev.d1.insert_into === 0, String(ev.d1.insert_into));
ok("C-WKR-01 d1: no binding 0", ev.d1.d1_no_binding_occurrences === 0, String(ev.d1.d1_no_binding_occurrences));

// ---- C-WKR-02: disjoint stores ----
ok("C-WKR-02 goalbot STATE KV id", ev.stores_disjoint.goalbot_state_kv === "1862b6ee99234e2b961bf6090677069c");
ok("C-WKR-02 worker KAHWA_STATE KV id differs", ev.stores_disjoint.worker_kahwa_state_kv === "a9a763a617024e37816560b52c31e12a");
ok("C-WKR-02 worker wrangler has no D1 binding", ev.wrangler_toml.has_d1_databases === false);
ok("C-WKR-02 worker wrangler has no DO binding", ev.wrangler_toml.has_durable_objects === false);
ok("C-WKR-02 worker KV id is the wrangler KV id", eqSet(new Set(ev.wrangler_toml.kv_ids), new Set([ev.stores_disjoint.worker_kahwa_state_kv])));

// ---- C-WKR-03: no DO ops; KV claim functions with line numbers ----
ok("C-WKR-03 op literals 0", ev.do.op_literals === 0, String(ev.do.op_literals));
ok("C-WKR-03 kc_ names 0", ev.do.kc_names === 0, String(ev.do.kc_names));
ok("C-WKR-03 sp_ names 0", ev.do.sp_names === 0, String(ev.do.sp_names));
ok("C-WKR-03 budgetClaim line", ev.claims.budgetClaim === 6829, String(ev.claims.budgetClaim));
ok("C-WKR-03 budgetRefund line", ev.claims.budgetRefund === 6835, String(ev.claims.budgetRefund));
ok("C-WKR-03 claimBreakingEvent line", ev.claims.claimBreakingEvent === 9254, String(ev.claims.claimBreakingEvent));
ok("C-WKR-03 claimStoryEvent line", ev.claims.claimStoryEvent === 9724, String(ev.claims.claimStoryEvent));
ok("C-WKR-03 claimOnce defs 0", ev.claims.claimOnce_defs === 0, String(ev.claims.claimOnce_defs));

// ---- C-WKR-04: frozen key prefixes ----
{
  const want = new Set(["bodypart:", "burst:", "data:", "dup:", "fixture:", "form:", "goalless:", "goals:", "ht:", "manager:", "minute:", "month:", "score:", "shootout:", "typo:", "unfinished:", "unparsed:", "verb:", "winner:", "word:"]);
  ok("C-WKR-04 20 one-level prefixes", eqSet(new Set(ev.key_prefixes_one_level), want), ev.key_prefixes_one_level.join(","));
  ok("C-WKR-04 probe markers", ev.probe_markers.HERMOSO_PROBE_MARKER === "kahwa:hermoso_probe_done" && ev.probe_markers.SHAPELESS_PROBE_MARKER === "kahwa:shapeless_probe_done");
  ok("C-WKR-04 two-level prefix", eqSet(new Set(ev.key_prefixes_two_level), new Set(["name:spelling:"])));
}

// ---- C-WKR-05: no goalbot outcome strings, no evKey ----
ok("C-WKR-05 evKey definitions 0", ev.evKey.definitions === 0, String(ev.evKey.definitions));
ok("C-WKR-05 evKey mentions 0", ev.evKey.mentions === 0, String(ev.evKey.mentions));
ok("C-WKR-05 10 outcomes listed as zero", ev.outcomes_zero_each.length === 10 && ev.outcomes_zero_each.includes("guard_block") && ev.outcomes_zero_each.includes("quota_skip"));
ok("C-WKR-05 evidence SHA pinned", ev.sha === "785a589518ac8a8ec3839480f5e060153f5e8633" && ev.worker_js.sha256 === "32bd9b34085f3c167793a7ec4d8d8e978d10201186971d5c8e6f10b430b76961");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
