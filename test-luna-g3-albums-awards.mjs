// test-luna-g3-albums-awards.mjs — Luna re-audit wave, group G3:
//   N-P0-5  failed queued round albums removed before delivery, never retried
//   N-P0-6  TOTW can publish from an incomplete matchweek
//   N-P1-10 UEFA POTW parser does not parse the hub's actual HTML
//   N-P1-11 a missed matchweek is never revisited
//
// Run: node test-luna-g3-albums-awards.mjs  (stubbed fetch + in-memory STATE,
// no live calls). Every section pins the fixed behaviour AND the pre-fix
// failure it replaces, so the same file FAILS on current main (negative
// control) and PASSES on the patched worker.
//
// Fixture provenance:
//   - HUB_REAL is the live UEFA hub markup VERIFIED 27 Nov 2026 (HTTP 200,
//     84,903 B, UA KahwaBot/1.0): <h3>Matchday 1</h3><p>Ferran Torres
//     (<b><a>Paris</a></b><a> 6-1 S. Bratislava</a>)</p> etc. — the winner's
//     club nested in <a> inside <b>, home- and away-winner layouts (MD1/MD3
//     home, MD2/MD4 away). The OLD parser turned every <a> into a newline,
//     so none of these four rounds parsed.
//   - HUB_OLD is the pre-existing saved shape (plain <b>, no <a>) from
//     test-weekly-awards-2026-11-26.mjs — the new parser must still read it.
//   - The MD5 Gordon line is the same synthetic-in-hub-shape line as
//     test-potw-ua-fix-2026-11-26.mjs (Gordon/Barcelona/Sabah resolve).
import { uefaPotwParse, uefaPotwFetch, fmTotwFromDetails, fmTotwPick,
  awardsRound, awardsTick, albDrain, albQueue, publishAlbum,
  ALB_MAX_TRIES, ALB_RETRY_MS, AWARDS_CURSOR_KEY, AWARDS_BACKFILL_MAX } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };
const eq = (name, got, want) => ok(name, got === want, "got " + JSON.stringify(got) + " want " + JSON.stringify(want));

// ---------- mock env (Map KV + STATE.raw; KV_BUDGET "false" skips the
// KV-budget gate in claimOnce) — same pattern as test-dup-goal-fix.mjs ----------
function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _o) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { KV_BUDGET: "false", BUFFER_ON: "true", BUFFER_KEY: "test", DAILY_CAP: "200", ENABLED: "true", ...vars, STATE, _store: store };
}
const getQ = async (env) => JSON.parse((await env.STATE.get("albq")) || "[]");
const IMG = "https://res.cloudinary.com/kahwa/image/upload/v1/table.jpg";
const ALBUM_MSG = "جدول الدوري الإنجليزي بعد الجولة الخامسة"; // Arabic-only: a Latin suffix trips guardText "latin-letters"
const ALBUM_N = ["الأولى", "الثانية", "الثالثة", "الرابعة", "الخامسة", "السادسة", "السابعة"]; // per-test distinct body (distinct pub: claim)

