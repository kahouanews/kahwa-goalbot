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
// header comments of test-contract-static/behavioural-2026-12-01.mjs and
// the test-contract-remainder-{static,a,b}-2026-12-01.mjs files).
// 31 from PR #312 + 45 from the remainder (1 Dec 2026) = 76/82 non-meta.
// + 5 C-WKR from item 1 (OPEN-00, 10 Dec 2026) = 81/87 non-meta.
// + 6 from item 2 (OPEN-09/10/11/13, 10 Dec 2026) = 87/93 non-meta.
// + 5 from item 4 (OPEN-15/16/17, 10 Dec 2026) = 92/98 non-meta.
// + 3 from item 5 (OPEN-01/02, 10 Dec 2026) = 95/101 non-meta.
// + 8 from items 3+6(b) (11 Dec 2026, owner order, agents without the trio):
// the 6 formerly banked clauses (C-D1-06, C-INV-07, C-KO-05, C-DO-04,
// C-GATE-04, C-GATE-08) adjudicated + C-KO-08/C-KO-09 (OPEN-14 closed)
// + C-KO-10/C-KO-11 follow-up = 105/105 non-meta. Coverage is complete.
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
  // Remainder, 1 Dec 2026 (test-contract-remainder-{static,a,b}):
  "C-KEY-05", "C-KEY-06", "C-KEY-07", "C-KEY-08", "C-KEY-09",
  "C-EVK-01", "C-EVK-02", "C-EVK-03", "C-EVK-05", "C-EVK-06",
  "C-TTL-02", "C-TTL-03",
  "C-MIN-01", "C-MIN-03", "C-MIN-04", "C-MIN-05",
  "C-KO-01", "C-KO-02", "C-KO-03", "C-KO-06",
  "C-PUB-02", "C-PUB-03", "C-PUB-04", "C-PUB-05", "C-PUB-06",
  "C-PUB-07", "C-PUB-08", "C-PUB-09", "C-PUB-10",
  "C-DO-02", "C-DO-03", "C-DO-05", "C-DO-06",
  "C-GATE-05", "C-GATE-06", "C-GATE-10",
  "C-CARD-02", "C-CARD-03", "C-CARD-04",
  "C-INV-01", "C-INV-02", "C-INV-03", "C-INV-04", "C-INV-05", "C-INV-06",
  // Item 1 (OPEN-00), 10 Dec 2026:
  "C-WKR-01", "C-WKR-02", "C-WKR-03", "C-WKR-04", "C-WKR-05",
  // Item 2 (OPEN-09/10/11/13), 10 Dec 2026:
  "C-EVK-08", "C-EVK-09", "C-TTL-04", "C-TTL-05", "C-MIN-06", "C-KO-07",
  // Item 4 (OPEN-15/16/17), 10 Dec 2026:
  "C-PUB-11", "C-PUB-12", "C-PUB-13", "C-PUB-14", "C-PUB-15",
  // Item 5 (OPEN-01/02), 10 Dec 2026:
  "C-D1-07", "C-D1-08", "C-D1-09",
  // Items 3+6(b), 11 Dec 2026:
  "C-D1-06", "C-INV-07", "C-KO-05", "C-DO-04", "C-GATE-04", "C-GATE-08",
  "C-KO-08", "C-KO-09", "C-KO-10", "C-KO-11",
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
