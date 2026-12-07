// test-wave7-q003-g1-f4-2026-12-07.mjs — Wave 7 Round 2 Q-003 (G1-F4):
// feedLeagueKey mapped NO UEFA/CAF/CONCACAF league — every one of those
// display names returned "", so the feed verifiers (verifyFeedGoal/Ft/Ht,
// red/pen/VAR, fixtureTruth) passed wantKey="" to fmFindMatch and the league
// filter was skipped: the first exact team-name match across ALL leagues in
// the two day bundles won. A same-pair league+cup twin inside the ±1-day
// window could verify a goal/FT against the WRONG fixture.
// Fix (hybrid — extend the map; threading lgKey is impossible on the feed
// path because no canonical key exists there, only the league string +
// actor):
//   1. feedLeagueKey learns the UEFA/CAF/CONCACAF + AFCON + World Cup
//      names, in ESPN_FALLBACK_LG order (most specific first), with the
//      exact keys fmLgKey returns for the same FotMob league — a key
//      fmLgKey does not return would make the filter skip the RIGHT league.
//   2. fmLgKey gains the missing FIFA World Cup FINALS branch ("fifa.world";
//      only the qualifiers branch existed), locked by a COVERED_LG_PROBES
//      entry — without it, feedLeagueKey returning fifa.world would make
//      every World Cup verify return null (worse than team-only).
//   3. The fmLgKey g120 women's/youth/futsal/beach guard is mirrored at
//      the TOP of feedLeagueKey ("Liga Profesional Femenina" used to map
//      arg.1 via the substring branch; "Women's Champions League" would
//      have mapped uefa.champions).
//   4. Bare names resolve ONLY via the actor (ucl/uefa/concacaf/worldcup),
//      per the CREST_LG/STALE_LG actor->league sets.
// Every section below must FAIL on unpatched main c3534837 and PASS fixed.
// No live network: global fetch is stubbed for the fmFindMatch twin test.
// Run: node test-wave7-q003-g1-f4-2026-12-07.mjs
import { feedLeagueKey, fmLgKey, fmFindMatch, mappingHealth } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};

console.log("== Q-003 §1 — qualified names map (the brief's 16 inputs) ==");
check("ucl", feedLeagueKey("UEFA Champions League", "ucl.goalbot.dev"), "uefa.champions");
check("uel", feedLeagueKey("UEFA Europa League", "ucl.goalbot.dev"), "uefa.europa");
check("uecl", feedLeagueKey("UEFA Europa Conference League", "ucl.goalbot.dev"), "uefa.europa.conf");
check("conf-short", feedLeagueKey("Conference League", "ucl.goalbot.dev"), "uefa.europa.conf");
check("cafcl", feedLeagueKey("CAF Champions League", "caf.goalbot.dev"), "caf.champions");
check("cafcc", feedLeagueKey("CAF Confederation Cup", "caf.goalbot.dev"), "caf.confed");
check("cafcc-short", feedLeagueKey("CAF Confed Cup", "caf.goalbot.dev"), "caf.confed");
check("gold", feedLeagueKey("CONCACAF Gold Cup", "concacaf.goalbot.dev"), "concacaf.gold");
check("concacaf-champions", feedLeagueKey("CONCACAF Champions Cup", "concacaf.goalbot.dev"), "concacaf.champions");
check("concacaf-nations", feedLeagueKey("CONCACAF Nations League", "concacaf.goalbot.dev"), "concacaf.nations");
check("uefa-nations", feedLeagueKey("UEFA Nations League", "uefa.goalbot.dev"), "uefa.nations");
check("wc-finals", feedLeagueKey("FIFA World Cup", "worldcup.goalbot.dev"), "fifa.world");
check("wc-qual", feedLeagueKey("FIFA World Cup Qualification", "worldcup.goalbot.dev"), "fifa.worldq");
check("afcon", feedLeagueKey("Africa Cup of Nations", "caf.goalbot.dev"), "caf.nations");
check("afcon-qual", feedLeagueKey("Africa Cup of Nations Qualification", "caf.goalbot.dev"), "caf.nations_qual");
check("afc-elite-kept", feedLeagueKey("AFC Champions League Elite", "afc.goalbot.dev"), "afc.champions");

console.log("== Q-003 §2 — bare names resolve ONLY via the actor ==");
check("bare-ucl", feedLeagueKey("Champions League", "ucl.goalbot.dev"), "uefa.champions");
check("bare-uel", feedLeagueKey("Europa League", "ucl.goalbot.dev"), "uefa.europa");
check("bare-uecl", feedLeagueKey("Conference League", "ucl.goalbot.dev"), "uefa.europa.conf");
check("bare-uefa-nations", feedLeagueKey("Nations League", "uefa.goalbot.dev"), "uefa.nations");
check("bare-concacaf-nations", feedLeagueKey("Nations League", "concacaf.goalbot.dev"), "concacaf.nations");
check("bare-gold", feedLeagueKey("Gold Cup", "concacaf.goalbot.dev"), "concacaf.gold");
check("bare-champions-cup", feedLeagueKey("Champions Cup", "concacaf.goalbot.dev"), "concacaf.champions");
check("bare-wc", feedLeagueKey("World Cup", "worldcup.goalbot.dev"), "fifa.world");
check("bare-ucl-wrong-actor", feedLeagueKey("Champions League", "caf.goalbot.dev"), "");
check("bare-nations-wrong-actor", feedLeagueKey("Nations League", "ucl.goalbot.dev"), "");
check("bare-wc-wrong-actor", feedLeagueKey("World Cup", "caf.goalbot.dev"), "");

