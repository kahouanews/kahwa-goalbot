// test-evkey-stoppage-minute-h5.mjs — H-5 (A #110): evKey keeps the stoppage
// minute as "90p4" (trio design: Opus (A), refined by Fable 5.2 Max; GPT-6.2's
// preserve-"+" (B) rejected — shared-sanitiser change, ~170 goldens move).
//
// Fix (one line, worker.js goal branch, live L7125 — see note 1): match the
// merged digit-run first ("90+4" reaches `first` as "904" after the L7122
// sanitiser strips "+") and write it back as runs.join("p") ("90p4").
// L7122 sanitiser UNCHANGED. Plain minutes byte-identical (runs.length===1
// collapses to the old path). Land while sports publishing is STOPPED (it is
// since 00:46 CET 30 Nov) — no migration read needed (Fable deploy note).
//
// Notes / mechanical corrections (documented, fix itself verbatim):
// 1. HUNK HEADER: Fable's diff header reads "@@ -7124,4 +7124,4 @@", but the
//    `if (gm)` line is L7125 on live main 8588ac77 (L7124 is the `const gm`
//    line); the diff is one line, not four. The -/+ line bodies match L7125
//    byte-for-byte; only the header was corrected.
// 2. NAME/LOCATION: Fable named the test tests/evkey_stoppage_minute_h5.test.js,
//    but goalbot has NO tests/ dir — tests live at the repo root as
//    test-*.mjs. Renamed to test-evkey-stoppage-minute-h5.mjs at the root.
// 3. ASSERT 7 CORRECTED (test-spec defect, not a fix defect): Fable's assert
//    7 as written — evKey("goal", F6, d) === evKey("goal", F1, d) — is FALSE
//    even post-patch, because the two fixtures differ in WORDING, not just in
//    minute syntax: F1 "⚽ هدف! محيوس في الدقيقة 90+4. …" vs F6 "⚽ 90+4'
//    محيوس. …". evKey preserves every non-digit word in `first`, and the fix
//    only touches digit-runs, so the keys can never be equal (verified:
//    pre-patch F1 key ends "هدف محيوس في الدقيقة …" while F6 ends "محيوس …").
//    The assert keeps Fable's intent — both minute syntaxes agree — at the
//    token level: F6's key contains the same "90p4" token, pinned by a
//    hard-coded post-patch golden for F6. Full-key equality across different
//    wordings is pre-existing evKey behaviour, out of scope for H-5.
// 4. KO FIXTURE: Fable specified assert 9's ko case only as "ko, …" with no
//    fixture; the ko fixture below ("انطلاق المباراة: شباب بلوزداد ضد
//    مولودية الجزائر") is the implementer's, golden captured pre-patch.
// 5. PRE-PATCH GOLDENS below were captured LIVE from pristine main 8588ac77
//    (not recomputed): F3 golden matches Fable's hard-coded value exactly;
//    F7/F8/ko goldens were read off the unpatched code before the fix.
//
// Fixtures (all with explicit day "2026-11-30"; CRB–MCA, scorer Mahious):
//   F1 Arabic stoppage 90+4 · F2 Arabic stoppage 45+2 · F3 plain 85'
//   F4 = F1, scoreline 2-1 + 🔸 counts 2/1 · F5 = F1, scorer بوغرارة
//   F6 apostrophe 90+4' · F7 malformed "90+" · F8 ht 45+2 · KO ko fixture
// Format: column-0 `PASS — name` / `FAIL — name` (run_suite2.sh counts them).
// Run: node test-evkey-stoppage-minute-h5.mjs
import { evKey } from "./worker.js";

