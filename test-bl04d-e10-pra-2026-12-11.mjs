// BL-04D E10 PR-A (2026-12-11): parallel actor fetch + goal/KO actor
// priority + cursor paging to the HWM (fail-closed gap hold).
import * as W from "./worker.js";
import { readFileSync } from "node:fs";
const { run, wrapState, guardFlush, FEED_PAGE_MAX_PAGES, feedRawPriority, feedActorPriority, feedPriorityOrder, feedPageDecide } = W;
let pass = 0, fail = 0;
const ok = (n, c, x = "") => { if (c) { pass++; console.log("  PASS", n); } else { fail++; console.log("  FAIL", n, x); } };
const iso = (minsAgo) => new Date(Date.now() - minsAgo * 60000).toISOString();

// ---- pure: priority classification ----
ok("GOAL! is priority", feedRawPriority("GOAL! 44' — A. Player scores for France. France 1–0 Brazil. FIFA World Cup"));
ok("KICKOFF is priority", feedRawPriority("⚽ KICKOFF — France vs Brazil. FIFA World Cup"));
ok("named Goal-for is priority", feedRawPriority("A. Player 44' — Goal for France. France 1–0 Brazil. FIFA World Cup"));
ok("Own goal is priority", feedRawPriority("A. Player 44' — Own goal, for Brazil. France 1–0 Brazil. FIFA World Cup"));
ok("FULLTIME not priority", !feedRawPriority("🏁 FULLTIME — Real Madrid 2–1 Barcelona. La Liga"));
ok("HALFTIME not priority", !feedRawPriority("⏸️ HALFTIME — Real Madrid 1–0 Barcelona. La Liga"));
ok("junk not priority", !feedRawPriority("hello"));
{
  const now = Date.now(), last = iso(50);
  const mk = (text, mins) => ({ indexedAt: iso(mins), record: { text } });
  ok("actor with fresh goal is priority", feedActorPriority([mk("🏁 FULLTIME — A 1–0 B. X", 5), mk("GOAL! 44' — P scores for A. A 1–0 B. X", 6)], last, now));
  ok("seen goal (<=HWM) not priority", !feedActorPriority([mk("GOAL! 44' — P scores for A. A 1–0 B. X", 60)], last, now));
  ok("aged-out goal (>=90m) not priority", !feedActorPriority([mk("GOAL! 44' — P scores for A. A 1–0 B. X", 95)], iso(120), now));
  ok("no baseline not priority", !feedActorPriority([mk("GOAL! 44' — P scores for A. A 1–0 B. X", 5)], null, now));
  const e = (actor, text) => ({ actor, last, items: [mk(text, 5)] });
  const ordered = feedPriorityOrder([e("a", "🏁 FULLTIME — A 1–0 B. X"), e("b", "GOAL! 44' — P scores for A. A 1–0 B. X"), e("c", "⏸️ HALFTIME — A 1–0 B. X"), e("d", "⚽ KICKOFF — A vs B. X")], now).map((x) => x.actor);
  ok("priority actors first, stable inside classes", JSON.stringify(ordered) === JSON.stringify(["b", "d", "a", "c"]), JSON.stringify(ordered));
}

// ---- pure: paging decision ----
{
  const now = Date.now();
  const base = { last: iso(30), cursor: "c1", oldest: iso(20), nowMs: now, pages: 1, budgetOk: true };
  ok("page when oldest fresh and >HWM", feedPageDecide(base).page === true);
  ok("stop clean at HWM", feedPageDecide({ ...base, oldest: iso(31) }).gap === false && feedPageDecide({ ...base, oldest: iso(31) }).page === false);
  ok("stop clean when gap aged out", feedPageDecide({ ...base, last: iso(200), oldest: iso(95) }).why === "gap-aged-out");
  ok("no cursor = end of feed, no gap", feedPageDecide({ ...base, cursor: null }).gap === false);
  ok("no baseline = no paging", feedPageDecide({ ...base, last: null }).page === false);
  ok("page cap = gap (HWM holds)", feedPageDecide({ ...base, pages: FEED_PAGE_MAX_PAGES }).gap === true);
  ok("budget spent = gap (HWM holds)", feedPageDecide({ ...base, budgetOk: false }).gap === true);
  ok("FEED_PAGE_MAX_PAGES=6", FEED_PAGE_MAX_PAGES === 6);
}

