// v89 (2026-11-17): orphaned dedupe claims poisoned the Niger-Morocco HT + Ouazane goal for 6h
// (a) claim TTLs 6h -> 30 min (ev: + minute + mcgoal), so a tick killed after claiming self-heals
// 2026-11-20 (duplicate Ronaldo goal): GOALS keep 6h — the feed/mustCover cross-path
// dedupe must survive past 30 min (the duplicate fired 37 min after the original).
// 2026-11-25 (duplicate Sabah-Barcelona HT, 41 min): HT/FT/RED join goals at 6h via
// evClaimTtl; KO keeps 30 min; the mcgoal claimKey stays 30 min (in-flight guard only).
// 2026-11-27 (P2-28): var/pen join the 6h set too (single-instance-per-match).
// 2026-11-29 (audit Pass A, E2): goals go to 48h (the seal must outlive
// midnight — a 23:xx goal re-fired after 00:00 must still collide on the
// score key); HT/FT/RED stay 6h.
// (b) mcPublish releases the mc claimKey on koPublish failure (was NOT released -> 6h poison)
// (c) regression: the exact Niger-Morocco claim keys (computed from the real captions)
import { readFileSync } from "node:fs";
import { toArabic, evKey, evMinKey, sha16 } from "./worker.js";
const src = readFileSync("./worker.js", "utf8");
let pass = 0, fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS" : "FAIL") + "  " + name); cond ? pass++ : fail++; };
const DAY = "2026-11-17";

// (a) no UNCONDITIONAL 6*3600 TTL remains on the event/minute/mcgoal claims (KO shared key keeps 6h — match identity, rare).
// 2026-11-20 (duplicate Ronaldo goal): GOALS use a CONDITIONAL 6h TTL via evClaimTtl —
// the feed/mustCover cross-path dedupe must survive past 30 min; 2026-11-25: HT/FT/RED
// join goals at 6h (Sabah-Barcelona HT duplicate, 41 min); KO/var/pen keep 30 min.
const sixHourClaims = (src.match(/claimOnce\(env, (evK|k|claimKey|evK2), 6 \* 3600/g) || []).length;
ok("no unconditional 6h TTL on ev:/minute/mcgoal claims", sixHourClaims === 0);
ok("goal ev: claim uses 6h (2026-11-20 duplicate fix)", src.includes('claimOnce(env, evK, evClaimTtl(kind)'));
ok("ht/ft/red ev: claims use 6h too (2026-11-25 Sabah-Barcelona HT duplicate); goal has its own 48h early return (Pass A)", src.includes('if (kind === "goal") return 48 * 3600;') && src.includes('return (kind === "ht" || kind === "ft" || kind === "red" || kind === "var" || kind === "pen") ? 6 * 3600 : 30 * 60')); // 2026-11-27 (P2-28): var/pen join the 6h set
ok("no bare goal-only TTL conditional remains", !src.includes('kind === "goal" ? 6 * 3600 : 30 * 60'));
ok("minute-claim default TTL is still 30 min (callers pass evClaimTtl)", src.includes("async function claimMinKeys(env, kind, ar, actor, ttl = 30 * 60, score = \"\", eventDay = \"\")")); // 2026-11-27 (audit E1): + optional score param; 2026-11-29 (audit Pass A, E2): + optional event day
ok("mcgoal claimKey uses 30 min", src.includes("claimOnce(env, claimKey, 30 * 60"));
ok("goal evK2 uses 6h (2026-11-20 duplicate fix)", src.includes('claimOnce(env, evK2, evClaimTtl(kind)'));
ok("goal minute claims use 6h (run__0)", src.includes('claimMinKeys(env, kind, ar, actor, evClaimTtl(kind)'));
ok("goal minute claims use 6h (mcPublish)", src.includes('claimMinKeys(env, kind, ar, "mustcover", evClaimTtl(kind)'));

// (b) mcPublish failure path releases the claimKey
const mcFail = src.match(/if \(!res \|\| res\.via === "guard_block"[^}]*mcPublish|await unclaim\(env, claimKey\)/g) || [];
ok("mcPublish releases claimKey on failure", src.includes("await unclaim(env, claimKey); if (evK2)"));

// (c) exact Niger-Morocco claim keys (regression — these are the keys the recovery unclaims)
const htAr = "⏸️ نهاية الشوط الأول\n\n🔸 🇳🇪 النيجر: 0\n🔸 🇲🇦 المغرب: 1\n\n⚽ الأهداف:\n🇲🇦 المغرب: عبد الله وزان 22'\n\n🏆 تصفيات كأس أمم إفريقيا\n\n#تصفيات_كأس_أمم_أفريقيا #النيجر #المغرب #مع_قهوة_سبور";
ok("HT ev: key = ev:5382aae95adf638f", "ev:" + (await sha16(evKey("ht", htAr, DAY))) === "ev:5382aae95adf638f");
const cafGoal = "GOAL! 22' — Abdellah Ouazane scores for Morocco. Niger 0–1 Morocco. Africa Cup of Nations - Qualification\n\n#niger #morocco #afcon";
const goalAr = toArabic(cafGoal, "caf");
ok("goal ev: key = ev:2fb9b506ba9e65c0", "ev:" + (await sha16(evKey("goal", goalAr, DAY))) === "ev:2fb9b506ba9e65c0");
const base = evMinKey("goal", goalAr, DAY);
ok("goal min base = goalmin|2026-11-17|🇲🇦 المغرب|🇳🇪 النيجر|22", base === "goalmin|2026-11-17|🇲🇦 المغرب|🇳🇪 النيجر|22");
const prefix = base.slice(0, base.lastIndexOf("|") + 1);
ok("goal min 22 key", "ev:" + (await sha16(prefix + "22")) === "ev:75eb3b0f388a4193");
ok("goal min 21 key", "ev:" + (await sha16(prefix + "21")) === "ev:ccfa50ecf2c4ab7d");
ok("goal min 23 key", "ev:" + (await sha16(prefix + "23")) === "ev:cb47ff9971cf771d");

// (d) AP_OVERFLOW is now true (var) — the chain has a fallback when Zernio/Make are exhausted
const toml = readFileSync("./wrangler.toml", "utf8");
ok("AP_OVERFLOW = true", toml.includes('AP_OVERFLOW = "true"'));

// (e) v89b one-time recovery: clears the 6 orphaned Niger-Morocco claims once (gated by recover:v89 flag)
ok("recovery block present", src.includes('recover:v89'));
for (const k of ["ev:5382aae95adf638f", "ev:2fb9b506ba9e65c0", "ev:75eb3b0f388a4193", "ev:ccfa50ecf2c4ab7d", "ev:cb47ff9971cf771d", "mcgoal:6040206:0"]) ok("recovery clears " + k, src.includes('"' + k + '"'));

// (f) v89c/d one-time recovery 2: writes the must-cover record for Niger-Morocco (ESPN 401927180, FotMob 6040206) so mustCoverTick picks up the goal — day MUST be "20261117" (ymd strips dashes)
ok("mc recovery block present", src.includes('recover:mc6040206b'));
ok("mc recovery writes ESPN 401927180", src.includes('espnId: "401927180"'));
ok("mc recovery writes FotMob 6040206", src.includes('fmId: "6040206"'));
ok("mc recovery writes lg caf.nations_qual", src.includes('lg: "caf.nations_qual"'));
ok("mc recovery day is 20261117 (no dashes)", src.includes('day: "20261117"'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