const D = "2026-11-30";
const SC = "\n🔸 شباب بلوزداد: 1\n🔸 مولودية الجزائر: 1";
const F1 = "⚽ هدف! محيوس في الدقيقة 90+4. شباب بلوزداد 1-1 مولودية الجزائر" + SC;
const F2 = "⚽ هدف! محيوس في الدقيقة 45+2. شباب بلوزداد 1-1 مولودية الجزائر" + SC;
const F3 = "⚽ 85' محيوس. شباب بلوزداد 1-1 مولودية الجزائر" + SC;
const F4 = "⚽ هدف! محيوس في الدقيقة 90+4. شباب بلوزداد 2-1 مولودية الجزائر" + "\n🔸 شباب بلوزداد: 2\n🔸 مولودية الجزائر: 1";
const F5 = "⚽ هدف! بوغرارة في الدقيقة 90+4. شباب بلوزداد 1-1 مولودية الجزائر" + SC;
const F6 = "⚽ 90+4' محيوس. شباب بلوزداد 1-1 مولودية الجزائر" + SC;
const F7 = "⚽ هدف! محيوس في الدقيقة 90+. شباب بلوزداد 1-1 مولودية الجزائر" + SC;
const F8 = "⏱ نهاية الشوط الأول 45+2. شباب بلوزداد 1-1 مولودية الجزائر" + SC;
const KO = "انطلاق المباراة: شباب بلوزداد ضد مولودية الجزائر";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name, extra); } };

const k1 = evKey("goal", F1, D);
const k2 = evKey("goal", F2, D);
const k3 = evKey("goal", F3, D);
const k4 = evKey("goal", F4, D);
const k5 = evKey("goal", F5, D);
const k6 = evKey("goal", F6, D);
const k7 = evKey("goal", F7, D);
const k8 = evKey("ht", F8, D);
const kko = evKey("ko", KO, D);

// 1. The bug, head-on: the two stoppage goals by one scorer no longer collide.
//    (Pre-patch both equal "goal|2026-11-30|شباب بلوزداد|مولودية الجزائر|هدف
//    محيوس في الدقيقة شباب بلوزداد مولودية الجزائر" — minute dropped entirely.)
check("1 stoppage collision gone: F1 90+4 != F2 45+2 (same scorer)", k1 !== k2, k1 + " vs " + k2);
// 2. Minute survives as the p-token, never as the merged digits.
check("2 F1 keeps 90p4, no 904; F2 keeps 45p2", k1.includes("90p4") && !k1.includes("904") && k2.includes("45p2"), k1 + " / " + k2);
// 3. Plain minutes byte-identical: hard-coded golden captured from pre-patch 8588ac77.
check("3 plain-minute golden (pre-patch, hard-coded)", k3 === "goal|2026-11-30|شباب بلوزداد|مولودية الجزائر|85 محيوس شباب بلوزداد مولودية الجزائر", k3);
// 4. Score-independence (P0-5) still holds for stoppage goals.
check("4 score-independence: F1 1-1 == F4 2-1", k1 === k4, k1 + " vs " + k4);
// 5. Idempotence: deterministic, and the p-token is a fixed point of the L7122
//    sanitiser (a second pass keeps "90p4"; "+" would not survive: "90+4" -> "904").
check("5 idempotent + 90p4 survives re-sanitise (90+4 would not)", k1 === evKey("goal", F1, D) && "90p4".replace(/[^\p{L}\p{N}:\s]/gu, "") === "90p4" && "90+4".replace(/[^\p{L}\p{N}:\s]/gu, "") === "904");
// 6. Scorer still distinguishes.
check("6 scorer distinguishes: F1 Mahious != F5 Bougherara", k1 !== k5, k1 + " vs " + k5);
// 7. Both minute syntaxes agree — CORRECTED (see header note 3): same "90p4"
//    token, pinned by the hard-coded F6 golden; full-key equality is impossible
//    because F6's wording differs from F1's ("هدف! … في الدقيقة" absent).
check("7 both syntaxes agree: F6 90+4' yields same 90p4 token as F1", k6.includes("90p4") && k6 === "goal|2026-11-30|شباب بلوزداد|مولودية الجزائر|90p4 محيوس شباب بلوزداد مولودية الجزائر", k6);
// 8. Malformed capture parity: pre-patch golden (keeps 90, no trailing p).
check("8 malformed 90+ parity (pre-patch golden)", k7 === "goal|2026-11-30|شباب بلوزداد|مولودية الجزائر|هدف محيوس في الدقيقة 90 شباب بلوزداد مولودية الجزائر", k7);
// 9. No collateral on other kinds: ht + ko equal their pre-patch goldens.
check("9 no collateral: ht + ko equal pre-patch goldens", k8 === "ht|2026-11-30|شباب بلوزداد: 1|مولودية الجزائر: 1" && kko === "ko|2026-11-30|شباب بلوزداد|مولودية الجزائر", k8 + " / " + kko);

console.log(`\nevkey-stoppage-minute-h5: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