// ---------- fetch stub: modes switched per section ----------
let bufferMode = "ok"; // "ok" | "fail" | "budget"
let hubMode = "real"; // "real" | "old" | "nobody" | "err500" | "md5"
let leaguesPayload = null; // set per test: {fixtures:{fixtureInfo:{activeRound:{roundId}}, allMatches:[...]}}
let detailsById = null; // set per test: Map id -> details object (or null = 404)
const HUB_REAL = `<html><body><h2>Player of the Week</h2>
<h3>Matchday 1</h3><p>Ferran Torres (<b><a href="/x">Paris</a></b><a href="/y"> 6-1 S. Bratislava</a>)</p>
<p>Watch Ferran Torres' Paris hat-trick</p>
<h3>Matchday 2</h3><p>Bradley Barcola (<a href="/x">LASK 3-6 <b>Liverpool</b></a>)</p>
<h3>Matchday 3</h3><p>Phil Foden (<b><a href="/x">Manchester City</a></b><a href="/y"> 5-1 AEK Athens</a>)</p>
<h3>Matchday 4</h3><p>Tasos Douvikas (<a href="/x">Lens 1-9 <b>Como</b></a>)</p>
</body></html>`;
const HUB_OLD = `<h2>Player of the Week</h2>
<h3>Matchday 1</h3><p>Ferran Torres (<b>Paris</b> 6-1 S. Bratislava)</p>
<h3>Matchday 2</h3><p>Bradley Barcola (LASK 3-6 <b>Liverpool</b>)</p>
<h3>Matchday 3</h3><p>Phil Foden (<b>Manchester City</b> 5-1 AEK Athens)</p>
<h3>Matchday 4</h3><p>Tasos Douvikas (Lens 1-9 <b>Como</b>)</p>
<h3>Matchday 5</h3><p>Anthony Gordon (Sabah 1-4 <b>Barcelona</b>)</p>`;
const HUB_MD5 = `<h2>Player of the Week</h2>
<h3>Matchday 5</h3><p>Anthony Gordon (Sabah 1-4 <b>Barcelona</b>)</p>`;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("api.buffer.com")) {
    if (bufferMode === "budget") throw new Error("Too many subrequests (simulated budget exhaustion)");
    if (bufferMode === "fail") return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: null } }, errors: [{ message: "boom" }] }), text: async () => "" };
    return { ok: true, status: 200, json: async () => ({ data: { createPost: { post: { id: "b1", status: "sent" } } } }), text: async () => "" };
  }
  if (u.includes("uefa.com")) {
    if (hubMode === "err500") return { ok: false, status: 500, text: async () => "", json: async () => ({}) };
    if (hubMode === "nobody") return { ok: true, status: 200, text: async () => "<h3>Matchday 5</h3><p>Coming soon</p>", json: async () => { throw new Error("not json"); } };
    const html = hubMode === "old" ? HUB_OLD : hubMode === "md5" ? HUB_MD5 : HUB_REAL;
    return { ok: true, status: 200, text: async () => html, json: async () => { throw new Error("not json"); } };
  }
  if (u.includes("fotmob.com/api/data/leagues")) {
    return { ok: true, status: 200, json: async () => leaguesPayload, text: async () => JSON.stringify(leaguesPayload) };
  }
  if (u.includes("matchDetails?matchId=")) {
    const id = new URL(u).searchParams.get("matchId");
    const det = detailsById ? detailsById.get(String(id)) : null;
    return det ? { ok: true, status: 200, json: async () => det, text: async () => JSON.stringify(det) }
      : { ok: false, status: 404, json: async () => ({}), text: async () => "" };
  }
  throw new Error("live fetch forbidden in this test: " + u);
};

// ---------- helpers ----------
const mkLeagues = (activeRound, rounds) => ({ // rounds: {roundNo: [{id, finished}]}; finished omitted = no status (legacy shape)
  fixtures: { fixtureInfo: { activeRound: { roundId: String(activeRound) } },
    allMatches: Object.entries(rounds).flatMap(([rn, ms]) => ms.map((m) => ({ id: m.id, round: String(rn), ...(m.finished === undefined ? {} : { status: { finished: m.finished, started: true, cancelled: false } }) }))) },
});
const ids18 = (prefix) => Array.from({ length: 18 }, (_, i) => ({ id: `${prefix}-${String(i + 1).padStart(2, "0")}`, finished: true }));
const mkDet = (finished, withLineup = false) => ({
  ...(finished === undefined ? {} : { header: { status: { finished, started: true, cancelled: false } } }),
  content: { lineup: withLineup ? { homeTeam: { name: "Paris", starters: [] }, awayTeam: { name: "Lens", starters: [] } } : undefined, playerStats: {} },
});
const gkDet = (finished, name, rating) => ({
  ...(finished === undefined ? {} : { header: { status: { finished, started: true, cancelled: false } } }),
  content: { lineup: { homeTeam: { name: "Paris", starters: [{ id: 1, name, positionId: 11, usualPlayingPositionId: 0, performance: { rating } }] }, awayTeam: { name: "Lens", starters: [] } }, playerStats: {} },
});

