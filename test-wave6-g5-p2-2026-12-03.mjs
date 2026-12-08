// Wave 6 P2 — G5: F2 cxGroupTick album dup seals; F3 09:00 branch no catch;
// F4 awards .catch swallows (defensive: awardsTick is fully guarded
// internally — no stub can make it throw; the test pins the branch's
// success path and the absence of a silent swallow on the new code);
// F5 t2Publish throws after send2; F6 unguarded JSON.parse (t2Form /
// albDrain / albQueue / table2Tick hist+snap+pend / cxGroupTick cxg:);
// F7 /ranking?clear=1 hardcodes cleared:true; F8 publishAlbum Make
// fallback burns the count2: slot on failure.
// Run against pristine main 6136a11c: the fix checks FAIL, pins PASS.
import GOALBOT, * as W from "./worker.js";
const { cxGroupTick, t2Publish, t2Form, albDrain, albQueue, table2Tick, publishAlbum, kvbReset, kvCacheClear, wrapState, getGuardBuf, resetGuardBuf } = W;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 300))); cond ? pass++ : fail++; };

function makeMapEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, t) => {
      const v = store.has(k) ? store.get(k) : null;
      return t === "json" && v != null ? JSON.parse(v) : v;
    },
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  return { ...vars, STATE, _store: store };
}
const realFetch = globalThis.fetch;
const today = new Date().toISOString().slice(0, 10);
const todayYmd = today.replace(/-/g, "");
const yestYmd = new Date(Date.now() - 86400000).toISOString().slice(0, 10).replace(/-/g, "");

// Storing DO stub (wrapState's DO): kc_mget/kc_put/kc_mput/kc_del/kc_claim/kc_stats.
function makeStoredDo() {
  const store = new Map();
  const handle = async (b) => {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || [])) if (store.has(k)) m[k] = { v: store.get(k) }; return { ok: true, m }; }
    if (b.op === "kc_put") { store.set(b.k, String(b.v)); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || [])) store.set(it.k, String(it.v)); return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_del") { store.delete(b.k); return { ok: true }; }
    if (b.op === "kc_claim") { if (store.has(b.k)) return { ok: false }; store.set(b.k, String(b.v || "1")); return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: today, r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    if (b.op === "kc_idxappend") return { ok: true };
    return { ok: true };
  };
  const stub = { fetch: async (_u, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  const QUOTA = { idFromName: () => "page", get: () => stub };
  const guardRows = () => { try { return JSON.parse(store.get("guard:log") || "[]"); } catch { return []; } };
  return { QUOTA, store, guardRows };
}

// ESPN scoreboard stub: one finished match dated on the requested day.
function espnScoreboardEvent(dayYmd) {
  return { id: "m1", date: dayYmd.slice(0, 4) + "-" + dayYmd.slice(4, 6) + "-" + dayYmd.slice(6, 8) + "T11:00:00Z",
    status: { type: { state: "post", name: "STATUS_FINAL", completed: true } },
    competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: "Arsenal", id: "1" }, score: "2", winner: true },
      { homeAway: "away", team: { displayName: "Chelsea", id: "2" }, score: "1", winner: false },
    ], notes: [] }] };
}
// CAFCL standings stub: 6 groups x 4 teams, all P=2 (album level).
function cafclStandings() {
  const ids = ["10207", "8377", "18832", "21801", "8618", "7501", "7517", "20853", "7084"];
  const names = ["Al Ahly", "Esperance", "Al Hilal", "FAR Rabat", "Raja", "MC Alger", "USM Alger", "CR Belouizdad", "Mamelodi Sundowns"];
  const letters = ["A", "B", "C", "D", "E", "F"];
  const stats = (rank, pts) => [
    { name: "rank", value: rank }, { name: "gamesPlayed", value: 2 }, { name: "wins", value: 1 },
    { name: "ties", value: 1 }, { name: "losses", value: 0 }, { name: "pointsFor", value: 3 },
    { name: "pointsAgainst", value: 1 }, { name: "pointDifferential", value: 2 }, { name: "points", value: pts },
  ];
  return { seasons: [{ year: 2026 }], children: letters.map((L, gi) => ({
    name: "Group " + L,
    standings: { entries: [0, 1, 2, 3].map((i) => {
      const idx = (gi * 4 + i) % ids.length;
      return { team: { id: ids[idx], displayName: names[idx], logos: [{ href: "" }] }, stats: stats(i + 1, 4 - i) };
    }) },
  })) };
}

