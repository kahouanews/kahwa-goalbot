// test-b3-lineup-coach-wiring.mjs — B3 §4.3 merged (Opus 7 + Fable coach-line + kind "C").
// WIRING TEST, not end-to-end: lineupRun itself is not independently callable (it needs
// ESPN events + FotMob lineups), so this file reimplements the coach loop from
// lineupRun__0 with coachOf and the mismatch log injected, and asserts the ordering
// contract against the REAL exported badCoachName / playerLookup / playerKey /
// coachOverrideFor / plc / resolveNames / resolveCheap. If the real loop changes, this
// file must change with it — the loop text is quoted in the comment below.
//
// Real loop (worker.js, B3):
//   if (!r.coach || badCoachName(r.coach)) r.coach = await coachOf(env, r.team);
//   else if (!playerLookup(r.coach)) { const wk = await coachOf(env, r.team);
//     if (wk && !badCoachName(wk) && playerKey(wk) !== playerKey(r.coach)) {
//       if (!dry) guardLog(env, "coach_src_mismatch", ...);
//       if (playerLookup(wk)) r.coach = wk; else r.coach = ""; } }
//   if (badCoachName(r.coach)) r.coach = "";
//   const ovC = coachOverrideFor(r.team); if (ovC) r.coach = ovC;
//   if (r.coach && playerLookup(r.coach)) STATE.put("coach3:" + teamKey(r.team).k, ...86400);
import { badCoachName, playerLookup, playerKey, coachOverrideFor, teamKey, plc, resolveNames, resolveCheap } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };

const POSRANK = { G: 0, D: 1, M: 2, F: 3 };
async function coachLoop(ro, deps) {
  const { coachOf, log, put, dry = false } = deps;
  for (const r of ro) {
    r.xi.sort((a, b) => (POSRANK[a.pos] ?? 9) - (POSRANK[b.pos] ?? 9) || (a.j || 99) - (b.j || 99));
    if (!r.coach || badCoachName(r.coach)) r.coach = await coachOf(r.team);
    else if (!playerLookup(r.coach)) {
      const wk = await coachOf(r.team);
      if (wk && !badCoachName(wk) && playerKey(wk) !== playerKey(r.coach)) {
        if (!dry) log("coach_src_mismatch", `${r.team} :: fm="${r.coach}" wiki="${wk}"`);
        if (playerLookup(wk)) r.coach = wk; else r.coach = "";
      }
    }
    if (badCoachName(r.coach)) r.coach = "";
    const ovC = coachOverrideFor(r.team);
    if (ovC) r.coach = ovC;
    if (r.coach && playerLookup(r.coach)) put("coach3:" + teamKey(r.team).k, r.coach);
  }
  return ro;
}

const origFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: true, json: async () => ({ query: { search: [] }, entities: {} }) });
const fakeEnv = () => {
  const mem = new Map();
  return { STATE: { get: async (k) => (mem.has(k) ? mem.get(k) : null), put: async (k, v) => { mem.set(k, v); } } };
};

