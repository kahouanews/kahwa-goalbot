// C-META-01 coverage test — CONTRACT.md §0 enforcement rule.
// Every clause ID in CONTRACT.md must map to at least one named test.
// This file enforces the discipline for the clauses covered SO FAR: the
// COVERED manifest lists exactly the clauses the contract/ tests assert.
// It FAILS when (a) a manifest clause has no test mentioning it, or
// (b) a test header mentions a clause ID that does not exist in CONTRACT.md.
// Uncovered clauses are printed as INFO (not a failure) so the suite stays
// green per C-META-02 while coverage grows; full coverage (every non-OPEN
// clause) is still owed — see contract-s14-followups.md.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(DIR);
const contract = readFileSync(join(ROOT, "CONTRACT.md"), "utf8");

// Clauses asserted by the contract/ tests in this PR (must match the
// header comments of test-contract-static/behavioural-2026-12-01.mjs).
const COVERED = [
  "C-D1-01", "C-D1-02", "C-D1-03", "C-D1-04", "C-D1-05",
  "C-KEY-01", "C-KEY-02", "C-KEY-03", "C-KEY-04",
  "C-CLM-01", "C-CLM-02",
  "C-EVK-04", "C-EVK-07",
  "C-TTL-01",
  "C-MIN-02",
  "C-HT-01", "C-HT-02", "C-HT-03", "C-HT-04", "C-HT-05",
  "C-KO-04",
  "C-PUB-01",
  "C-DO-01",
  "C-GATE-01", "C-GATE-02", "C-GATE-03", "C-GATE-07", "C-GATE-09",
  "C-CARD-01", "C-CARD-05", "C-CARD-06",
];

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + extra));
  cond ? pass++ : fail++;
};

const contractIds = new Set([...contract.matchAll(/\b(C-[A-Z0-9]+-\d+)\b/g)].map((m) => m[1]));
const testFiles = readdirSync(DIR).filter((f) => f.startsWith("test-") && f.endsWith(".mjs"));
const testText = testFiles.map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");
const headerIds = new Set([...testText.matchAll(/\b(C-[A-Z0-9]+-\d+)\b/g)].map((m) => m[1]));

const manifestMissing = COVERED.filter((c) => !headerIds.has(c));
ok("C-META-01 every manifest clause has a test mentioning it", manifestMissing.length === 0, manifestMissing.join(","));
const unknown = [...headerIds].filter((c) => !contractIds.has(c));
ok("C-META-01 every clause ID in test headers exists in CONTRACT.md", unknown.length === 0, unknown.join(","));
const manifestUnknown = COVERED.filter((c) => !contractIds.has(c));
ok("C-META-01 every manifest clause exists in CONTRACT.md", manifestUnknown.length === 0, manifestUnknown.join(","));

const uncovered = [...contractIds].filter((c) => !COVERED.includes(c) && !c.startsWith("C-META"));
console.log(`INFO  coverage: ${COVERED.length}/${contractIds.size - 2} clauses covered (excl. C-META-01/02; ${contractIds.size} clause IDs total in CONTRACT.md)`);
console.log(`INFO  uncovered (still owed, not a failure): ${uncovered.join(", ")}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