// ================= N-P1-10: UEFA POTW parser =================
console.log("== N-P1-10: UEFA POTW parser reads the hub's real HTML ==");
{
  const r = uefaPotwParse(HUB_REAL);
  eq("real markup: MD1 winner", r[1] && r[1].name, "Ferran Torres");
  eq("real markup: MD1 club (home, <b><a>)", r[1] && r[1].club, "Paris");
  eq("real markup: MD1 opp", r[1] && r[1].opp, "S. Bratislava");
  eq("real markup: MD1 scoreWin home", r[1] && r[1].scoreWin, "6-1");
  eq("real markup: MD1 winnerAway false", r[1] && r[1].winnerAway, false);
  eq("real markup: MD2 club (away, <a><b>)", r[2] && r[2].club, "Liverpool");
  eq("real markup: MD2 opp", r[2] && r[2].opp, "LASK");
  eq("real markup: MD2 scoreWin flipped", r[2] && r[2].scoreWin, "6-3");
  eq("real markup: MD2 winnerAway true", r[2] && r[2].winnerAway, true);
  eq("real markup: MD3 club", r[3] && r[3].club, "Manchester City");
  eq("real markup: MD3 scoreWin", r[3] && r[3].scoreWin, "5-1");
  eq("real markup: MD4 club (away)", r[4] && r[4].club, "Como");
  eq("real markup: MD4 scoreWin flipped", r[4] && r[4].scoreWin, "9-1");
  eq("real markup: MD4 winnerAway true", r[4] && r[4].winnerAway, true);
  eq("real markup: all 4 rounds parsed (old parser: 0)", Object.keys(r).length, 4);
}
{
  const r = uefaPotwParse(HUB_OLD); // plain <b>, no <a> — must keep working
  eq("old shape: MD1 still parses", r[1] && r[1].name, "Ferran Torres");
  eq("old shape: MD5 Gordon still parses", r[5] && r[5].name, "Anthony Gordon");
  eq("old shape: MD5 scoreWin flipped", r[5] && r[5].scoreWin, "4-1");
  eq("old shape: 5 rounds", Object.keys(r).length, 5);
}
{
  eq("no-bold line skipped, never guessed", uefaPotwParse("<h3>Matchday 1</h3><p>John Doe (TeamA 2-0 TeamB)</p>")[1], undefined);
  eq("no Matchday -> empty", Object.keys(uefaPotwParse("<html><body>hello</body></html>")).length, 0);
  eq("empty input -> empty", Object.keys(uefaPotwParse("")).length, 0);
}
{
  hubMode = "real";
  const env = makeEnv({});
  const f = await uefaPotwFetch(env);
  eq("fetch real hub: rounds present", !!f.rounds, true);
  eq("fetch real hub: MD1 winner", f.rounds && f.rounds[1] && f.rounds[1].name, "Ferran Torres");
  hubMode = "nobody";
  const fn = await uefaPotwFetch(env);
  eq("fetch hub with Matchday but zero parseable rounds -> potw_parse_empty (not a silent empty map)", fn.err, "potw_parse_empty");
  hubMode = "err500";
  const f5 = await uefaPotwFetch(env);
  eq("fetch 500 -> potw_hub_http_500", f5.err, "potw_hub_http_500");
  hubMode = "real";
}

