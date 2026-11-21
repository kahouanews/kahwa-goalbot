// Test: radical fixes 2026-11-17 (Sports page errors)
// 1. Bare GOAL! alert -> toArabic returns null (no more bare duplicates)
// 2. Named goal still posts (Paul Mendy -> "بول ميندي" via PLAYERS_AR)
// 3. Must-cover FT with LG_EN uefa.nations -> caption carries "دوري الأمم الأوروبية"
// 4. Feed goal caption and must-cover goal caption (same goal) -> identical evKey (shared dedupe)
import { toArabic, evKey, resolveCheap } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("PASS:", name); }
  else { fail++; console.log("FAIL:", name, extra); }
};

// 1. Bare GOAL! alert (Malaysia-Yemen style, no scorer name)
const bare = toArabic("GOAL! 58' — Malaysia. Malaysia 1–0 Yemen. International Friendly", "test");
ok("bare GOAL! alert returns null (skipped)", bare === null, JSON.stringify(bare));

// 2. Named goal with Paul Mendy (Sudan 2-4 Senegal, 90')
const named = toArabic("GOAL! 90' — Paul Mendy scores for Senegal. Sudan 2–4 Senegal. Africa Cup of Nations - Qualification", "test");
ok("named Paul Mendy goal posts", typeof named === "string" && named.length > 0, JSON.stringify(named));
ok("Paul Mendy -> بول ميندي (PLAYERS_AR, not Jean-Paul)", typeof named === "string" && named.includes("بول ميندي") && !named.includes("جان بول"), JSON.stringify(named));
if (named) console.log("--- named caption ---\n" + named);

// 3. Must-cover FT (Germany 5-0 Netherlands, Nations League) — LG_EN fix
const ftRaw = "🏁 FULLTIME. Germany 5–0 Netherlands. UEFA Nations League";
const ft = toArabic(ftRaw, "mustcover");
ok("must-cover FT posts", typeof ft === "string" && ft.length > 0, JSON.stringify(ft));
ok("FT carries competition line دوري الأمم الأوروبية (LG_EN uefa.nations)", typeof ft === "string" && ft.includes("دوري الأمم الأوروبية"), JSON.stringify(ft));
ok("FT carries hashtag #[[دوري الأمم الأوروبية]]", typeof ft === "string" && ft.includes("#[[دوري الأمم الأوروبية]]"), JSON.stringify(ft));
if (ft) console.log("--- FT caption ---\n" + ft);

// 4. Shared evKey: feed goal vs must-cover goal, same goal (Wirtz 41', Germany 1-0 Netherlands)
const feedRaw = "GOAL! 41' — Florian Wirtz scores for Germany. Germany 1–0 Netherlands. UEFA Nations League";
const mcRaw = "GOAL! 41' — Florian Wirtz scores for Germany. Germany 1–0 Netherlands. UEFA Nations League";
const feedAr = toArabic(feedRaw, "feed");
const mcAr = toArabic(mcRaw, "mustcover");
ok("feed and must-cover goal captions both produced", typeof feedAr === "string" && typeof mcAr === "string");
const k1 = feedAr ? evKey("goal", feedAr) : null;
const k2 = mcAr ? evKey("goal", mcAr) : null;
console.log("feed evKey:", k1);
console.log("mc   evKey:", k2);
ok("feed goal evKey == must-cover goal evKey (shared dedupe)", k1 !== null && k1 === k2);

// 5. resolveCheap is async; the posting path uses pl()/PLAYERS_AR (already proven by test 2).
// Await it to confirm it does not break the name.
const rm = resolveCheap ? await resolveCheap("Paul Mendy") : null;
console.log("resolveCheap(Paul Mendy):", rm);
ok("resolveCheap Paul Mendy does not return a wrong Arabic name", rm === "بول ميندي" || rm === "Paul Mendy", JSON.stringify(rm));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