// ---------- F2: cxGroupTick album branch — "dup" counts as delivered ----------
{
  const env = makeMapEnv({ ENABLED: "true" });
  await env.STATE.put("alb:cxg:cafcl:2:ABCDEF", "1"); // album already out -> publishAlbum returns dup
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("api.cloudinary.com")) return { ok: true, json: async () => ({ public_id: "kahwa_br/cxg_test_1" }) };
    if (u.includes("apis/v2/sports/soccer/caf.champions/standings")) return { ok: true, json: async () => cafclStandings() };
    if (u.includes("site.api.espn.com")) {
      const m = u.match(/dates=(\d{8})/);
      return { ok: true, json: async () => ({ events: m ? [espnScoreboardEvent(m[1])] : [] }) };
    }
    return { ok: true, json: async () => ({}) };
  };
  const out = [];
  const C = { id: "cafcl", lg: "caf.champions", ar: "دوري أبطال إفريقيا", sub: "دور المجموعات", logo: "cafcl", win: [["2026-11-26", "2027-01-26"]], spots: 2, rr: 2, zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي دوري أبطال إفريقيا", clubs: 1 };
  // 2026-12-08 (Q-071): the stub event KOs at 11:00Z today and cxGroupTick
  // skips "too soon after KO" while now-lastKO < 118 min (worker.js:15054).
  // Pass the tick clock explicitly at 15:00Z today — 4h after KO, inside
  // the 48h fresh window — so the album branch runs at any run hour.
  const nowMs = Date.parse(today + "T15:00:00Z");
  let res = null, err = null;
  try { res = await cxGroupTick(env, C, nowMs, false, out, true); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  const album = out.find((o) => o.kind === "cxgroup_album");
  const st = JSON.parse((await env.STATE.get("cxg:cafcl")) || "{}");
  check("G5-F2 album dup: cxGroupTick completes", err === null, String(err && err.message));
  check("G5-F2 album dup: publishAlbum returned dup", album && album.via === "dup", JSON.stringify(album));
  check("G5-F2 album dup seals the baseline (st.k.ABCDEF = 2)", st.k && st.k.ABCDEF === 2, JSON.stringify(st));
  check("G5-F2 album dup returns posted", res === "posted", JSON.stringify(res));
}

// ---------- F3: 09:00 branch — a standings throw must not kill bracketRun ----------
// Trigger (corrected 2026-12-03): a WRONG-SHAPE value held in the DO for
// sb:eng.1:<range> — espnEvents returns it as-is ("hello" has .length),
// then stRoundGate throws "ev.some is not a function". A corrupt RAW-KV
// sb: value can NOT trigger this: sb: is in NO_FALLBACK, so the wrapped
// env never reads legacy KV for it when the DO answers (verified: the
// corrupt-raw-KV trigger left standingsRun returning "no events" on both
// old and new code — an unsatisfiable check, not a regression test).
{
  kvbReset(); kvCacheClear();
  const base = makeMapEnv();
  const doEnv = makeStoredDo();
  const nowMs = Date.now();
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
  const range = ymd(new Date(nowMs - 10 * 86400000)) + "-" + ymd(new Date(nowMs + 86400000));
  doEnv.store.set("sb:eng.1:" + range, '"hello"');
  const env0 = { ...base, QUOTA: doEnv.QUOTA };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({}) });
  const collected = [];
  const ctx0 = { waitUntil: (p) => { collected.push(p); } };
  let schedErr = null;
  try { await GOALBOT.scheduled({ cron: "0 9 * * *", scheduledTime: Date.UTC(2026, 11, 3, 9, 0, 0) }, env0, ctx0); } catch (e) { schedErr = e; }
  const settled = await Promise.allSettled(collected);
  globalThis.fetch = realFetch;
  const rows = doEnv.guardRows();
  const hasThrow = rows.some((r) => r.what === "daily_09_throw");
  check("G5-F3 09:00 branch logs daily_09_throw (standings throw named, not swallowed)", hasThrow && schedErr === null, JSON.stringify(rows.map((r) => r.what)) + (schedErr ? " schedErr=" + schedErr.message : ""));
  check("G5-F3 09:00 branch waitUntil promises all settle", settled.every((s) => s.status === "fulfilled"), JSON.stringify(settled.map((s) => s.status)));
}

