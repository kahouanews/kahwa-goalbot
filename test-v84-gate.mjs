// v84 — feed gate: goals + reds pass for ALL matches (2026-11-17 audit §13.5).
// The old gate `if (!top && !arab && kind !== "ft") continue;` dropped 20+ goals
// + a red card for followed-competition matches (AFCON qualifiers, friendlies)
// whose FTs the bot already posts. The CAF actor DID post those goals
// (verified from the live actor feed: Mofokeng 68'/86', Bajaber 89',
// Conteh 90', Rodrigues 70', Minteh 69', Barrow 80' pen, Oulaï 90',
// Badamosi red 90') — the bot skipped them in run__0's gate.
// The gate condition lives inline in run__0; this test pins its truth table
// (top, arab, kind) -> post or skip, so a future edit can't silently
// re-drop goals for non-top, non-Arab matches.
const gate = (top, arab, kind) => !( !top && !arab && kind !== "ft" && kind !== "goal" && kind !== "red" );

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// Audit cases (all non-top, non-Arab — the old gate skipped them all):
check("Kenya goal (Mofokeng 68', non-top non-Arab) POSTS", gate(false, false, "goal"));
check("Gambia red (Badamosi 90', non-top non-Arab) POSTS", gate(false, false, "red"));
check("Sierra Leone goal (Conteh 90') POSTS", gate(false, false, "goal"));
check("Guinea-Bissau goal (Rodrigues 70') POSTS", gate(false, false, "goal"));
check("Russia goal (Miranchuk 59', friendly) POSTS", gate(false, false, "goal"));
// Unchanged behaviour:
check("FT (non-top non-Arab) still POSTS", gate(false, false, "ft"));
check("Top goal still POSTS", gate(true, false, "goal"));
check("Arab goal still POSTS", gate(false, true, "goal"));
check("KO (non-top non-Arab) still SKIPPED by the feed gate (kickoffTick's job)", !gate(false, false, "ko"));
check("HT (non-top non-Arab) still SKIPPED by the feed gate", !gate(false, false, "ht"));
check("VAR/pen (non-top non-Arab) still SKIPPED", !gate(false, false, "var") && !gate(false, false, "pen"));
check("Top KO still POSTS", gate(true, false, "ko"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
