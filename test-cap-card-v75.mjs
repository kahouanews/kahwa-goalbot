// Test: v75 radical fixes 2026-11-17 (day-cap freeze + card header overlap)
// Root cause (proven by ?review=1 guard log): pday counter froze at n=36 with
// live FB_CAP=35 / DAILY_CAP=30, so every tier-B/C/D/R post was dropped from
// mid-afternoon (Togo-Algeria lineup blocked 15:35Z + 15:50Z, Tanzania-Nigeria
// FT blocked all afternoon). Two fixes:
// 1. capAllowed: TOP kickoff/lineup (exempt tier B) bypass the cap, as the
//    volume rules (2026-10-26) promise. Old code ignored exempt for tier B.
// 2. csz honest Arabic width factor (0.78) + header centred in the 520 px gap
//    between the baked KAHWA badge (~335) and the CAF emblem (~906).
// 3. Live caps raised: FB_CAP 35->65, DAILY_CAP 30->60 (wrangler.toml vars).
import { capAllowed, csz, cardUrl, CARD_COMP_F } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS:", name); }
  else { fail++; console.log("FAIL:", name, extra); }
};
const env = { FB_CAP: "85", DAILY_CAP: "85", CAP_TIERS: "true" }; // v80 live caps (85/85); the v75 values (65/60) are stale — the tier-D check below is time-dependent and broke after 21:00
const envOld = { FB_CAP: "35", DAILY_CAP: "30", CAP_TIERS: "true" };

// 1a. The freeze, reproduced on the OLD caps: non-exempt tier B blocked at n=36.
ok("old caps: tier B non-exempt blocked at n=36 (the freeze)", capAllowed(envOld, "B", 36, false) === false);
ok("fix: exempt tier B passes at n=36 even on old caps", capAllowed(envOld, "B", 36, true) === true);
ok("old caps: tier C blocked at n=36 (Tanzania FT)", capAllowed(envOld, "C", 36, false) === false);
// 1b. The fix: exempt tier B passes at n=36 (and at any n) on the NEW caps.
ok("new caps: exempt tier B passes at n=36 (Togo lineup/KO)", capAllowed(env, "B", 36, true) === true);
ok("new caps: exempt tier B passes at n=60", capAllowed(env, "B", 60, true) === true);
// 1c. Non-exempt tiers still capped (the guard still works).
ok("new caps: tier B non-exempt blocked at n=83", capAllowed(env, "B", 83, false) === false);
ok("new caps: tier C passes at n=36 (Tanzania FT unblocked)", capAllowed(env, "C", 36, false) === true);
ok("new caps: tier C blocked at n=85 (guard intact)", capAllowed(env, "C", 85, false) === false);
ok("new caps: tier A always passes", capAllowed(env, "A", 999, false) === true);
ok("new caps: tier D passes at n=36 (raised cap)", capAllowed(env, "D", 36, false) === true);
ok("new caps: tier D passes at n=58 (n < C-3, time-independent)", capAllowed(env, "D", 58, false) === true);
ok("new caps: tier D blocked at n=85 (guard intact)", capAllowed(env, "D", 85, false) === false);

// 2a. Header sizing: the 22-char CAF competition name must fit the 520 px gap.
//    csz with the honest factor returns 30 (the old 0.55 factor returned 34,
//    which rendered ~560 px wide and collided with the badge/emblem).
//    2026-11-21 item 56a (§9): the factor is now CARD_COMP_F (0.9) — the same
//    22-char name sizes 26 (was 30 at 0.78), still clearing the gap with room.
const lg = "تصفيات كأس أمم إفريقيا";
ok("header size for 22-char lg is 26 (CARD_COMP_F 0.9)", csz(lg, 520, 34, CARD_COMP_F, 20) === 26, String(csz(lg, 520, 34, CARD_COMP_F, 20)));
ok("old factor gave 34 (too wide, the bug)", csz(lg, 500, 34) === 34, String(csz(lg, 500, 34)));
// 2b. Rendered width estimate at the new size stays inside the gap:
//    centre 620 (x=80), half-width ~ 22 chars * 0.75 * 26 / 2 ≈ 215 -> 405..835.
const size = csz(lg, 520, 34, CARD_COMP_F, 20);
const halfW = Math.ceil([...lg].length * 0.75 * size / 2);
ok("header span 405..835 clears badge (335) and emblem (906)", 620 - halfW > 335 && 620 + halfW < 906, `${620 - halfW}..${620 + halfW}`);
// 2c. Short names still render big.
ok("short lg still renders at 34", csz("الدوري الإنجليزي", 520, 34, CARD_COMP_F, 20) === 34);
// 2d. The KO card URL carries the header at x=80 (centre 620), not x=100.
const url = cardUrl("ko", { lg, caf: "cafnq", home: "تنزانيا", away: "نيجيريا", dt: "الثلاثاء 17 نوفمبر 2026" });
ok("ko card header uses x_80", url.includes("g_north,x_80,y_48"), url.slice(0, 200));
ok("ko card header size is 26 (CARD_COMP_F 0.9, was 30 at 0.78)", url.includes("l_text:Cairo@google_26_700:"), url.slice(0, 200));
// 2e. csz defaults unchanged (backward compatible for every other caller).
ok("csz defaults unchanged", csz("abc", 500, 34) === 34 && csz("a".repeat(40), 500, 34) === 28);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