// ---------- F4: awards branch — success path pinned; catch must log on throw ----------
// awardsTick is fully guarded internally (every await is try/caught or returns
// {err}), so no stub can make it throw — the catch is defense for a future
// throw. This test pins the branch's success path on the new code and asserts
// no silent swallow: a completed awards run logs awards_tick.
{
  kvbReset(); kvCacheClear();
  const base = makeMapEnv();
  const doEnv = makeStoredDo();
  const env0 = { ...base, QUOTA: doEnv.QUOTA };
  const uclMatches = Array.from({ length: 18 }, (_, i) => ({ id: "f" + (100 + i), round: 6, status: { finished: true } }));
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com/api/data/leagues")) return { ok: true, json: async () => ({ fixtures: { fixtureInfo: { activeRound: { roundId: 7 } }, allMatches: uclMatches } }) };
    if (u.includes("uefa.com")) return { ok: true, text: async () => "<h3>Matchday 6</h3><p>Mohamed Salah (<b><a>Liverpool</a></b> <a> 3-1 Real Madrid</a>)</p>" };
    return { ok: true, json: async () => ({}) };
  };
  const collected = [];
  const ctx0 = { waitUntil: (p) => { collected.push(p); } };
  await GOALBOT.scheduled({ cron: "0 17 * * *", scheduledTime: Date.UTC(2026, 11, 3, 17, 0, 0) }, env0, ctx0);
  await Promise.allSettled(collected);
  globalThis.fetch = realFetch;
  const rows = doEnv.guardRows();
  const tick = rows.find((r) => r.what === "awards_tick");
  check("G5-F4 awards branch completes and logs awards_tick (no silent swallow)", !!tick, JSON.stringify(rows.map((r) => r.what)));
}

// ---------- F5: t2Publish throws after send2 — must guard + return true ----------
{
  const env = makeMapEnv({ ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK: "https://example.com/make" });
  await env.STATE.put("t2hist:eng.1", '{"a":');
  globalThis.fetch = async (url) => {
    if (String(url).includes("example.com/make")) return { ok: true, status: 200, json: async () => ({}) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const C = { lg: "eng.1", ar: "الدوري الإنجليزي الممتاز" };
  const T = { n: 5, sig: "s", psig: "p", rows: [{ id: "ars", P: 5, ar: "أرسنال", PTS: 15 }, { id: "che", P: 5, ar: "تشيلسي", PTS: 12 }] };
  const out = [];
  let res = null, err = null;
  resetGuardBuf();
  try { res = await t2Publish(env, C, T, "round", false, out, "test"); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  check("G5-F5 t2Publish survives corrupt t2hist after a successful send2", err === null, String(err && err.message));
  check("G5-F5 t2Publish returns true (post went out; caller seals)", res === true, JSON.stringify(res));
  // guardLog buffers in GUARD_BUF until kvFlush (t2Publish is called
  // directly here, so no flush runs) — read the buffer, not store keys
  // (same correction as the G4 fixturesRun guard check).
  const guardRows = getGuardBuf().map((l) => l.what);
  check("G5-F5 t2Publish guard-logs t2_hist_fail", guardRows.includes("t2_hist_fail"), JSON.stringify(guardRows));
}

// ---------- F6: unguarded JSON.parse sites ----------
{
  const env = makeMapEnv();
  await env.STATE.put("t2form:eng.1", '{"a":');
  const C = { lg: "eng.1", ar: "الدوري الإنجليزي الممتاز" };
  const T = { rows: [{ id: "1", P: 5, W: 3, D: 0, L: 2, GF: 8, GA: 5, PTS: 9 }] };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ events: [] }) });
  let res = null, err = null;
  try { res = await t2Form(env, C, T); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  check("G5-F6 t2Form survives corrupt t2form cache", err === null && res !== null && typeof res === "object", String(err && err.message));
}
{
  const env = makeMapEnv();
  await env.STATE.put("albq", '{"a":');
  let res = null, err = null;
  try { res = await albQueue(env, { key: "k1", due: Date.now(), images: ["https://res.cloudinary.com/x/image/upload/a.jpg"], message: "test" }); } catch (e) { err = e; }
  check("G5-F6 albQueue survives corrupt albq", err === null, String(err && err.message));
  let q = "corrupt";
  try { q = JSON.parse((await env.STATE.get("albq")) || "[]"); } catch {}
  check("G5-F6 albQueue still enqueues the item", Array.isArray(q) && q.some((x) => x.key === "k1"), JSON.stringify(q));
}
{
  const env = makeMapEnv();
  await env.STATE.put("albq", '{"a":');
  let res = "unset", err = null;
  try { res = await albDrain(env, Date.now(), false); } catch (e) { err = e; }
  check("G5-F6 albDrain survives corrupt albq (returns null)", err === null && res === null, String(err && err.message) + " " + JSON.stringify(res));
}
{
  const env = makeMapEnv({ ENABLED: "true", ENABLED2: "true", MAKE_WEBHOOK: "https://example.com/make" });
  await env.STATE.put("t2hist:eng.1", '{"a":');
  await env.STATE.put("t2snap:eng.1", '{"a":');
  await env.STATE.put("t2pend:eng.1", '{"a":');
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("example.com/make")) return { ok: true, status: 200, json: async () => ({}) };
    if (u.includes("api.cloudinary.com")) return { ok: true, json: async () => ({ public_id: "kahwa_br/t2_test_1" }) };
    if (u.includes("site.api.espn.com")) {
      const m = u.match(/dates=(\d{8})/);
      return { ok: true, json: async () => ({ events: m ? [espnScoreboardEvent(m[1])] : [] }) };
    }
    return { ok: true, json: async () => ({}) };
  };
  let out = null, err = null;
  try { out = await table2Tick(env, { lg: "eng.1" }); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  check("G5-F6 table2Tick survives corrupt t2hist/t2snap/t2pend", err === null && Array.isArray(out), String(err && err.message));
}
{
  const env = makeMapEnv({ ENABLED: "true" });
  await env.STATE.put("cxg:cafcl", '{"a":');
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("api.cloudinary.com")) return { ok: true, json: async () => ({ public_id: "kahwa_br/cxg_test_1" }) };
    if (u.includes("apis/v2/sports/soccer/caf.champions/standings")) return { ok: true, json: async () => cafclStandings() };
    if (u.includes("site.api.espn.com")) {
      const m = u.match(/dates=(\d{8})/);
      return { ok: true, json: async () => ({ events: m ? [espnScoreboardEvent(m[1])] : [] }) };
    }
    return { ok: true, json: async () => ({}) };
  };
  const out = [];
  const C = { id: "cafcl", lg: "caf.champions", ar: "دوري أبطال إفريقيا", sub: "دور المجموعات", logo: "cafcl", win: [["2026-11-26", "2027-01-26"]], spots: 2, rr: 2, zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي دوري أبطال إفريقيا", clubs: 1 };
  let res = null, err = null;
  try { res = await cxGroupTick(env, C, Date.now(), false, out, true); } catch (e) { err = e; }
  globalThis.fetch = realFetch;
  check("G5-F6 cxGroupTick survives corrupt cxg: state", err === null && Array.isArray(out), String(err && err.message));
}