// ================= N-P0-6: TOTW from a complete matchweek only =================
console.log("== N-P0-6: TOTW requires every fixture finished ==");
{
  const cands = fmTotwFromDetails([
    gkDet(true, "Finished Keeper", 8.0),
    gkDet(false, "Unfinished Keeper", 9.9), // postponed match: top rating, must NOT enter the XI pool
    gkDet(undefined, "Legacy Keeper", 7.5), // no header at all: legacy/synthetic data, admitted
  ]);
  eq("fmTotwFromDetails: unfinished fixture contributes 0 candidates", cands.filter((c) => c.name === "Unfinished Keeper").length, 0);
  eq("fmTotwFromDetails: finished + legacy admitted", cands.length, 2);
  eq("fmTotwFromDetails: best admitted rating is 8.0, not the postponed 9.9", Math.max(...cands.map((c) => c.rating)), 8.0);
}
{
  // awardsRound: one postponed fixture among 18 -> refuse the round
  leaguesPayload = mkLeagues(6, { 5: ids18("m5").map((m, i) => (i === 3 ? { ...m, finished: false } : m)) });
  const env = makeEnv({});
  const r = await awardsRound(env);
  eq("awardsRound: 17/18 finished -> err awards_round_unfinished_1", r.err, "awards_round_unfinished_1");
  eq("awardsRound: unfinished count reported", r.finished, 17);
  leaguesPayload = mkLeagues(6, { 5: ids18("m5") });
  const r2 = await awardsRound(env);
  eq("awardsRound: 18/18 finished -> round 5", r2.round, 5);
  eq("awardsRound: 18/18 finished -> 18 ids", (r2.ids || []).length, 18);
  leaguesPayload = mkLeagues(6, { 5: ids18("m5").map((m) => ({ id: m.id })) }); // no status at all (repo fixture shape): admitted
  const r3 = await awardsRound(env);
  eq("awardsRound: status-less entries admitted (legacy shape)", r3.round, 5);
}
{
  // awardsTick TOTW gate: 17 finished details + 1 unfinished -> defer, no post, no totw key
  leaguesPayload = mkLeagues(6, { 5: ids18("m5") });
  const ms = ids18("m5");
  detailsById = new Map(ms.map((m, i) => [m.id, mkDet(i === 3 ? false : true)]));
  hubMode = "err500"; // POTW fails fast so the TOTW path is isolated
  bufferMode = "ok";
  const env = makeEnv({});
  const out = await awardsTick(env, {});
  eq("awardsTick: unfinished detail -> totw err totw_round_unfinished_1", out.totw && out.totw.err, "totw_round_unfinished_1");
  eq("awardsTick: unfinished detail -> no totw dedupe key written", await env.STATE.get("awards:totw:2026-27:5"), null);
  // Control: all 18 finished (empty lineups) -> the gate PASSES and picking runs (slot-short, not unfinished)
  // Fresh env: fmDetails caches per-env (one invocation), so the unfinished
  // detail from the tick above would be served again from cache.
  detailsById = new Map(ms.map((m) => [m.id, mkDet(true)]));
  const env2 = makeEnv({});
  const out2 = await awardsTick(env2, {});
  eq("awardsTick: all finished -> gate passes (picking runs, slot-short)", out2.totw && out2.totw.err, "totw_slot_short_GK");
  hubMode = "real";
}