// ---- integration harness (same shape as test-feed-outage) ----
function makeDo() {
  const st = new Map(); const K = (k) => "kc:" + k; const now = () => Date.now();
  async function handle(b) {
    if (b.op === "kc_mget") { const m = {}; for (const k of (b.keys || []).slice(0, 128)) { const e = st.get(K(k)); if (e && (!e.e || e.e > now())) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; } return { ok: true, m }; }
    if (b.op === "kc_put") { st.set(K(b.k), { v: String(b.v), e: b.ttl ? now() + b.ttl * 1000 : 0 }); return { ok: true }; }
    if (b.op === "kc_mput") { for (const it of (b.items || []).slice(0, 128)) st.set(K(it.k), { v: String(it.v), e: it.ttl ? now() + it.ttl * 1000 : 0 }); return { ok: true, n: (b.items || []).length }; }
    if (b.op === "kc_claim") { const e = st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now())) return { ok: false, v: e.v }; st.set(K(b.k), { v: String(b.v || "1"), e: now() + (b.ttl || 43200) * 1000 }); return { ok: true }; }
    if (b.op === "kc_claims") { const results = []; for (const it of (b.items || []).slice(0, 128)) { const e = st.get(K(it.k)); if (e && !e.tomb && (!e.e || e.e > now())) results.push({ ok: false, v: e.v }); else { st.set(K(it.k), { v: String(it.v || "1"), e: now() + (it.ttl || 43200) * 1000 }); results.push({ ok: true }); } } return { ok: true, results }; }
    if (b.op === "kc_del") { st.set(K(b.k), { tomb: 1, e: now() + 30 * 864e5 }); return { ok: true }; }
    if (b.op === "kc_stats") return { ok: true, day: new Date().toISOString().slice(0, 10), r: 0, w: 0, d: 0, err: 0, q: 0, lvl: 0, tot: { r: 0, w: 0, d: 0, l: 0 }, pct: { r: 0, w: 0, d: 0, l: 0 }, reserve: { r: 0, w: 0, d: 0, l: 0 } };
    if (b.op === "sp_next") return { ok: false, why: "empty" };
    if (b.op === "status") return { ok: true, kind: b.kind, max: b.max || 0, count: 0, left: b.max || 0 };
    if (b.op === "reserve") return { ok: true, ts: Date.now() };
    return { ok: true };
  }
  const stub = { fetch: async (_url, opts) => ({ json: async () => handle(JSON.parse(opts.body)) }) };
  return { QUOTA: { idFromName: () => "page", get: () => stub } };
}
function makeEnv() {
  const store = new Map();
  const STATE = { get: async (k, t) => { const v = store.has(k) ? store.get(k) : null; if (t === "json" && v != null) { try { return JSON.parse(v); } catch { return null; } } return v; }, put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const { QUOTA } = makeDo();
  return wrapState({ STATE, QUOTA, KV_BUDGET: "false", _store: store });
}
const post = (actor, uri, text, minsAgo) => ({ post: { uri: "at://x/" + uri, author: { handle: actor }, indexedAt: iso(minsAgo), record: { text } } });
const jsonRes = (body, status = 200) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => body, text: async () => "" });
const guardRows = async (env) => { await guardFlush(env); return JSON.parse((await env.STATE.get("guard:log")) || "[]"); };

// ---- parallel fetch: all 15 actors in flight together ----
{
  let inFlight = 0, maxInFlight = 0, starts = 0;
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.hostname === "public.api.bsky.app") {
      const actor = u.searchParams.get("actor"); starts++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 40)); inFlight--;
      return jsonRes({ feed: [post(actor, actor + "1", "junk", 5)] });
    }
    return jsonRes({}, 404);
  };
  const env = makeEnv();
  const t0 = Date.now();
  await run(env, true);
  const elapsed = Date.now() - t0;
  ok("parallel: 15 actor fetches started", starts === 15, "starts=" + starts);
  ok("parallel: max in-flight >= 10 (serial would be 1)", maxInFlight >= 10, "max=" + maxInFlight);
  ok("parallel: elapsed << serial 15x40ms", elapsed < 400, "elapsed=" + elapsed);
}

