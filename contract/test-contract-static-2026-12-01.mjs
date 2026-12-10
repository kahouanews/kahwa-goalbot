// Contract static tests — CONTRACT.md §14 step 6 (C-META-01).
// Clauses covered (static/grep-level, per the contract's own test notes):
// C-D1-01, C-D1-03, C-D1-04, C-D1-05, C-KEY-01, C-KEY-02, C-KEY-04,
// C-CLM-01 (routing regex literal), C-CLM-02, C-PUB-01, C-DO-01 (static set),
// C-GATE-02, C-GATE-09, C-CARD-05, C-CARD-06.
// Pinned to live main e22932802f2997c252fcf7c14f1cf94e1dae3770 (1 Dec 2026).
// Behavioural clauses live in test-contract-behavioural-2026-12-01.mjs.
// Deliberately NOT covered here (see contract-s14-followups.md):
// C-D1-06 and C-INV-07 — live code contradicts the clause as written;
// those are banked TRIO-OWNED for a contract correction, not asserted.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const src = readFileSync(join(ROOT, "worker.js"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + extra));
  cond ? pass++ : fail++;
};
const eqSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

// ---- C-D1-01: reads from exactly the 9 frozen tables ----
{
  const froms = new Set([...src.matchAll(/\bFROM\s+([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]));
  const want = new Set(["actor_trust", "blocked_fixtures", "claims", "guard_log", "mc_matches", "phantom_flags", "posted_fixtures", "posted_goals", "round_posts"]);
  ok("C-D1-01 FROM set is exactly the 9 frozen tables", eqSet(froms, want), [...froms].join(","));
}

// ---- C-D1-03 / C-D1-04: phantom_flags + posted_fixtures write forms ----
ok("C-D1-03 INSERT INTO phantom_flags present", src.includes("INSERT INTO phantom_flags"));
{
  const writes = [...src.matchAll(/INTO posted_fixtures/g)].length;
  const withCols = [...src.matchAll(/INTO posted_fixtures \(/g)].length;
  ok("C-D1-04 posted_fixtures writes all carry an explicit column list", writes > 0 && writes === withCols, `${withCols}/${writes}`);
}

// ---- C-D1-05: no drop/truncate/rename; every DELETE has a WHERE ----
{
  const dels = [...src.matchAll(/DELETE FROM ([a-z_]+)/g)];
  const targets = new Set(dels.map((m) => m[1]));
  const nine = new Set(["actor_trust", "blocked_fixtures", "claims", "guard_log", "mc_matches", "phantom_flags", "posted_fixtures", "posted_goals", "round_posts"]);
  const allWhere = dels.every((m) => /WHERE/.test(src.slice(m.index, m.index + 160)));
  ok("C-D1-05 no DROP TABLE", !src.includes("DROP TABLE"));
  ok("C-D1-05 no ALTER TABLE RENAME", !/ALTER TABLE[^;]*RENAME/.test(src));
  ok("C-D1-05 every DELETE FROM has a WHERE", allWhere);
  ok("C-D1-05 DELETE targets are within the 9 tables", [...targets].every((t) => nine.has(t)), [...targets].join(","));
}

// ---- C-KEY-01: every frozen prefix present verbatim ----
{
  const prefixes = ["ev:", "ev:ft:", "ev:ft:fm", "ev:ht:", "ev:ht:fm", "pub:", "kc:", "ko:fire:", "ko:drop:", "last:", "blocked:", "count:", "fmid:", "fmleg:", "force_log:", "guard:log", "lu:", "luh:", "luk:", "manual:", "manual:ft", "manual:ft:", "feed:lastrun", "feed:wdlog", "feed:ap_accepted", "feed:make_accepted", "d1:fb", "d1:mirror", "rev:names", "spbypass", "tick:cnt:"];
  const missing = prefixes.filter((p) => !src.includes(`"${p}"`));
  ok("C-KEY-01 every frozen key prefix present verbatim", missing.length === 0, missing.join(","));
}

// ---- C-KEY-02: no case/separator variant of a frozen prefix ----
// A literal is a variant when it matches a frozen prefix with ':' swapped
// for -/_/space or any letter cased differently, without starting with the
// frozen prefix byte-identically.
{
  const prefixes = ["ev:", "ev:ft:", "ev:ft:fm", "ev:ht:", "ev:ht:fm", "pub:", "kc:", "ko:fire:", "ko:drop:", "ko:shared:", "last:", "blocked:", "count:", "fmid:", "fmleg:", "force_log:", "guard:log", "lu:", "luh:", "luk:", "manual:", "manual:ft", "manual:ft:", "feed:lastrun", "feed:wdlog", "feed:ap_accepted", "feed:make_accepted", "d1:fb", "d1:mirror", "rev:names", "spbypass", "tick:cnt:"];
  const lits = new Set();
  for (const m of src.matchAll(/"((?:[^"\\]|\\.)*)"/g)) lits.add(m[1]);
  for (const m of src.matchAll(/'((?:[^'\\]|\\.)*)'/g)) lits.add(m[1]);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // DO op names (kc_claim, …) and the kc_list prefix "kc_" live in the
  // op namespace frozen by C-DO-01 — they are not key-prefix variants.
  const DO_OPS = new Set(["kc_claim", "kc_claims", "kc_del", "kc_del_if", "kc_idxappend", "kc_incr", "kc_list", "kc_mget", "kc_mput", "kc_put", "kc_renew", "kc_stats", "sp_big", "sp_check", "sp_next", "sp_release", "sp_status", "clear", "published", "rejected", "release", "reserve", "rollback", "seed", "status", "wc", "kc_"]);
  const variants = [];
  for (const lit of lits) {
    if (DO_OPS.has(lit)) continue;
    // §3.2: strings containing spaces are log/error strings, not keys;
    // bare snake_case identifiers (d1_mirror_fail) are reason/function
    // names, not keys. Neither can be a key-prefix variant.
    if (lit.includes(" ")) continue;
    if (/^[a-z][a-z0-9_]*$/.test(lit)) continue;
    for (const p of prefixes) {
      const pat = new RegExp("^" + esc(p).replace(/:/g, "[:\\-_ ]"), "i");
      if (pat.test(lit) && !lit.startsWith(p)) { variants.push(`${JSON.stringify(lit)} ~ ${p}`); break; }
    }
  }
  ok("C-KEY-02 no case/separator variant of a frozen prefix", variants.length === 0, variants.slice(0, 5).join(" | "));
}

// ---- C-KEY-04: the five log/error strings stay verbatim ----
{
  const strings = ["d1: no binding", "feed:lastrun age ", "manual:ft is not an array", "manual:ft re-read failed", "tick:lock :: token check after storyDrain — stored token no longer matches (lease lost)"];
  const missing = strings.filter((s) => !src.includes(s));
  ok("C-KEY-04 five log/error strings verbatim (trailing space + em dash)", missing.length === 0, missing.join(" | "));
}

// ---- C-CLM-01 (static) / C-CLM-02: claim routing ----
ok("C-CLM-01 routing regex literal present (9 prefixes to pushClaim)", src.includes("if (/^(ev:|mcgoal:|mcft:|mcred:|mccorr:|manual:ft:|ko:shared:|ko:fire:|pub:)/.test(k))"));
{
  const extra = ["mcgoal:", "mcft:", "mcred:", "mccorr:", "ko:shared:"];
  const missing = extra.filter((p) => !src.includes(p));
  ok("C-CLM-02 mc*/ko:shared: claim prefixes present", missing.length === 0, missing.join(","));
}

// ---- C-PUB-01 (AMENDED 10 Dec 2026, S14 item 4): 9 returned outcomes; "guard" never returned ----
// The old presence-only assertion is replaced: presence proves nothing about
// returns ("guard" is present as a guard-log word but is never an outcome).
// The full return/via/why check lives in test-contract-pub-outcomes-2026-12-10.mjs;
// this block keeps the cheap static pin that "guard" is never returned.
{
  const returned = ["ap_failed", "budget", "disabled", "dup", "dup_block", "guard_block", "make_cap", "plan_block", "quota_skip"];
  const notReturned = returned.filter((s) => !new RegExp(`return\\s+["']${s}["']`).test(src) && !src.includes(`via: "${s}"`) && !src.includes(`why: "${s}"`));
  ok("C-PUB-01 all 9 outcomes are returned (return/via/why)", notReturned.length === 0, notReturned.join(","));
  ok("C-PUB-01 guard is never a returned outcome", !/return\s+["']guard["']/.test(src) && !src.includes('via: "guard"') && !src.includes('why: "guard"'));
}

// ---- C-DO-01 (static): exactly the 26 op values ----
// 2026-12-08 (Q-071 fix round): 26th op "kc_del_if" (token-checked conditional
// delete, g06/g10-F03) — live worker.js:916 (d1FbUnlock) and :7811 (kcHandle dispatch).
{
  const ops = new Set([...src.matchAll(/(?:^|[{,]\s*)op:\s*"([a-z_]+)"/gm)].map((m) => m[1]));
  const want = new Set(["kc_claim", "kc_claims", "kc_del", "kc_del_if", "kc_idxappend", "kc_incr", "kc_list", "kc_mget", "kc_mput", "kc_put", "kc_renew", "kc_stats", "sp_big", "sp_check", "sp_next", "sp_release", "sp_status", "clear", "published", "rejected", "release", "reserve", "rollback", "seed", "status", "wc"]);
  ok("C-DO-01 op set is exactly the 26 frozen ops", eqSet(ops, want), [...ops].filter((x) => !want.has(x)).join(",") + " / missing: " + [...want].filter((x) => !ops.has(x)).join(","));
}

// ---- C-GATE-02: evidenced BIG entries present in the BIG set ----
{
  const bigBlock = src.slice(src.indexOf("const BIG = new Set(["), src.indexOf("]);", src.indexOf("const BIG = new Set([")));
  const entries = ["Newcastle", "Newcastle United", "Al-Qadsiah", "NEOM", "Neom SC", "Neom", "Botafogo", "Cruzeiro", "Fluminense", "Benfica", "SL Benfica", "Celtic", "Celtic FC"];
  const missing = entries.filter((e) => !bigBlock.includes(`"${e}"`));
  ok("C-GATE-02 evidenced BIG entries present", missing.length === 0, missing.join(","));
}

// ---- C-GATE-09: league-list heads, in order ----
{
  const arr = (name) => {
    const m = src.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
    return m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : null;
  };
  const head = (got, want, label) => ok(`C-GATE-09 ${label} head in order`, !!got && want.every((w, i) => got[i] === w), got ? got.slice(0, want.length).join(",") : "array not found");
  head(arr("ALG_BIG7"), ["MC Alger", "MC Algiers", "USM Alger", "USM Algiers", "CR Belouizdad"], "ALG_BIG7");
  head(arr("SAU_BIG4"), ["Al-Hilal Saudi FC", "Al Hilal", "Al-Hilal", "Al Hilal SFC"], "SAU_BIG4");
  head(arr("BRA_BIG8"), ["Flamengo", "Corinthians", "Santos", "Palmeiras"], "BRA_BIG8");
}

// ---- C-CARD-05 / C-CARD-06: palette + zone tables ----
ok("C-CARD-05 EM_ACCENT frozen", src.includes('EM_ACCENT = "kahwa_emerald_accent"'));
ok("C-CARD-05 EM_PAL frozen", src.includes('EM_PAL = { AC: "35E5A0", SUB: "AED0C1", WH: "F2FBF7", RED: "F23D53" }'));
ok("C-CARD-06 arg.1 zone 1-8 #35E5A0 تأهل لثمن النهائي", src.includes('\"arg.1\": [{ start: 1, end: 8, color: "#35E5A0", label: "تأهل لثمن النهائي" }]'));
{
  const alg = ['{ start: 1, end: 2, color: "#35E5A0", label: "دوري أبطال إفريقيا" }', '{ start: 3, end: 3, color: "#F2B705", label: "كأس الكونفدرالية" }', '{ start: 14, end: 16, color: "#F23D53", label: "الهبوط" }'];
  const missing = alg.filter((s) => !src.includes(s));
  ok("C-CARD-06 alg zones 1-2/3/14-16 frozen", missing.length === 0, missing.join(" | "));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
