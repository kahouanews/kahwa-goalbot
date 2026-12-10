// test-nba-summary-fix-2026-11-25.mjs — NBA morning summary dead tick (2026-11-25).
//
// ROOT CAUSE (verified in live-sync worker.js == repo main fb6b8c18):
// scheduled() computed daily=true only at 06:00/09:00/10:00 UTC, but the NBA
// branch required (daily && hU === 8) — an impossible condition since PR #19,
// so nbaSummaryTick could never fire and the 09:00 CET summary never posted
// (25 Nov: 3 finished games, zero NBA guard entries). The branch also
// swallowed the tick result, so the miss was silent.
// FIX (worker.js, scheduled() only):
//   1. daily's hour set gains 8 (and the cron-string OR-fallback gains 8 too).
//   2. the NBA branch guard-logs the tick outcome ("nba_summary": posted N
//      games via X, or skip=<reason>) — one line per day, so a future miss
//      is visible in ?review=1 instead of silent.
// This file DRIVES the real GOALBOT.scheduled (same harness as
// test-guard-log-restore-2026-11-24.mjs) — the string-level wiring check in
// test-nba-2026-11-24.mjs passed on the BROKEN code, so a real drive is the
// only proof. Run: node test-nba-summary-fix-2026-11-25.mjs
import GOALBOT, { guardFlush, nbaPhase } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    putBatched: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
const realFetch = globalThis.fetch;
const espnResp = (payload) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => payload, text: async () => JSON.stringify(payload) });
const zOk = { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) };
// Proven stub pattern (test-nba §f/§g): ESPN -> fixture, everything else -> Zernio OK.
const stubFetch = (payload) => { globalThis.fetch = async (url) => String(url).includes("espn") ? espnResp(payload) : zOk; };

// G4-01 / Q-071 G2 (2026-12-10): CLOCK PIN — the summary tick dates its
// summary from the WALL CLOCK (Date.now() - 1 day), and 9 Dec 2026 is a Cup
// semi-final day (NBA_PER_GAME), so from 10 Dec on the live "yesterday" is
// a per_game_phase skip and this file's "missed night posts 3 games"
// premise can never run. Pin the clock to 26 Nov 2026 08:00 UTC —
// yesterday (25 Nov) is a regular-phase day, the NIGHT3 fixture's night —
// so every section drives the same deterministic day. Test-only: no live
// code changes, no assertion weakened (the missed night still posts 3
// games, the 0-game night still skips no_games, the other hours stay
// silent). PinnedDate passes through constructor args, Date.UTC and
// Date.parse unchanged; only no-arg construction and Date.now() are pinned.
const RealDate = Date;
const PINNED_NOW_MS = RealDate.UTC(2026, 10, 26, 8, 0, 0);
class PinnedDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [PINNED_NOW_MS])); }
  static now() { return PINNED_NOW_MS; }
}
globalThis.Date = PinnedDate;

// ---------- ESPN fixture builders (copied compactly from test-nba-2026-11-24.mjs) ----------
function mkCompetitor(team, score, ptsLeader, pts, homeAway, period) {
  const c = { id: team.id, homeAway, winner: undefined, team: { id: team.id, displayName: team.name, shortDisplayName: team.short, abbreviation: team.abbr }, linescores: [] };
  if (score != null) c.score = String(score);
  if (ptsLeader) c.leaders = [{ name: "points", leaders: [{ displayValue: String(pts), athlete: { displayName: ptsLeader } }] }];
  for (let p = 1; p <= period; p++) c.linescores.push({ value: 25, displayValue: "25", period: p });
  return c;
}
function mkEvent(id, away, home, opts = {}) {
  const period = opts.period || 4;
  const stName = opts.status || "STATUS_FINAL", state = opts.state || "post";
  const ev = { id: String(id), date: opts.date || "2026-11-25T00:00Z", name: away.name + " at " + home.name, shortName: away.abbr + " @ " + home.abbr,
    competitions: [{ id: String(id), competitors: [mkCompetitor(away, away.score, away.star, away.pts, "away", period), mkCompetitor(home, home.score, home.star, home.pts, "home", period)],
      status: { clock: 0, displayClock: "0:00", period, type: { id: "3", name: stName, state, completed: state === "post", description: "Final", detail: stName, shortDetail: stName } } }] };
  if (state === "post") { const aw = ev.competitions[0].competitors[0], hm = ev.competitions[0].competitors[1]; const awWin = (+aw.score) > (+hm.score); aw.winner = awWin; hm.winner = !awWin; }
  return ev;
}
const T = (id, name, short, abbr) => ({ id, name, short, abbr });
// The MISSED night: real US Tue 24 Nov 2026 results (verified live 25 Nov —
// the 3 games the 09:00 CET summary should have posted, text-only).
const NIGHT3 = { events: [
  mkEvent(401910051, { ...T("19", "Orlando Magic", "Magic", "ORL"), score: 86, star: "Desmond Bane", pts: 21 }, { ...T("8", "Detroit Pistons", "Pistons", "DET"), score: 104, star: "Cade Cunningham", pts: 25 }),
  mkEvent(401910052, { ...T("27", "Washington Wizards", "Wizards", "WAS"), score: 116, star: "Jordan Poole", pts: 24 }, { ...T("2", "Boston Celtics", "Celtics", "BOS"), score: 131, star: "Jayson Tatum", pts: 41 }),
  mkEvent(401910053, { ...T("7", "Denver Nuggets", "Nuggets", "DEN"), score: 101, star: "Nikola Jokic", pts: 26 }, { ...T("6", "Dallas Mavericks", "Mavericks", "DAL"), score: 120, star: "Cooper Flagg", pts: 24 }),
] };
const EMPTY = { events: [] };