// ================= N-P0-5: failed queued albums are retained + retried =================
console.log("== N-P0-5: failed queued albums retained until delivered ==");
{
  // Fail -> retained with backoff; not due yet -> null; due again -> success posts it
  bufferMode = "fail";
  const env = makeEnv({});
  const t0 = Date.now();
  await env.STATE.put("albq", JSON.stringify([{ key: "t2r:ucl:5:g3a1", images: [IMG], message: ALBUM_MSG + " " + ALBUM_N[0], made: t0, due: 0 }]));
  const d1 = await albDrain(env, t0);
  eq("fail 1st: via fail", d1 && d1.via, "fail");
  eq("fail 1st: retained for retry", d1 && d1.retry, true);
  eq("fail 1st: tries=1", d1 && d1.tries, 1);
  eq("fail 1st: nextDue = t0+15m", d1 && d1.nextDue, new Date(t0 + ALB_RETRY_MS * 1).toISOString());
  let q = await getQ(env);
  eq("fail 1st: queue still holds the item", q.length, 1);
  eq("fail 1st: queue item due pushed to t0+15m", q[0] && q[0].due, t0 + ALB_RETRY_MS * 1);
  eq("fail 1st: too early -> null (backoff respected)", await albDrain(env, t0 + 5 * 60000), null);
  bufferMode = "ok";
  const d2 = await albDrain(env, t0 + 16 * 60000);
  eq("retry after backoff: via chain (actually posted)", d2 && d2.via, "chain");
  eq("retry after backoff: queue empty", (await getQ(env)).length, 0);
}
{
  // Bounded retries: 4 failed attempts total, then a loud drop — never infinite
  bufferMode = "fail";
  const env = makeEnv({});
  const t0 = Date.now();
  await env.STATE.put("albq", JSON.stringify([{ key: "t2r:ucl:5:g3a2", images: [IMG], message: ALBUM_MSG + " " + ALBUM_N[1], made: t0, due: 0 }]));
  const a1 = await albDrain(env, t0);
  const a2 = await albDrain(env, t0 + 16 * 60000);
  const a3 = await albDrain(env, t0 + 47 * 60000);
  const a4 = await albDrain(env, t0 + 93 * 60000);
  eq("exhaustion: tries climb 1,2,3", [a1 && a1.tries, a2 && a2.tries, a3 && a3.tries].join(","), "1,2,3");
  eq("exhaustion: 4th attempt drops", a4 && a4.dropped, "retries_exhausted");
  eq("exhaustion: 4th attempt still reports fail", a4 && a4.via, "fail");
  eq("exhaustion: queue empty after drop", (await getQ(env)).length, 0);
  eq("exhaustion: ALB_MAX_TRIES is 4 (1 + 3 retries)", ALB_MAX_TRIES, 4);
}
{
  // "budget" (subrequest exhaustion) releases the alb: claim, so the retry
  // can REALLY post — on old code the retry returned "dup" for an album
  // that never went out (claim held by the budget path).
  bufferMode = "budget";
  const env = makeEnv({});
  const t0 = Date.now();
  await env.STATE.put("albq", JSON.stringify([{ key: "t2r:ucl:5:g3a3", images: [IMG], message: ALBUM_MSG + " " + ALBUM_N[2], made: t0, due: 0 }]));
  const b1 = await albDrain(env, t0);
  eq("budget 1st: via budget", b1 && b1.via, "budget");
  eq("budget 1st: retained for retry", b1 && b1.retry, true);
  bufferMode = "ok";
  const b2 = await albDrain(env, t0 + 16 * 60000);
  eq("budget retry: via chain (NOT dup — the claim was released)", b2 && b2.via, "chain");
  eq("budget retry: queue empty", (await getQ(env)).length, 0);
}
{
  // "dup" counts as delivered (already claimed/posted elsewhere): removed, not retried
  bufferMode = "ok";
  const env = makeEnv({});
  const t0 = Date.now();
  await env.STATE.put("alb:t2r:ucl:5:g3a4", "1"); // claim already held
  await env.STATE.put("albq", JSON.stringify([{ key: "t2r:ucl:5:g3a4", images: [IMG], message: ALBUM_MSG + " " + ALBUM_N[3], made: t0, due: 0 }]));
  const d = await albDrain(env, t0);
  eq("dup: via dup", d && d.via, "dup");
  eq("dup: queue empty (delivered elsewhere)", (await getQ(env)).length, 0);
}
{
  // Permanent refusal (bad_images: not a Cloudinary URL) drops loudly, no retry loop
  bufferMode = "ok";
  const env = makeEnv({});
  const t0 = Date.now();
  await env.STATE.put("albq", JSON.stringify([{ key: "t2r:ucl:5:g3a5", images: ["https://example.com/not-cloudinary.jpg"], message: ALBUM_MSG + " " + ALBUM_N[4], made: t0, due: 0 }]));
  const d = await albDrain(env, t0);
  eq("permanent: via bad_images", d && d.via, "bad_images");
  eq("permanent: dropped, not retried", d && d.dropped, "permanent:bad_images");
  eq("permanent: queue empty", (await getQ(env)).length, 0);
}
{
  // Dry run never mutates the queue; staleness still drops
  bufferMode = "fail";
  const env = makeEnv({});
  const t0 = Date.now();
  await env.STATE.put("albq", JSON.stringify([{ key: "t2r:ucl:5:g3a6", images: [IMG], message: ALBUM_MSG + " " + ALBUM_N[5], made: t0, due: 0 }]));
  const d = await albDrain(env, t0, true);
  eq("dry: via dry", d && d.via, "dry");
  eq("dry: queue untouched", (await getQ(env)).length, 1);
  const env2 = makeEnv({});
  await env2.STATE.put("albq", JSON.stringify([{ key: "t2r:ucl:5:g3a7", images: [IMG], message: ALBUM_MSG + " " + ALBUM_N[6], made: t0 - 15 * 3600000, due: 0 }]));
  const s = await albDrain(env2, t0);
  eq("stale: >14h drops", s && s.skip, "stale (>14h)");
  eq("stale: queue empty", (await getQ(env2)).length, 0);
}

