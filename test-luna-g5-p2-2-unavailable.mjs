// test-luna-g5-p2-2-unavailable.mjs — Luna N-P2-2: surname-only unavailable
// checks pooled BOTH teams' surnames into one set, so a valid starter was
// rejected when an unavailable player on the OTHER team (or a same-surname
// teammate) shared his surname. The fix keeps unavailable identities scoped
// to their team (fmUnavailableNames now carries .byTeam) and compares
// normalized full identities/aliases; a surname counts only when it uniquely
// identifies one unavailable player within that team AND the name tokens are
// compatible (a spelling variant, e.g. "Juan Elordi" vs "Juan Manuel Elordi").
import { fmUnavailableHit, fmUnavailableNames } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const xi = (...names) => names.map((n) => ({ n, j: 1, pos: "M" }));
// Build the fmUnavailableNames-shaped Set by hand (same .byTeam the helper
// attaches): home team has unavailable "Mohamed Salah", away team none.
const mkUn = (teams) => {
  const s = new Set();
  const byTeam = new Map();
  for (const [tk, names] of Object.entries(teams)) {
    const ent = { full: new Set(), bySurname: new Map() };
    for (const n of names) {
      const k = n.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      ent.full.add(k);
      const sur = k.split(" ").pop();
      if (!ent.bySurname.has(sur)) ent.bySurname.set(sur, new Set());
      ent.bySurname.get(sur).add(k);
      s.add(sur);
    }
    byTeam.set(tk, ent);
  }
  s.byTeam = byTeam;
  return s;
};

// (1) Headline case: unavailable "Mohamed Salah" on the HOME team; the AWAY
// XI starts "Ahmed Salah" — a valid starter, different person, same surname.
{
  const un = mkUn({ "al ahly": ["Mohamed Salah"], "zamalek": [] });
  const r = [{ team: "Al Ahly", xi: xi("Trezeguet") }, { team: "Zamalek", xi: xi("Ahmed Salah") }];
  check("N-P2-2 cross-team same surname: away starter Ahmed Salah is NOT rejected", fmUnavailableHit(un, r) === false);
}
// (2) Same-team same-surname different person: unavailable "Mohamed Salah",
// starter "Ahmed Salah" on the SAME team — still a different person.
{
  const un = mkUn({ "al ahly": ["Mohamed Salah"] });
  const r = [{ team: "Al Ahly", xi: xi("Ahmed Salah") }];
  check("N-P2-2 same-team same-surname stranger is NOT rejected", fmUnavailableHit(un, r) === false);
}
// (3) True hit: the unavailable player himself starts.
{
  const un = mkUn({ "al ahly": ["Mohamed Salah"] });
  const r = [{ team: "Al Ahly", xi: xi("Mohamed Salah") }];
  check("true hit: unavailable starter himself still rejected", fmUnavailableHit(un, r) === true);
}
// (4) Spelling variant: FotMob "Juan Manuel Elordi" unavailable, ESPN lists
// the starter as "Juan Elordi" (middle name dropped) — same player, hit.
{
  const un = mkUn({ "boca juniors": ["Juan Manuel Elordi"] });
  const r = [{ team: "Boca Juniors", xi: xi("Juan Elordi") }];
  check("spelling variant (dropped middle name) still hits", fmUnavailableHit(un, r) === true);
}
// (5) Two unavailable players share a surname in one team: the surname alone
// never identifies one of them — only a full-identity match counts.
{
  const un = mkUn({ "river plate": ["Luis Ruiz", "Carlos Ruiz"] });
  const r = [{ team: "River Plate", xi: xi("Pedro Ruiz") }];
  check("N-P2-2 shared surname in one team: third Ruiz is NOT rejected", fmUnavailableHit(un, r) === false);
  const r2 = [{ team: "River Plate", xi: xi("Luis Ruiz") }];
  check("shared surname: the full-name match still hits", fmUnavailableHit(un, r2) === true);
}
// (6) Legacy pooled Set without .byTeam falls back to the old check (the
// guard is never silently dropped for an old producer).
{
  const legacy = new Set(["florentin"]);
  const r = [{ team: "Boca Juniors", xi: xi("Florentin") }];
  check("legacy pooled set still hits (fallback)", fmUnavailableHit(legacy, r) === true);
  check("empty/null unavailable never hits", fmUnavailableHit(null, r) === false && fmUnavailableHit(new Set(), r) === false);
}

// (7) fmUnavailableNames end to end (mocked FotMob): the pooled Set keeps its
// old shape for existing callers, AND .byTeam scopes each name to its team.
{
  const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");
  const day = ymdOf(Date.now());
  const bundle = { leagues: [{ name: "Liga Profesional - Clausura", ccode: "ARG", matches: [
    { id: 777001, home: { name: "Boca Juniors" }, away: { name: "Independiente Rivadavia" },
      status: { utcTime: new Date(Date.now() + 3600000).toISOString(), started: false, finished: false } },
  ] }] };
  const det = { content: { lineup: { lineupType: "standard",
    homeTeam: { name: "Boca Juniors", starters: [], unavailable: [{ name: "Milton Florentín" }] },
    awayTeam: { name: "Independiente Rivadavia", starters: [], unavailable: [{ name: "Juan Belmonte" }] } } } };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/matches")) return { ok: true, json: async () => bundle };
    if (u.includes("fotmob.com/api/data/matchDetails")) return { ok: true, json: async () => det };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const env = {};
  const un = await fmUnavailableNames(env, "Boca Juniors", "Independiente Rivadavia", day);
  check("fmUnavailableNames pooled set keeps old shape (surnames)", !!un && un.has("florentin") && un.has("belmonte"), JSON.stringify(un && [...un]));
  check("fmUnavailableNames carries .byTeam", !!un && un.byTeam instanceof Map, typeof (un && un.byTeam));
  check("byTeam scopes Florentín to Boca only",
    !!un && un.byTeam.get("boca juniors")?.full.has("milton florentin") && !un.byTeam.get("independiente rivadavia")?.full.has("milton florentin"),
    JSON.stringify(un && [...un.byTeam.keys()]));
  check("N-P2-2 via helper: Rivadavia starter Belmonte is unavailable, Boca starter Florentín is not in Rivadavia's list",
    !!un && fmUnavailableHit(un, [{ team: "Independiente Rivadavia", xi: xi("Juan Belmonte") }]) === true
    && fmUnavailableHit(un, [{ team: "Boca Juniors", xi: xi("Juan Belmonte") }]) === false);
  // League filter (N-P1-9, same resolver): a wrong-league twin must not resolve.
  const unWrong = await fmUnavailableNames(env, "Boca Juniors", "Independiente Rivadavia", day, "bra.1");
  check("wrong league key -> null (no cross-league twin)", unWrong === null, JSON.stringify(unWrong && [...unWrong]));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
