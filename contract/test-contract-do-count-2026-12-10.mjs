// Contract <-> code DO-op count pin — CONTRACT.md §8.1 / C-DO-01.
// 2026-12-10 (S14 follow-up 2): CONTRACT.md froze 25 DO ops while the
// static test already asserted 26 (kc_del_if, added 8 Dec by Q-071).
// This test pins the agreement three ways so the drift can never recur
// silently: the count frozen in CONTRACT.md §8.1, the op list frozen in
// §8.1's table, and the op: "<x>" literals extracted from live worker.js
// must all agree. Clause: C-DO-01.
// Live facts (worker.js @ goalbot main 01f5f14b): 26 distinct op literals;
// kc_del_if is a real DO op — d1FbUnlock :916 issues it, kcHandle :7811
// dispatches it (token-checked conditional delete, fix-everything g06/g10-F03).
// Run: node contract/test-contract-do-count-2026-12-10.mjs (repo root).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const contract = readFileSync(join(ROOT, "CONTRACT.md"), "utf8");
const src = readFileSync(join(ROOT, "worker.js"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : "  :: " + extra));
  cond ? pass++ : fail++;
};
const eqSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

// ---- C-DO-01: contract count, frozen list, live code agree ----
console.log("== C-DO-01 (count pin) ==");
{
  // 1. The frozen count in §8.1 ("All N are frozen verbatim").
  const mCount = contract.match(/### 8\.1 Frozen op names[\s\S]*?All (\d+) are frozen verbatim/);
  ok("C-DO-01 §8.1 states a frozen op count", !!mCount, "no 'All N are frozen verbatim' in §8.1");
  const frozenCount = mCount ? Number(mCount[1]) : 0;

  // 2. The frozen op list: the backticked names in §8.1's table rows,
  // grouped by row (first cell = group, second cell = ops).
  const sec81 = contract.slice(contract.indexOf("### 8.1 Frozen op names"), contract.indexOf("### 8.2"));
  const rows = [];
  for (const line of sec81.split("\n")) {
    const m = line.match(/^\|[^|]*\|([^|]*)\|$/);
    if (!m) continue;
    const names = [...m[1].matchAll(/`([a-z_]+)`/g)].map((x) => x[1]);
    if (names.length) rows.push(names);
  }
  const frozen = new Set(rows.flat());
  ok("C-DO-01 §8.1 frozen list parses", rows.length === 3 && frozen.size > 0, `rows=${rows.length} names=${frozen.size}`);

  // 3. The live op set, extracted from worker.js with the static test's regex.
  const live = new Set([...src.matchAll(/(?:^|[{,]\s*)op:\s*"([a-z_]+)"/gm)].map((m) => m[1]));

  ok("C-DO-01 frozen count equals frozen list length", frozenCount === frozen.size, `count=${frozenCount} list=${frozen.size}`);
  ok("C-DO-01 frozen count equals live op set size", frozenCount === live.size, `count=${frozenCount} live=${live.size}`);
  ok("C-DO-01 frozen list equals live op set", eqSet(frozen, live),
    "extra: " + [...frozen].filter((x) => !live.has(x)).join(",") + " / missing: " + [...live].filter((x) => !frozen.has(x)).join(","));
  // 4. The 26th op, named explicitly — this is the regression that caused the drift.
  const kcRow = rows.find((r) => r.includes("kc_claim"));
  ok("C-DO-01 kc_del_if is frozen, live, and in the kc_ group",
    frozen.has("kc_del_if") && live.has("kc_del_if") && !!kcRow && kcRow.includes("kc_del_if"),
    `frozen=${frozen.has("kc_del_if")} live=${live.has("kc_del_if")} kcRow=${kcRow ? kcRow.join(",") : "none"}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