// ================= N-P1-11: missed matchweeks are revisited =================
console.log("== N-P1-11: missed matchweeks revisited via cursor ==");
{
  // No cursor (first run) -> latest round, never a pre-go-live round (MD5 protection)
  leaguesPayload = mkLeagues(6, { 5: ids18("m5"), 4: ids18("m4") });
  const env = makeEnv({});
  const r = await awardsRound(env);
  eq("no cursor: round is latest (5), not an older unposted round", r.round, 5);
  eq("no cursor: cursorSet false", r.cursorSet, false);
  eq("no cursor: not a backfill", r.backfill, false);
}
{
  // Real post advances the cursor: POTW posts (Buffer ok), TOTW dup -> cursor 5 -> 6
  leaguesPayload = mkLeagues(6, { 5: ids18("m5") });
  hubMode = "md5";
  bufferMode = "ok";
  detailsById = null;
  const env = makeEnv({});
  await env.STATE.put("awards:totw:2026-27:5", "1"); // TOTW already posted
  const out = await awardsTick(env, {});
  eq("real post: round 5", out.round, 5);
  eq("real post: POTW posted via Buffer", out.potw && out.potw.posted, true);
  eq("real post: TOTW dup", out.totw && out.totw.dup, true);
  eq("real post: cursor advanced to 6", await env.STATE.get(AWARDS_CURSOR_KEY), "6");
  hubMode = "real";
}
{
  // Backfill: cursor 5, latest 6 -> oldest pending (5) first, then 6; both dup (pre-seeded) -> cursor 7
  leaguesPayload = mkLeagues(7, { 5: ids18("m5"), 6: ids18("m6") });
  hubMode = "md5";
  bufferMode = "ok";
  const env = makeEnv({});
  await env.STATE.put(AWARDS_CURSOR_KEY, "5");
  for (const rn of [5, 6]) { await env.STATE.put(`awards:potw:2026-27:${rn}`, "1"); await env.STATE.put(`awards:totw:2026-27:${rn}`, "1"); }
  const o1 = await awardsTick(env, {});
  eq("backfill: first tick takes oldest pending round 5", o1.round, 5);
  eq("backfill: first tick flagged backfill", o1.backfill, true);
  eq("backfill: cursor now 6", await env.STATE.get(AWARDS_CURSOR_KEY), "6");
  const o2 = await awardsTick(env, {});
  eq("backfill: second tick takes round 6", o2.round, 6);
  eq("backfill: second tick not flagged backfill", o2.backfill, undefined);
  eq("backfill: cursor now 7", await env.STATE.get(AWARDS_CURSOR_KEY), "7");
  hubMode = "real";
}
{
  // Half-done round stays pending: POTW dup, TOTW unfinished -> cursor does NOT advance
  leaguesPayload = mkLeagues(8, { 7: ids18("m7") });
  const ms = ids18("m7");
  detailsById = new Map(ms.map((m, i) => [m.id, mkDet(i === 0 ? false : true)]));
  hubMode = "md5"; // hub has no MD7 winner; POTW is dup so the hub is never fetched
  bufferMode = "ok";
  const env = makeEnv({});
  await env.STATE.put(AWARDS_CURSOR_KEY, "7");
  await env.STATE.put("awards:potw:2026-27:7", "1"); // POTW already posted
  const out = await awardsTick(env, {});
  eq("half-done: round 7", out.round, 7);
  eq("half-done: POTW dup", out.potw && out.potw.dup, true);
  eq("half-done: TOTW unfinished", out.totw && out.totw.err, "totw_round_unfinished_1");
  eq("half-done: cursor stays at 7", await env.STATE.get(AWARDS_CURSOR_KEY), "7");
  hubMode = "real";
  detailsById = null;
}
{
  // Jump bound: cursor 2, latest 8 (gap 6 > 2) -> jump to latest, loudly
  leaguesPayload = mkLeagues(9, { 8: ids18("m8") });
  const env = makeEnv({});
  await env.STATE.put(AWARDS_CURSOR_KEY, "2");
  const r = await awardsRound(env);
  eq("jump: gap 6 > max 2 -> round is latest (8)", r.round, 8);
  eq("jump: cursorJump flagged", r.cursorJump, true);
  eq("jump: AWARDS_BACKFILL_MAX is 2", AWARDS_BACKFILL_MAX, 2);
  for (const k of ["potw", "totw"]) await env.STATE.put(`awards:${k}:2026-27:8`, "1");
  const out = await awardsTick(env, {});
  eq("jump: tick processes latest round 8", out.round, 8);
  eq("jump: cursor ends at 9 (jumped, then both-dup advanced)", await env.STATE.get(AWARDS_CURSOR_KEY), "9");
}
{
  // Dry tick never moves the cursor
  leaguesPayload = mkLeagues(6, { 5: ids18("m5") });
  hubMode = "md5";
  bufferMode = "ok";
  const env = makeEnv({});
  const out = await awardsTick(env, { dry: true });
  eq("dry: round 5", out.round, 5);
  eq("dry: no cursor written", await env.STATE.get(AWARDS_CURSOR_KEY), null);
  eq("dry: no state written at all", env._store.size, 0);
  hubMode = "real";
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
