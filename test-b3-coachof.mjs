// test-b3-coachof.mjs — B3 §4.3 merged (Opus 6 + Fable coachof).
// coachOf with stubbed fetch and a recording env.
// KNOWN LIMITATION (D-B3-3 sweep, 691 teams): the suffix title gate still false-accepts
// 10 different-club pairs where the team name is a suffix of another club's name —
// AC Milan / Milan -> Inter Milan, Al Ahli / Al Ahli SFC / Al-Ahli -> Shabab Al Ahli,
// Guinea -> Equatorial Guinea / Papua New Guinea, Ireland -> Northern Ireland,
// Port FC -> Shanghai Port, Samoa -> American Samoa. Containment false-accepts 51, so
// suffix is the safer rule, but these 10 are documented, not hidden. A future fix could
// consult the team's league/country before accepting a suffix hit.
import { coachOf, teamKey } from "./worker.js";
let pass = 0, fail = 0;
const ok = (n, c) => { console.log((c ? "PASS" : "FAIL") + " " + n); c ? pass++ : fail++; };

const origFetch = globalThis.fetch;
const fakeEnv = (seed = {}) => {
  const mem = new Map(Object.entries(seed));
  const gets = [], puts = [];
  return { _mem: mem, gets, puts, STATE: { get: async (k) => { gets.push(k); return mem.has(k) ? mem.get(k) : null; }, put: async (k, v, o) => { puts.push([k, v, o]); mem.set(k, v); } } };
};
const INFOBOX = "{{Infobox football club\n| manager = [[Niko Kovač]]\n}}";
const NO_INFOBOX = "Some text\n| manager = [[Niko Kovač]]\n";
// fetch stub: scenario.searchTitles = titles for the search call; scenario.parseText =
// wikitext for the parse call; scenario.throwOnSearch makes the search throw.
const stubFetch = (scenario, seen) => async (url) => {
  const u = String(url);
  seen.push(u);
  if (u.includes("list=search")) {
    if (scenario.throwOnSearch) throw new Error("network down");
    return { ok: true, json: async () => ({ query: { search: (scenario.searchTitles || []).map((t) => ({ title: t })) } }) };
  }
  if (u.includes("action=parse")) {
    return { ok: true, json: async () => ({ parse: { wikitext: { "*": scenario.parseText ?? INFOBOX } } }) };
  }
  return { ok: true, json: async () => ({}) };
};