try {
  // 1) FotMob "Vacant" -> coachOf -> "Samy Komsan" (the #2 fix, end to end in substance).
  {
    const logs = [], puts = [];
    const ro = [{ team: "Al Ahly", coach: "Vacant", xi: [] }];
    await coachLoop(ro, { coachOf: async () => "Samy Komsan", log: (w, t) => logs.push([w, t]), put: (k, v) => puts.push([k, v]) });
    ok('Vacant -> coachOf -> Samy Komsan', ro[0].coach === "Samy Komsan");
    ok('Samy Komsan renders via plc()', plc(ro[0].coach, "Al Ahly") === "سامي قمصان");
    ok('dict-known coach is bust-written to coach3:', puts.some(([k, v]) => k === "coach3:al ahly" && v === "Samy Komsan"));
  }
  // 2) Högner (not in dict) + coachOf Kovač (in dict) -> Kovač wins + one mismatch log.
  {
    const logs = [], puts = [];
    let calls = 0;
    const ro = [{ team: "Borussia Dortmund", coach: "Markus Högner", xi: [] }];
    await coachLoop(ro, { coachOf: async () => { calls++; return "Niko Kovač"; }, log: (w, t) => logs.push([w, t]), put: (k, v) => puts.push([k, v]) });
    ok('Högner + wiki Kovač -> Kovač wins', ro[0].coach === "Niko Kovač");
    ok('one coach_src_mismatch log recorded', logs.length === 1 && logs[0][0] === "coach_src_mismatch");
    ok('coachOf called once for the corroboration', calls === 1);
  }
  // 3) Dict-known FotMob coach -> coachOf NEVER called; live bust writes coach3:.
  {
    const logs = [], puts = [];
    let calls = 0;
    const ro = [{ team: "Borussia Dortmund", coach: "Niko Kovač", xi: [] }];
    await coachLoop(ro, { coachOf: async () => { calls++; return "Niko Kovač"; }, log: (w, t) => logs.push([w, t]), put: (k, v) => puts.push([k, v]) });
    ok('dict-known FotMob coach: coachOf never called', calls === 0);
    ok('dict-known FotMob coach: bust put to coach3:borussia dortmund', puts.some(([k, v]) => k === "coach3:borussia dortmund" && v === "Niko Kovač"));
  }
  // 4) FotMob not in dict + coachOf "" -> FotMob kept, no mismatch log.
  {
    const logs = [];
    const ro = [{ team: "Borussia Dortmund", coach: "Markus Högner", xi: [] }];
    await coachLoop(ro, { coachOf: async () => "", log: (w, t) => logs.push([w, t]), put: () => {} });
    ok('coachOf "" -> FotMob name kept', ro[0].coach === "Markus Högner");
    ok('coachOf "" -> no mismatch log', logs.length === 0);
  }
  // 5) Disagreement, neither dict-known -> OMIT (verified-or-omitted) + mismatch log.
  {
    const logs = [];
    const ro = [{ team: "Borussia Dortmund", coach: "Markus Högner", xi: [] }];
    await coachLoop(ro, { coachOf: async () => "Some Other Coach", log: (w, t) => logs.push([w, t]), put: () => {} });
    ok('disagreement, neither dict-known -> omitted', ro[0].coach === "");
    ok('disagreement, neither dict-known -> mismatch logged', logs.length === 1);
  }
  // 6) Agreement (same playerKey, neither dict-known) -> FotMob kept, no log.
  {
    const logs = [];
    const ro = [{ team: "Nowhere FC", coach: "John Smith", xi: [] }];
    await coachLoop(ro, { coachOf: async () => "John Smith", log: (w, t) => logs.push([w, t]), put: () => {} });
    ok('agreement -> FotMob kept', ro[0].coach === "John Smith");
    ok('agreement -> no mismatch log', logs.length === 0);
  }
  // 7) Override still beats everything.
  {
    const ro = [{ team: "ASKO Kara", coach: "Vacant", xi: [] }];
    await coachLoop(ro, { coachOf: async () => "Whoever", log: () => {}, put: () => {} });
    ok('override beats everything (ASKO Kara -> Seydou Zerbo)', ro[0].coach === "Seydou Zerbo");
  }
  // 8) Both sources bad -> line absent.
  {
    const ro = [{ team: "Al Ahly", coach: "Vacant", xi: [] }];
    await coachLoop(ro, { coachOf: async () => "", log: () => {}, put: () => {} });
    ok('both sources bad -> r.coach === ""', ro[0].coach === "");
  }
  // 9) Kind "C": an unverified coach resolves to "" (never translit), how "coach-omitted".
  {
    const env = fakeEnv();
    const r = await resolveNames(["CSome Coach@@Nowhere"], env);
    ok('kind "C" unverified -> ""', r.got["CSome Coach@@Nowhere"] === "");
    ok('kind "C" unverified -> how "coach-omitted"', r.how["CSome Coach@@Nowhere"] === "coach-omitted");
    ok('plc() dict hit', plc("Samy Komsan", "Al Ahly") === "سامي قمصان");
    ok('plc() emits a {{C:...}} placeholder', plc("Unknown Coach", "X") === "{{C:Unknown Coach@@X}}");
  }
  // 10) The dangling "🎽 المدرب: " line is stripped after resolveCheap (regex copied
  // from lineupRun__0 — the strip lives at the call site, not in resolveCheap).
  {
    const env = fakeEnv();
    const out = await resolveCheap("line1\n🎽 المدرب: {{C:No Such Coach@@Nowhere}}\n\nnext", env);
    ok('resolveCheap resolves {{C:...}} to ""', out.includes("🎽 المدرب: ") && !out.includes("{{C:"));
    const stripped = out.replace(/\n🎽 المدرب: *(?=\n|$)/g, "");
    ok('strip regex removes the dangling coach line', !stripped.includes("🎽 المدرب:") && stripped.includes("line1\n\nnext"));
  }
} finally {
  globalThis.fetch = origFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
