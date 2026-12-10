// Contract tests — CONTRACT.md §14 step 5 (OPEN-01/02) + §2.1/§2.2.
// Clauses covered: C-D1-07, C-D1-08, C-D1-09.
// Evidence: read-only live D1 dump (contract/d1-schema-2026-12-10.json;
// kahwa-goalbot-db ea31a991-fb9f-4f88-bb3f-829b8488d0fe, dumped 2026-12-10T12:26:50Z)
// + appendix A §A.8 (d1 helpers throw) and §A.9 (INSERT OR REPLACE).
// Run: node contract/test-contract-d1-schema-2026-12-10.mjs (repo root).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(DIR);
const ev = JSON.parse(readFileSync(join(DIR, "d1-schema-2026-12-10.json"), "utf8"));
const src = readFileSync(join(ROOT, "worker.js"), "utf8");
const contract = readFileSync(join(ROOT, "CONTRACT.md"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + String(extra).slice(0, 300)));
  cond ? pass++ : fail++;
};
const eqSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

// ---- C-D1-07: the 9 tables and their columns/types/PKs are frozen ----
{
  const want = ["actor_trust", "blocked_fixtures", "claims", "guard_log", "mc_matches", "phantom_flags", "posted_fixtures", "posted_goals", "round_posts"];
  ok("C-D1-07 dump holds exactly the 9 frozen tables", eqSet(new Set(Object.keys(ev.tables)), new Set(want)), Object.keys(ev.tables).join(","));
  const pk = (t) => ev.tables[t].columns.filter((c) => c.pk).map((c) => c.name);
  ok("C-D1-07 actor_trust PK actor", JSON.stringify(pk("actor_trust")) === JSON.stringify(["actor"]));
  ok("C-D1-07 blocked_fixtures PK fixture_key", JSON.stringify(pk("blocked_fixtures")) === JSON.stringify(["fixture_key"]));
  ok("C-D1-07 claims PK key", JSON.stringify(pk("claims")) === JSON.stringify(["key"]));
  ok("C-D1-07 guard_log PK id (AUTOINCREMENT)", JSON.stringify(pk("guard_log")) === JSON.stringify(["id"]) && /id\s+INTEGER PRIMARY KEY AUTOINCREMENT/.test(ev.tables.guard_log.create_sql));
  ok("C-D1-07 mc_matches PK (day, espn_id)", JSON.stringify(pk("mc_matches")) === JSON.stringify(["day", "espn_id"]));
  ok("C-D1-07 phantom_flags PK id (AUTOINCREMENT)", JSON.stringify(pk("phantom_flags")) === JSON.stringify(["id"]) && /id\s+INTEGER PRIMARY KEY AUTOINCREMENT/.test(ev.tables.phantom_flags.create_sql));
  ok("C-D1-07 posted_fixtures PK (fm_id, day, kind)", JSON.stringify(pk("posted_fixtures")) === JSON.stringify(["fm_id", "day", "kind"]));
  ok("C-D1-07 posted_goals PK (fm_id, min_raw, team_key, pk)", JSON.stringify(pk("posted_goals")) === JSON.stringify(["fm_id", "min_raw", "team_key", "pk"]));
  ok("C-D1-07 round_posts PK (comp, zone, round_no, kind)", JSON.stringify(pk("round_posts")) === JSON.stringify(["comp", "zone", "round_no", "kind"]));
  ok("C-D1-07 posted_fixtures has all 11 columns", ev.tables.posted_fixtures.columns.length === 11);
  ok("C-D1-07 claims.value defaults to '1'", ev.tables.claims.columns.find((c) => c.name === "value").default === "'1'");
  ok("C-D1-07 guard_log.issues defaults to '[]'", ev.tables.guard_log.columns.find((c) => c.name === "issues").default === "'[]'");
  ok("C-D1-07 round_posts.zone/kind defaults", ev.tables.round_posts.columns.find((c) => c.name === "zone").default === "''" && ev.tables.round_posts.columns.find((c) => c.name === "kind").default === "'round'");
  // the §2.1 schema table names every table
  const s21 = contract.split("### 2.1")[1].split("### 2.2")[0];
  ok("C-D1-07 CONTRACT §2.1 schema table names all 9 tables", want.every((t) => s21.includes("`" + t + "`")), want.filter((t) => !s21.includes("`" + t + "`")).join(","));
}

// ---- C-D1-08: indexes frozen ----
{
  const idx = (t) => ev.tables[t].indexes.filter((i) => i.origin !== "pk").map((i) => i.name);
  ok("C-D1-08 claims has idx_claims_expires (expires_at)", JSON.stringify(idx("claims")) === JSON.stringify(["idx_claims_expires"]));
  ok("C-D1-08 guard_log has ts + what indexes", eqSet(new Set(idx("guard_log")), new Set(["idx_guard_log_ts", "idx_guard_log_what"])));
  ok("C-D1-08 mc_matches has idx_mc_matches_fm (fm_id)", JSON.stringify(idx("mc_matches")) === JSON.stringify(["idx_mc_matches_fm"]));
  ok("C-D1-08 phantom_flags has idx_phantom_flags_day (day)", JSON.stringify(idx("phantom_flags")) === JSON.stringify(["idx_phantom_flags_day"]));
  ok("C-D1-08 posted_fixtures has idx_posted_fixtures_day (day)", JSON.stringify(idx("posted_fixtures")) === JSON.stringify(["idx_posted_fixtures_day"]));
  ok("C-D1-08 no explicit index on actor_trust/blocked_fixtures/posted_goals/round_posts", idx("actor_trust").length === 0 && idx("blocked_fixtures").length === 0 && idx("posted_goals").length === 0 && idx("round_posts").length === 0);
}

// ---- C-D1-09: posted_fixtures uses INSERT OR REPLACE ----
ok("C-D1-09 INSERT OR REPLACE INTO posted_fixtures in worker.js", src.includes("INSERT OR REPLACE INTO posted_fixtures (fm_id, day, kind, post_id, score, home, away, league, actor, via, created_at)"));
ok("C-D1-09 postFixtureRecord is the writer (L3031 at 01f5f14b)", src.includes("async function postFixtureRecord(env, rec)"));
// OPEN-01 call-site half (appendix A §A.8): recorded, trio-owned via OPEN-28 —
// the helpers THROW, which contradicts C-D1-06; asserted here so a silent
// change of the throw is caught even while the clause is undecided.
{
  const throws = (src.match(/throw new Error\("d1: no binding"\)/g) || []).length;
  ok("C-D1-09/OPEN-28 d1 helpers throw d1: no binding (4 sites)", throws === 4, String(throws));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
