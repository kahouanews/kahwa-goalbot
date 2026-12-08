// test-g91-nba-2026-11-30 — g91 (per-file fix wave, 30 Nov 2026):
// Three NBA defects in worker.js L9263–9389 (live a0d04e03), all node-proven
// on verbatim live bytes before the fix (see reports/g91.md):
//
//  D1/D2  nbaPost (L9353) omits "disabled" from its failure list. koPublish
//    returns {via:"disabled"} when ENABLED flips to "false" mid-tick (its own
//    comment: "Callers release their claims on 'disabled' exactly like any
//    other publish failure"; kickoffTick L9024 and mcPublish L10876 already
//    list it). nbaPost returned posted:true, so a summary/per-game post that
//    never went out was recorded posted with its nba:summary / nba:ft: claim
//    held and no retry — the same P0-9 family as "budget" (test-p0-9, 27 Nov).
//    Forced here with an ENABLED getter that flips true->false after the
//    tick's own gate read (read #1), so koPublish's read (#2) sees "false":
//    the mid-tick flip Momo performed when stopping Sports on 30 Nov.
//  S1/S2  nbaSeriesText prints a false clinch when the series is flagged
//    completed but the wins cannot clinch it (tie, or leader below 4 wins
//    in a best-of-7): "بوسطن سيلتيكس يحسم السلسلة 2–2". The completed branch
//    now requires a 4-win leader; otherwise it falls through to the tie /
//    lead line.
//  T1–T3  nbaSummaryLine / nbaGameCaption print a false winner on a tied
//    score (homeWon = hs > as is false on a tie, so the away team "يفوز
//    على" the home team 112–112). Both now return "" on hs === as (or
//    non-finite scores); callers already drop empty lines / skip bad_caption.
//
// What each check asserts (each FAILS on main, PASSES with the fix):
//  D1  nbaSummaryTick, ENABLED flips mid-tick: entry is skip:"disabled"
//      WITH day+caption (the publish-path skip, not the gate skip), NOT
//      posted:true. (Main: posted:true, via:"disabled".)
//  D2  After D1 the nba:summary:<day> claim is released. (Main: held 2d.)
//  D3  A second nbaSummaryTick re-fires with skip:"disabled" again.
//      (Main: dup_summary.)
//  D4–D6  Same three for nbaGameTick (Cup QF) and the nba:ft:<id> claim.
//  S1  nbaSeriesLine, completed 2–2: no "يحسم السلسلة" (tie line instead).
//  S2  nbaSeriesLine, completed 3–2: no "يحسم السلسلة" (lead line instead).
//  S3  nbaSeriesLine, completed 4–2: still clinches (no legit-data regress).
//  T1  nbaGameCaption, 112–112: "" (no false winner).
//  T2  nbaGameCaption, 112–108: unchanged winner line (no legit-data regress).
//  T3  nbaSummaryTick dry, tied game: entry is skip:"bad_caption" — the tied
//      line is dropped, no "112–112" winner-first line is published.
import { nbaSummaryTick, nbaGameTick, nbaGameCaption, nbaSeriesLine, guardFlush, wrapState } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;

function makeDo() {
  const st = new Map();
  const K = (k) => "kc:" + k;
  const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) { const k = it.k ?? it[0], v = it.v ?? it[1], ttl = it.ttl ?? it[2] ?? 0; st.set(K(k), { v: String(v), e: ttl ? now() + ttl * 1000 : 0 }); } return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") { return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0, q: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } }; }
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "sp_check") return { ok: true };
    if (b.op === "sp_release" || b.op === "sp_big") return { ok: true };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    if (b.op === "release" || b.op === "seed") return { ok: true };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: (_n) => "page", get: (_id) => stub }, _st: st };
}