// Drive the REAL scheduled() at a UTC hour on a UTC date; await everything
// waitUntil'd (the NBA tick + the wrapper's kvFlush), then drain the guard
// buffer into this env's guard:log and return what landed.
async function drive(env, utcDate, hourUTC) {
  const pending = [];
  const ctx0 = { waitUntil: (p) => { pending.push(Promise.resolve(p)); } };
  const t = Date.UTC(utcDate[0], utcDate[1] - 1, utcDate[2], hourUTC, 0, 0);
  await GOALBOT.scheduled({ cron: "* * * * *", scheduledTime: t }, env, ctx0);
  await Promise.allSettled(pending);
  try { await guardFlush(env); } catch {}
  const log = JSON.parse((await env.STATE.get("guard:log")) || "[]");
  const claims = [...env._store.keys()].filter((k) => String(k).startsWith("nba:summary:"));
  return { log, claims };
}
const nbaLines = (log) => log.filter((l) => l.what === "nba_summary");
// nbaSummaryTick dates its summary from the WALL CLOCK (Date.now() - 1 day),
// not from event.scheduledTime — scheduledTime only routes the hour. The
// clock is pinned above to 26 Nov 2026 08:00 UTC, so the expected claim key
// is always "yesterday" relative to the PINNED clock (20261125).
const expectedDay = new Date(Date.now() - 86400000).toISOString().slice(0, 10).replace(/-/g, "");

console.log("== premise — nbaPhase for the two nights ==");
check("nbaPhase(20261125) = regular", nbaPhase("20261125") === "regular", nbaPhase("20261125"));
check("nbaPhase(20261126) = regular", nbaPhase("20261126") === "regular", nbaPhase("20261126"));

console.log("== (1) 08:00 UTC drives the summary tick — the missed night posts ==");
{
  const env = makeEnv({ ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  stubFetch(NIGHT3);
  const { log, claims } = await drive(env, [2026, 11, 26], 8); // hour routing only; usDay = wall-clock yesterday
  globalThis.fetch = realFetch;
  check(`08:00 UTC claims nba:summary:${expectedDay} (tick RAN)`, claims.includes("nba:summary:" + expectedDay), JSON.stringify(claims));
  const lines = nbaLines(log);
  check("guard log has an nba_summary line", lines.length === 1, JSON.stringify(log.map((l) => l.what)));
  check("nba_summary line says posted 3 games", lines.length === 1 && /posted 3 games/.test(lines[0].text || ""), JSON.stringify(lines));
  check("text-only path logged (template still missing, expected)", log.some((l) => l.what === "nba_card_missing"), JSON.stringify(log.map((l) => l.what)));
  check("caption reached the publisher (nba_card_missing carries it)", log.some((l) => l.what === "nba_card_missing" && /قهوة|نتائج|ديترويت|بوسطن|دالاس/.test(l.text || "")), JSON.stringify(log.filter((l) => l.what === "nba_card_missing").map((l) => (l.text || "").slice(0, 80))));
}

console.log("== (2) 08:00 UTC, 0 finished games — skip, no post, but logged ==");
{
  const env = makeEnv({ ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  stubFetch(EMPTY);
  const { log, claims } = await drive(env, [2026, 11, 27], 8); // usDay 20261125 (pinned clock)
  globalThis.fetch = realFetch;
  check("0-game night claims nothing", claims.length === 0, JSON.stringify(claims));
  const lines = nbaLines(log);
  check("guard log has an nba_summary skip line", lines.length === 1 && /skip=no_games/.test(lines[0].text || ""), JSON.stringify(lines));
}

console.log("== (3) other daily hours unchanged — NBA tick does NOT fire ==");
for (const [label, utcDate, hour] of [
  ["06:00 UTC (fixtures)", [2026, 11, 26], 6],
  ["09:00 UTC (standings)", [2026, 11, 26], 9],
  ["10:00 UTC (on-this-day)", [2026, 11, 26], 10],
]) {
  const env = makeEnv({ ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "test-key", KV_BUDGET: "false" });
  stubFetch(NIGHT3);
  const { log, claims } = await drive(env, utcDate, hour);
  globalThis.fetch = realFetch;
  check(`${label}: no nba:summary claim`, claims.length === 0, JSON.stringify(claims));
  check(`${label}: no nba_summary line`, nbaLines(log).length === 0, JSON.stringify(nbaLines(log)));
}

console.log("== (4) source-level — daily includes 8, NBA branch logs its outcome ==");
{
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("./worker.js", "utf8");
  const sched = src.slice(src.indexOf("async scheduled(event"), src.indexOf("async _fetchMain"));
  check("daily hour set includes 8", /hU === 6 \|\| hU === 8 \|\| hU === 9 \|\| hU === 10/.test(sched), "hour set without 8");
  check("daily cron-string fallback includes 8", sched.includes('"0 6,8,9,10 * * *"'), "cron string without 8");
  check("NBA branch calls nbaSummaryTick at hU 8", /daily && hU === 8/.test(sched) && sched.includes("nbaSummaryTick(env)"), "no daily && hU === 8 branch");
  check("NBA branch guard-logs the tick outcome", sched.includes("nba_summary") && sched.includes("guardLog(env, \"nba_summary\""), "no nba_summary guard log in the branch");
  check("other daily branches untouched (06/09/10)", /daily && hU === 6/.test(sched) && /daily && hU === 9/.test(sched) && /daily && hU !== 10/.test(sched), "daily branches changed");
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