try {
  // 1) Rekey: the cache key is "coach3:" + teamKey(team).k — no coach2: key is ever read
  // or written. "Borussia Dortmund" and "Dortmund" are DIFFERENT teamKey values, so they
  // cache under different coach3: keys (a cache split, not a correctness bug: the lineup
  // loop always passes FotMob's full team name, and coachOf's title gate accepts the full
  // title for the short name). Same spelling twice -> cache hit (1 put, 1 parse).
  {
    const seen = [];
    globalThis.fetch = stubFetch({ searchTitles: ["Borussia Dortmund"] }, seen);
    const env = fakeEnv();
    const a = await coachOf(env, "Borussia Dortmund");
    const b = await coachOf(env, "Borussia Dortmund");
    ok('rekey: "Borussia Dortmund" reads coach3:borussia dortmund', env.gets.includes("coach3:borussia dortmund"));
    ok('rekey: second call hits the cache (1 put, 1 parse)', env.puts.length === 1 && seen.filter((u) => u.includes("action=parse")).length === 1);
    ok('rekey: no coach2: key read or written', ![...env.gets, ...env.puts.map(([k]) => k)].some((k) => k.startsWith("coach2:")));
    ok('rekey: found name is Niko Kovač', a === "Niko Kovač" && b === "Niko Kovač");
    ok('TTL: found name writes 86400', env.puts.some(([, , o]) => o && o.expirationTtl === 86400));
    const env2 = fakeEnv();
    const c = await coachOf(env2, "Dortmund");
    ok('rekey: "Dortmund" caches under its own coach3:dortmund key', env2.puts.some(([k]) => k === "coach3:dortmund"));
    ok('rekey: short spelling still resolves via the title gate', c === "Niko Kovač");
  }
  // 2) TTL: an empty result writes 21600.
  {
    globalThis.fetch = stubFetch({ searchTitles: [] }, []);
    const env = fakeEnv();
    const v = await coachOf(env, "Borussia Dortmund");
    ok('TTL: empty result writes "" with 21600', v === "" && env.puts.some(([k, val, o]) => k === "coach3:borussia dortmund" && val === "" && o && o.expirationTtl === 21600));
  }
  // 3) A thrown fetch writes nothing at all (chunk05 P1-11, unchanged).
  {
    globalThis.fetch = stubFetch({ throwOnSearch: true }, []);
    const env = fakeEnv();
    const v = await coachOf(env, "Borussia Dortmund");
    ok('failed lookup writes nothing', v === "" && env.puts.length === 0);
  }
  // 4) Read-validate: a cached "Vacant" is refused, no fetch is made.
  {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return { ok: true, json: async () => ({}) }; };
    const env = fakeEnv({ "coach3:borussia dortmund": "Vacant" });
    const v = await coachOf(env, "Borussia Dortmund");
    ok('read-validate: cached "Vacant" returns ""', v === "");
    ok('read-validate: no fetch on a cached bad value', calls === 0);
  }
  // 5) Title gate: women / II / season titles are skipped; only the club page is parsed.
  {
    const seen = [];
    globalThis.fetch = stubFetch({ searchTitles: ["Borussia Dortmund (women)", "Borussia Dortmund II", "2026–27 Borussia Dortmund season", "Borussia Dortmund"] }, seen);
    const env = fakeEnv();
    const v = await coachOf(env, "Borussia Dortmund");
    const parses = seen.filter((u) => u.includes("action=parse"));
    ok('title gate: parse called for "Borussia Dortmund" only', parses.length === 1 && parses[0].includes(encodeURIComponent("Borussia Dortmund")));
    ok('title gate: women/II/season skipped, manager found', v === "Niko Kovač");
  }
  // 6) Suffix, not equality: team "Dortmund", title "Borussia Dortmund" is accepted.
  {
    globalThis.fetch = stubFetch({ searchTitles: ["Borussia Dortmund"] }, []);
    const env = fakeEnv();
    const v = await coachOf(env, "Dortmund");
    ok('suffix: "Dortmund" accepts "Borussia Dortmund"', v === "Niko Kovač");
  }
  // 7) Remo hole is closed: team "Remo", title "Remo Stars F.C." is rejected, no parse.
  {
    const seen = [];
    globalThis.fetch = stubFetch({ searchTitles: ["Remo Stars F.C."] }, seen);
    const env = fakeEnv();
    const v = await coachOf(env, "Remo");
    ok('Remo: "Remo Stars F.C." rejected (no parse fetch)', v === "" && !seen.some((u) => u.includes("action=parse")));
    ok('Remo: empty result cached 6h', env.puts.some(([k, val, o]) => k === "coach3:remo" && val === "" && o && o.expirationTtl === 21600));
  }
  // 8) Infobox: a manager line without a club/national-team infobox yields "".
  {
    globalThis.fetch = stubFetch({ searchTitles: ["Borussia Dortmund"], parseText: NO_INFOBOX }, []);
    const env = fakeEnv();
    const v = await coachOf(env, "Borussia Dortmund");
    ok('infobox: page without {{Infobox football club}} yields ""', v === "");
  }
  // 9) National-team path: "France national football team" is tried first and accepted.
  {
    const seen = [];
    globalThis.fetch = stubFetch({ searchTitles: ["France national football team"] }, seen);
    const env = fakeEnv();
    const v = await coachOf(env, "France");
    ok('NT: first search is "<team> national football team"', seen.some((u) => u.includes("list=search") && u.includes(encodeURIComponent("France national football team"))));
    ok('NT: "France national football team" accepted (prefix + national)', v === "Niko Kovač");
  }
  // 10) teamKey sanity: the two spellings are different keys — the rekey unifies the
  // PREFIX (coach2: -> coach3:), not the spellings (see test 1).
  ok('teamKey("Borussia Dortmund").k = "borussia dortmund", teamKey("Dortmund").k = "dortmund"',
    teamKey("Borussia Dortmund").k === "borussia dortmund" && teamKey("Dortmund").k === "dortmund");
} finally {
  globalThis.fetch = origFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