// ---- paging closes the gap: HWM advances past the full page ----
{
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.hostname !== "public.api.bsky.app") return jsonRes({}, 404);
    const actor = u.searchParams.get("actor"), cur = u.searchParams.get("cursor");
    calls.push(actor + "|" + (cur || ""));
    if (actor !== "epl.goalbot.dev") return jsonRes({ feed: [] });
    if (!cur) return jsonRes({ feed: Array.from({ length: 20 }, (_, i) => post(actor, "p1-" + i, "junk " + i, 1 + i)), cursor: "c1" });
    return jsonRes({ feed: [post(actor, "p2-0", "junk old", 25), post(actor, "p2-1", "junk older", 40)] });
  };
  const env = makeEnv();
  const last = iso(30);
  await env.STATE.put("last:epl.goalbot.dev", last);
  await run(env, false);
  ok("paging: page 2 fetched with cursor", calls.includes("epl.goalbot.dev|c1"), JSON.stringify(calls.filter((c) => c.startsWith("epl"))));
  const hwm = await env.STATE.get("last:epl.goalbot.dev");
  ok("paging: HWM advanced to newest once gap closed", hwm > last, "hwm=" + hwm + " last=" + last);
}

// ---- paging gap fail-closed: page 2 fails -> HWM held + logged ----
{
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.hostname !== "public.api.bsky.app") return jsonRes({}, 404);
    const actor = u.searchParams.get("actor"), cur = u.searchParams.get("cursor");
    if (actor !== "epl.goalbot.dev") return jsonRes({ feed: [] });
    if (!cur) return jsonRes({ feed: Array.from({ length: 20 }, (_, i) => post(actor, "g1-" + i, "junk " + i, 1 + i)), cursor: "c1" });
    return jsonRes({}, 500);
  };
  const env = makeEnv();
  const last = iso(30);
  await env.STATE.put("last:epl.goalbot.dev", last);
  await run(env, false);
  ok("gap: HWM held when paging cannot close (never swallow unseen)", (await env.STATE.get("last:epl.goalbot.dev")) === last);
  const rows = await guardRows(env);
  ok("gap: feed_page_gap logged", rows.some((r) => r.what === "feed_page_gap"), JSON.stringify(rows.map((r) => r.what)));
}

// ---- priority processing: goal actor (last in ACTORS) before FT actor (first) ----
{
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    if (u.hostname !== "public.api.bsky.app") return jsonRes({}, 404);
    const actor = u.searchParams.get("actor");
    if (actor === "epl.goalbot.dev") return jsonRes({ feed: [post(actor, "ft1", "🏁 FULLTIME — Real Madrid 2–1 Barcelona. La Liga", 40)] });
    if (actor === "worldcup.goalbot.dev") return jsonRes({ feed: [post(actor, "g1", "GOAL! 44' — A. Player scores for France. France 1–0 Brazil. FIFA World Cup", 40)] });
    return jsonRes({ feed: [] });
  };
  const env = makeEnv();
  await env.STATE.put("last:epl.goalbot.dev", iso(50));
  await env.STATE.put("last:worldcup.goalbot.dev", iso(50));
  await run(env, false);
  const rows = await guardRows(env);
  const drops = rows.filter((r) => r.what === "stale_drop").map((r) => String(r.message || r.text || ""));
  const gi = drops.findIndex((t) => t.includes("GOAL!")), fi = drops.findIndex((t) => t.includes("FULLTIME"));
  ok("priority: goal actor processed before FT actor", gi >= 0 && fi >= 0 && gi < fi, JSON.stringify(drops));
}

// ---- source pins ----
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
ok("pin: parallel fetch launch", src.includes("Promise.all(ACTORS.map((actor) => feedFetchActor(env, actor)))"));
ok("pin: cursor paging wired", src.includes("feedPageDecide({ last, cursor, oldest"));
ok("pin: gap holds HWM via blockedAny", src.includes("let blockedAny = !!entry.gap;"));
ok("pin: no serial actor fetch remains in run__0", !src.includes("for (const actor of ACTORS) {\n    actorsTried++;"));

console.log(`\nbl04d-e10-pra: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