function makeEnv(vars = {}) {
  const store = new Map();
  const STATE = {
    get: async (k, _t) => { const v = store.has(k) ? store.get(k) : null; if (_t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; },
    put: async (k, v, _opts) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  STATE.raw = STATE;
  const { QUOTA, _st } = makeDo();
  const raw = { QUOTA_KEY: "test-quota-key", SELF_URL: "https://kahwa-goalbot.tffhjhfxdguu.workers.dev", KV_BUDGET: "false", ENABLED: "true", ZERNIO_ON: "true", ZERNIO_KEY: "k", ...vars, STATE, QUOTA, _store: store, _doStore: _st };
  return wrapState(raw);
}

// ENABLED flips true -> false after the first read of each tick: the tick's
// own gate (read #1) sees "true", koPublish's master-switch check (read #2)
// sees "false" — the mid-tick flip. resetFlip() re-arms it for a re-fire tick.
function makeFlipEnv() {
  const env = makeEnv();
  let reads = 0;
  Object.defineProperty(env, "ENABLED", { configurable: true, get() { reads++; return reads <= 1 ? "true" : "false"; } });
  env._resetFlip = () => { reads = 0; };
  return env;
}

let tiedGame = false;
// 2026-12-08 (Q-071 fix round): the D4–D6 game date is RELATIVE — a fixed
// Cup-QF day (20261204) rots past nbaGameTick's 12h stale gate
// (worker.js:11050: now - tip > 12h -> skip 'stale'), so the mid-tick-flip
// path is never reached. The override below puts the tip 1h ago, inside
// the gate, on every run; D1–D3/T3 keep their fixed days (unaffected).
let gameDateOverride = null;
const nbaGame = (dayYmd) => ({
  id: "401809999", date: gameDateOverride || `${dayYmd.slice(0, 4)}-${dayYmd.slice(4, 6)}-${dayYmd.slice(6, 8)}T03:00:00Z`,
  status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final" } },
  competitions: [{ status: { type: { state: "post", name: "STATUS_FINAL", detail: "Final" } }, competitors: [
    { homeAway: "home", team: { displayName: "Los Angeles Lakers", id: "13" }, score: tiedGame ? "112" : "112" },
    { homeAway: "away", team: { displayName: "Boston Celtics", id: "2" }, score: tiedGame ? "112" : "108" },
  ] }],
});
const jsonResp = (j, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => j, text: async () => JSON.stringify(j) });
globalThis.fetch = async (url, _opts) => {
  const u = String(url);
  if (u.includes("site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard")) {
    const m = u.match(/dates=(\d{8})/);
    return jsonResp({ events: [nbaGame(m ? m[1] : "20261126")] });
  }
  throw new Error("unexpected fetch: " + u);
};

// ---------- D1–D3: nbaSummaryTick, mid-tick ENABLED flip ----------
{
  const env = makeFlipEnv();
  const day = "20261126"; // regular season: one nightly summary
  const out = await nbaSummaryTick(env, { day });
  const entry = out.find((x) => x && x.day === day);
  check("D1 nbaSummaryTick mid-tick flip: publish-path skip:\"disabled\" (day+caption), NOT posted:true", !!entry && entry.skip === "disabled" && !entry.posted && typeof entry.caption === "string", JSON.stringify(entry));
  check("D2 nbaSummaryTick mid-tick flip: nba:summary claim released", (await env.STATE.get("nba:summary:" + day)) === null, String(await env.STATE.get("nba:summary:" + day)));
  env._resetFlip();
  const out2 = await nbaSummaryTick(env, { day });
  const entry2 = out2.find((x) => x && x.day === day);
  check("D3 nbaSummaryTick mid-tick flip: second tick re-fires with skip:\"disabled\" (retry possible)", !!entry2 && entry2.skip === "disabled" && !entry2.posted && typeof entry2.caption === "string", JSON.stringify(entry2));
  await guardFlush(env);
}

// ---------- D4–D6: nbaGameTick (per-game phase), mid-tick ENABLED flip ----------
{
  const env = makeFlipEnv();
  const day = "20261204"; // Cup QF: 1 post per game, Final only
  gameDateOverride = new Date(Date.now() - 3600e3).toISOString(); // tip 1h ago: inside the 12h stale gate (worker.js:11050)
  const out = await nbaGameTick(env, { day });
  const entry = out.find((x) => x && String(x.id) === "401809999");
  check("D4 nbaGameTick mid-tick flip: publish-path skip:\"disabled\" (id+caption), NOT posted:true", !!entry && entry.skip === "disabled" && !entry.posted && typeof entry.caption === "string", JSON.stringify(entry));
  check("D5 nbaGameTick mid-tick flip: nba:ft claim released", (await env.STATE.get("nba:ft:401809999")) === null, String(await env.STATE.get("nba:ft:401809999")));
  env._resetFlip();
  const out2 = await nbaGameTick(env, { day });
  const entry2 = out2.find((x) => x && String(x.id) === "401809999");
  check("D6 nbaGameTick mid-tick flip: second tick re-fires with skip:\"disabled\" (retry possible)", !!entry2 && entry2.skip === "disabled" && !entry2.posted && typeof entry2.caption === "string", JSON.stringify(entry2));
  gameDateOverride = null;
  await guardFlush(env);
}

// ---------- S1–S3: series clinch guard ----------
{
  const base = { home: "Los Angeles Lakers", away: "Boston Celtics", homeId: "13", awayId: "2" };
  const env = makeEnv();
  const tie = await nbaSeriesLine(env, { ...base, series: { wins: [{ id: "13", wins: 2 }, { id: "2", wins: 2 }], completed: true } }, "round1", false);
  check("S1 completed 2–2: no false clinch", !tie.includes("يحسم السلسلة"), JSON.stringify(tie));
  const sub4 = await nbaSeriesLine(env, { ...base, series: { wins: [{ id: "13", wins: 3 }, { id: "2", wins: 2 }], completed: true } }, "round1", false);
  check("S2 completed 3–2: no false clinch", !sub4.includes("يحسم السلسلة"), JSON.stringify(sub4));
  const real = await nbaSeriesLine(env, { ...base, series: { wins: [{ id: "13", wins: 4 }, { id: "2", wins: 2 }], completed: true } }, "round1", false);
  check("S3 completed 4–2: still clinches", real.includes("يحسم السلسلة 4–2"), JSON.stringify(real));
  await guardFlush(env);
}

// ---------- T1–T3: tied-score guard ----------
{
  const tieCap = nbaGameCaption({ home: "Los Angeles Lakers", away: "Boston Celtics", hs: 112, as: 112 }, "round1", "");
  check("T1 nbaGameCaption 112–112: \"\" (no false winner)", tieCap === "", JSON.stringify(tieCap));
  const winCap = nbaGameCaption({ home: "Los Angeles Lakers", away: "Boston Celtics", hs: 112, as: 108 }, "round1", "");
  check("T2 nbaGameCaption 112–108: unchanged winner line", winCap.includes("لوس أنجلوس ليكرز يفوز على بوسطن سيلتيكس 112–108"), JSON.stringify(winCap));
  tiedGame = true;
  const env = makeEnv();
  const out = await nbaSummaryTick(env, { day: "20261126", dry: true });
  const entry = out.find((x) => x && x.day === "20261126");
  check("T3 dry summary, tied game: skip:\"bad_caption\" (tied line dropped, no 112–112 winner-first line)", !!entry && entry.skip === "bad_caption", JSON.stringify(entry));
  tiedGame = false;
  await guardFlush(env);
}

await guardFlush(makeEnv());
globalThis.fetch = realFetch;
console.log(`\ng91-nba-2026-11-30: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