// ---------- F7: /ranking?clear=1 hardcodes cleared:true ----------
{
  const env = makeMapEnv({ BULLETIN_TOKEN: "tok" });
  const req = new Request("https://x/ranking?clear=1&t=tok");
  const r1 = await GOALBOT.fetch(req, env, { waitUntil: () => {} });
  const j1 = await r1.json();
  check("G5-F7 clear with nothing stored reports cleared:false", j1.cleared === false, JSON.stringify(j1));
  await env.STATE.put("ranking:last", JSON.stringify({ updated: "2026-11-26", kind: "seeded" }));
  const r2 = await GOALBOT.fetch(new Request("https://x/ranking?clear=1&t=tok"), env, { waitUntil: () => {} });
  const j2 = await r2.json();
  check("G5-F7 clear with a stored seal reports cleared:true", j2.cleared === true, JSON.stringify(j2));
  check("G5-F7 pin: the seal is actually deleted", (await env.STATE.get("ranking:last")) === null, await env.STATE.get("ranking:last"));
}

// ---------- F8: publishAlbum Make fallback refunds count2: on failure ----------
{
  const mon = "count2:" + new Date().toISOString().slice(0, 7);
  const env = makeMapEnv({ ENABLED: "true", MAKE_WEBHOOK3: "https://example.com/make3" });
  await env.STATE.put(mon, "5");
  globalThis.fetch = async (url) => {
    if (String(url).includes("example.com/make3")) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const res = await publishAlbum(env, { key: "k1", images: ["https://res.cloudinary.com/x/image/upload/a.jpg"], message: "ألبوم الاختبار" });
  globalThis.fetch = realFetch;
  check("G5-F8 failed Make fallback returns fail", res.via === "fail", JSON.stringify(res));
  check("G5-F8 failed Make fallback refunds the count2: slot (5, not 6)", (await env.STATE.get(mon)) === "5", await env.STATE.get(mon));
}
{
  const mon = "count2:" + new Date().toISOString().slice(0, 7);
  const env = makeMapEnv({ ENABLED: "true", MAKE_WEBHOOK3: "https://example.com/make3" });
  await env.STATE.put(mon, "5");
  globalThis.fetch = async (url) => {
    if (String(url).includes("example.com/make3")) return { ok: true, status: 200, json: async () => ({}) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const res = await publishAlbum(env, { key: "k1", images: ["https://res.cloudinary.com/x/image/upload/a.jpg"], message: "ألبوم الاختبار" });
  globalThis.fetch = realFetch;
  check("G5-F8 pin: successful Make keeps the incremented slot (6)", res.via === "make_first_card" && (await env.STATE.get(mon)) === "6", JSON.stringify(res) + " count=" + (await env.STATE.get(mon)));
}

console.log(`\nG5-P2: ${pass} pass / ${fail} fail`);
if (fail) process.exitCode = 1;