console.log("== Q-003 §3 — ordering traps (most specific wins) ==");
check("trap-cafcl-not-uefa", feedLeagueKey("CAF Champions League", "caf.goalbot.dev"), "caf.champions");
check("trap-concacaf-nations-not-uefa", feedLeagueKey("CONCACAF Nations League", "concacaf.goalbot.dev"), "concacaf.nations");
check("trap-uecl-not-uel", feedLeagueKey("UEFA Europa Conference League", "ucl.goalbot.dev"), "uefa.europa.conf");
check("trap-afc-not-uefa", feedLeagueKey("AFC Champions League Elite", "afc.goalbot.dev"), "afc.champions");
check("trap-wc-qual-not-finals", feedLeagueKey("FIFA World Cup Qualification", "worldcup.goalbot.dev"), "fifa.worldq");
check("trap-afcon-qual-not-afcon", feedLeagueKey("Africa Cup of Nations Qualification", "caf.goalbot.dev"), "caf.nations_qual");

console.log("== Q-003 §4 — women's/youth guard (fail-closed, mirrors fmLgKey g120) ==");
check("wuwcl", feedLeagueKey("Women's Champions League", "ucl.goalbot.dev"), "");
check("uwcl-qualified", feedLeagueKey("UEFA Women's Champions League", "ucl.goalbot.dev"), "");
check("wafcon", feedLeagueKey("Women's Africa Cup of Nations", "caf.goalbot.dev"), "");
check("afcon-u21", feedLeagueKey("Africa Cup of Nations U21", "caf.goalbot.dev"), "");
check("liga-femenina", feedLeagueKey("Liga Profesional Femenina", "x.goalbot.dev"), "");
check("youth-league", feedLeagueKey("UEFA Youth League", "ucl.goalbot.dev"), "");
check("womens-europa", feedLeagueKey("UEFA Women's Europa League", "ucl.goalbot.dev"), "");

console.log("== Q-003 §5 — old leagues unchanged + fmLgKey finals branch ==");
check("epl-kept", feedLeagueKey("Premier League", "epl.goalbot.dev"), "eng.1");
check("laliga-kept", feedLeagueKey("La Liga", "laliga.goalbot.dev"), "esp.1");
check("ligue1-kept", feedLeagueKey("Ligue 1", "ligue1.goalbot.dev"), "fra.1");
check("fmlgkey-wc-finals", fmLgKey("FIFA World Cup", "INT"), "fifa.world");
check("fmlgkey-wc-qual", fmLgKey("FIFA World Cup Qualification", "INT"), "fifa.worldq");
check("fmlgkey-wc-bare-unmapped", fmLgKey("World Cup", "INT"), ""); // FotMob bundle name for the finals is unverified live — fail-closed, do not guess
check("fmlgkey-uecl", fmLgKey("UEFA Europa Conference League", "INT"), "uefa.europa.conf");
check("fmlgkey-concacaf-nations", fmLgKey("CONCACAF Nations League", "INT"), "concacaf.nations");

console.log("== Q-003 §6 — twin test: fmFindMatch resolves league-scoped ==");
// Same pair in TWO leagues in the window; the cup is listed FIRST so a
// team-only lookup picks the WRONG fixture. The keyed lookup must pick
// the league fixture; a key for a league the pair is not in must be null.
const realFetch = globalThis.fetch;
const match = (id, home, away) => ({ id, home: { name: home }, away: { name: away }, status: { utcTime: new Date().toISOString(), started: false, finished: false } });
const bundleOf = (leagues) => ({ leagues: leagues.map(([name, ccode, matches]) => ({ name, ccode, matches })) });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, json: async () => globalThis.__q003bundle };
  return { ok: false, status: 404, json: async () => ({}) };
};
{
  globalThis.__q003bundle = bundleOf([
    ["Copa del Rey", "ESP", [match("2002", "Real Madrid", "Barcelona")]],
    ["UEFA Champions League", "INT", [match("1001", "Real Madrid", "Barcelona")]],
  ]);
  const env = {};
  const keyed = await fmFindMatch(env, { home: "Real Madrid", away: "Barcelona" }, feedLeagueKey("UEFA Champions League", "ucl.goalbot.dev"));
  check("twin-ucl-keyed-picks-league-fixture", keyed, "1001");
  const teamOnly = await fmFindMatch({}, { home: "Real Madrid", away: "Barcelona" }, "");
  check("twin-ucl-team-only-picks-first-in-bundle-order (legacy)", teamOnly, "2002");
  const wrongLeague = await fmFindMatch({}, { home: "Real Madrid", away: "Barcelona" }, "caf.champions");
  check("twin-ucl-wrong-league-is-null", wrongLeague, null);
}
{
  globalThis.__q003bundle = bundleOf([
    ["CAF Confederation Cup", "INT", [match("3002", "Al Ahly", "Zamalek")]],
    ["CAF Champions League", "INT", [match("3001", "Al Ahly", "Zamalek")]],
  ]);
  const keyed = await fmFindMatch({}, { home: "Al Ahly", away: "Zamalek" }, feedLeagueKey("CAF Champions League", "caf.goalbot.dev"));
  check("twin-caf-keyed-picks-league-fixture", keyed, "3001");
}
{
  // mappingHealth static layer: zero misses over the probe list (locks the
  // new fifa.world probe entry — without the fmLgKey finals branch this
  // reports a miss). Live-bundle layer is fed an empty bundle.
  globalThis.__q003bundle = { leagues: [] };
  const h = await mappingHealth({});
  check("mapping-health-zero-misses", h.misses.length, 0);
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
