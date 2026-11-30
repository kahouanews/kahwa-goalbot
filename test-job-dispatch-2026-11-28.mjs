// test-job-dispatch-2026-11-28 — Fable chunk-6 N1 + N2 + N3 (2026-11-28, emergency fix).
// N1 (P0, secret leak): the generic ?job= map was ungated and a plain object
//   literal, so ?job=constructor resolved to Object and the handler returned
//   Response.json(env) — the whole worker env to anyone. ?job=table2 was also
//   ungated. Fix: feedAuthOk-gate both branches + null-prototype JOBS map +
//   hasOwnProperty + typeof f === "function".
// N2 (P0): the album-branch break sat OUTSIDE the success if — one failed
//   album starved every later league in T2_COMPS. REBASE NOTE (28 Nov,
//   main 40b33854): PR #85 already landed the F-WAVE F-3 fix for this —
//   break ONLY on success + continue on failure (and no fall-through to a
//   plain t2Publish). This file's N2 section therefore PINS F-3's behaviour
//   (a failed album leaves a visible skip from t2RoundAlbum itself and the
//   next league is still evaluated) rather than re-applying the fix.
// N3 (P0): t2scp was deleted the instant it was read, before any decision.
//   Fix: read-decide-delete — delete only on a confirmed live publish
//   (delivered, or dup_block = already out) or a terminal unknown-league
//   drop (guard-logged); emerald-held / dry / failed keeps the key, and the
//   key now carries a 24 h TTL (was 2 h).
// No live network: global fetch is stubbed. ?job=constructor is NEVER sent
// to the live worker — these tests run against the local module only, with
// fake secret values that must never appear in any response body.
import GOALBOT from "./worker.js";
import { table2Tick, feedAuthOk, T2_COMPS } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const KQ = "KQ-SECRET-7f3a9", ZN = "ZN-SECRET-7f3a9", WP = "WP-SECRET-7f3a9", BT = "BT-SECRET-7f3a9";
const SECRET_BITS = ["KQ-SECRET", "ZN-SECRET", "WP-SECRET", "BT-SECRET"];
const leaksSecrets = (body) => SECRET_BITS.some((s) => String(body).includes(s));

const ctx = { waitUntil: (p) => { try { Promise.resolve(p).catch(() => {}); } catch {} } };
function fakeState(seeds = {}) {
  const m = new Map(Object.entries(seeds));
  return { _m: m,
    get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); } };
}
function fetchEnv(extra = {}) {
  return { QUOTA_KEY: KQ, ZERNIO_KEY: ZN, WOOP_KEY: WP, BULLETIN_TOKEN: BT,
    QUOTA: "1", STORE_DO: "false", STATE: fakeState(), ...extra };
}
const callFetch = async (env, path, key) => {
  const headers = key ? { "x-kahwa-key": key } : {};
  const req = new Request("https://kahwa-goalbot.tffhjhfxdguu.workers.dev" + path, { headers });
  const res = await GOALBOT.fetch(req, env, ctx);
  return { status: res.status, body: await res.text() };
};

// ---------- (N1) source pins: the leak shape must be gone ----------
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf-8");
  check("(N1) source: null-prototype JOBS map", src.includes("Object.assign(Object.create(null)"));
  check("(N1) source: hasOwnProperty + typeof function guard", src.includes("Object.prototype.hasOwnProperty.call(JOBS, job)") && src.includes('typeof f === "function"'));
  check("(N1) source: no bare object-literal [job] lookup remains", !src.includes("} }[job]") && !src.includes("}[job]"));
  check("(N1) source: ?job=table2 branch is feedAuthOk-gated", /job === "table2"\) \{[^}]*feedAuthOk\(req, env\)/.test(src));
}

// ---------- (N1) live-shape probes against the local module ----------
// No key at all: every ?job= arm must 403 — even the prototype-poisoning ones.
for (const j of ["constructor", "__proto__", "toString", "fixtures", "table2", "feed&dry=1", "zzz-unknown"]) {
  const env = fetchEnv();
  const r = await callFetch(env, "/?job=" + j);
  check(`(N1) no key: ?job=${j} -> 403, no secrets`, r.status === 403 && !leaksSecrets(r.body), "status=" + r.status + " body=" + r.body.slice(0, 120));
}
// WITH a valid key: prototype jobs must NEVER return env contents — they fall
// through to the read-only status body.
for (const j of ["constructor", "__proto__", "toString", "zzz-unknown"]) {
  const env = fetchEnv();
  const r = await callFetch(env, "/?job=" + j, KQ);
  check(`(N1) with key: ?job=${j} -> 200 status body, no secrets`, r.status === 200 && !leaksSecrets(r.body) && r.body.includes('"ok":true'), "status=" + r.status + " body=" + r.body.slice(0, 160));
}
// Wrong key: still 403, still no secrets.
{
  const env = fetchEnv();
  const r = await callFetch(env, "/?job=constructor", "wrong-key");
  check("(N1) wrong key: ?job=constructor -> 403, no secrets", r.status === 403 && !leaksSecrets(r.body), "status=" + r.status);
}
// feedAuthOk unit pins (same gate the branch uses).
{
  const env = fetchEnv();
  check("(N1) feedAuthOk: header key ok", feedAuthOk(new Request("https://x/?job=feed", { headers: { "x-kahwa-key": KQ } }), env) === true);
  check("(N1) feedAuthOk: k= param ok", feedAuthOk(new Request("https://x/?job=feed&k=" + KQ), env) === true);
  check("(N1) feedAuthOk: wrong/missing key rejected", feedAuthOk(new Request("https://x/?job=feed&k=nope"), env) === false && feedAuthOk(new Request("https://x/?job=feed"), env) === false);
  check("(N1) feedAuthOk: no QUOTA_KEY configured -> false", feedAuthOk(new Request("https://x/?job=feed&k=" + KQ), {}) === false);
}

// ---------- (N1) gated jobs still work WITH a valid key ----------
// ?job=table2 with key: forced dry preview of eng.1 (ESPN/Cloudinary stubbed
// to empty) — must be 200 and must not leak; without key it was 403 above.
{
  globalThis.fetch = async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  const env = fetchEnv();
  const r = await callFetch(env, "/?job=table2&lg=eng.1", KQ);
  check("(N1) with key: ?job=table2 -> 200, no secrets", r.status === 200 && !leaksSecrets(r.body), "status=" + r.status + " body=" + r.body.slice(0, 200));
  globalThis.fetch = realFetch;
}

// ---------- (N3) t2scp read-decide-delete ----------
// Frozen clock: Thu 26 Nov 2026 22:10Z (same fixture night as the UECL test).
const NOW3 = Date.UTC(2026, 10, 26, 22, 10, 0);
function n3Env(seeds = {}, extra = {}) {
  return { TABLE_V2: "true", ENABLED: "true", ENABLED2: "true", ROUND_ALBUM: "false",
    STATE: fakeState(seeds), ...extra };
}
// (a) emerald-held companion SURVIVES (emerald on = CARD_TEMPLATE unset).
{
  const env = n3Env({ t2scp: "eng.1" });
  const out = await table2Tick(env, { now: NOW3 });
  check("(N3) emerald-held: t2scp key SURVIVES the tick", (await env.STATE.get("t2scp")) === "eng.1");
  check("(N3) emerald-held: out carries the emerald block skip", out.some((e) => e.lg === "eng.1" && /emerald_endround_blocked/.test(e.skip || "")), JSON.stringify(out).slice(0, 200));
}
// (b) unknown league: TERMINAL drop — deleted, but with a visible trace.
{
  const env = n3Env({ t2scp: "zzz.unknown" }, { CARD_TEMPLATE: "legacy" });
  const out = await table2Tick(env, { now: NOW3 });
  check("(N3) unknown league: t2scp key IS deleted (terminal drop)", (await env.STATE.get("t2scp")) === null);
  check("(N3) unknown league: out names the drop", out.some((e) => /unknown league/.test(e.skip || "")), JSON.stringify(out).slice(0, 200));
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf-8");
  check("(N3) unknown league: guard-logged (t2scp_drop_unknown)", src.includes('guardLog(env, "t2scp_drop_unknown"'));
}
// (c) dry/paused tick does NOT consume the companion (ESPN statistics stub:
// fewer than 5 leaders, so scorersCard returns before any post).
{
  globalThis.fetch = async (url) => {
    if (String(url).includes("/statistics")) return new Response(JSON.stringify({ stats: [] }), { status: 200, headers: { "content-type": "application/json" } });
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  const env = n3Env({ t2scp: "eng.1" }, { CARD_TEMPLATE: "legacy" });
  delete env.ENABLED2; // paused -> dry tick
  const out = await table2Tick(env, { now: NOW3 });
  check("(N3) dry/paused: t2scp key SURVIVES the tick", (await env.STATE.get("t2scp")) === "eng.1", JSON.stringify(out).slice(0, 200));
  globalThis.fetch = realFetch;
}
// (d) confirmed live publish DOES delete the key: 5 Arabic-resolvable
// scorers + Make webhook 2xx.
{
  const leaders = (names) => names.map(([en, team, v]) => ({ athlete: { displayName: en, team: { id: "1", displayName: team } }, value: v }));
  const STATS = { stats: [{ name: "goalsLeaders", leaders: leaders([
    ["Mohamed Salah", "Liverpool", 12], ["Erling Haaland", "Manchester City", 11],
    ["Harry Kane", "Bayern Munich", 10], ["Kylian Mbappe", "Real Madrid", 9],
    ["Robert Lewandowski", "Barcelona", 8]]) }] };
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("/statistics")) return new Response(JSON.stringify(STATS), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("example.invalid/make")) return new Response("ok", { status: 200 });
    if (u.includes("cloudinary")) return new Response(JSON.stringify({ secure_url: "https://example.invalid/card.jpg" }), { status: 200, headers: { "content-type": "application/json" } });
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  const env = n3Env({ t2scp: "eng.1" }, { CARD_TEMPLATE: "legacy", MAKE_WEBHOOK2: "https://example.invalid/make", MONTHLY_CAP2: "450" });
  const out = await table2Tick(env, { now: NOW3 });
  check("(N3) confirmed publish: t2scp key IS deleted", (await env.STATE.get("t2scp")) === null, JSON.stringify(out).slice(0, 300));
  globalThis.fetch = realFetch;
}
// (e) the t2scp write carries a 24 h TTL (was 2 h).
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf-8");
  check("(N3) source: t2scp put uses 24 h TTL (86400)", src.includes('put("t2scp", C.lg, { expirationTtl: 86400 })'));
}

// ---------- (N2) failed album does not break the league loop ----------
// Two UEFA leagues in T2_COMPS order (uel before uecl), both round-complete
// tonight; the UEL render fails (Cloudinary no public_id) while the UECL
// render succeeds. DRY tick (ENABLED2 unset), legacy card path, frozen clock.
{
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [NOW3])); }
    static now() { return NOW3; }
  };
  const st = (n, v) => ({ name: n, value: v });
  const entry = ([id, en, rank, pts]) => ({ team: { id, displayName: en, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] },
    note: { description: "" },
    stats: [st("rank", rank), st("gamesPlayed", 4), st("wins", Math.floor(pts / 3)), st("ties", pts % 3), st("losses", 0),
      st("pointsFor", 8), st("pointsAgainst", 4), st("pointDifferential", 4), st("points", pts)] });
  // 12 rows, all ids in T2_NAMES (same pool as the UECL test fixture).
  const ROWS = [["2790", "RB Salzburg", 1, 12], ["622", "Ferencváros", 2, 10], ["433", "Sparta Prague", 3, 9],
    ["139", "Ajax", 4, 8], ["2994", "Braga", 5, 7], ["441", "Anderlecht", 6, 6], ["3611", "Gent", 7, 5],
    ["620", "Brann", 8, 4], ["987", "Lillestrom", 9, 4], ["2990", "Lech Poznań", 10, 3],
    ["20024", "Ararat-Armenia", 11, 1], ["2528", "Kairat Almaty", 12, 0]];
  const STANDINGS = { children: [{ standings: { entries: ROWS.map(entry) } }] };
  const sbEv = (id, date, home, away) => ({ id, date,
    status: { type: { completed: true, state: "post", name: "STATUS_FULL_TIME" } },
    competitions: [{ competitors: [
      { homeAway: "home", team: { id: "1", displayName: home } },
      { homeAway: "away", team: { id: "2", displayName: away } } ] }] });
  const SB_DONE = { events: [
    sbEv("700001", "2026-11-26T17:45:00Z", "RB Salzburg", "Ararat-Armenia"),
    sbEv("700002", "2026-11-26T20:00:00Z", "Crystal Palace", "Real Sociedad")] };
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("fotmob.com")) return new Response("{}", { status: 404 });
    if (u.includes("/scoreboard?dates=20261126")) return new Response(JSON.stringify(SB_DONE), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("/scoreboard?dates=")) return new Response(JSON.stringify({ events: [] }), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("/standings")) return new Response(JSON.stringify(STANDINGS), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("api.cloudinary.com")) {
      // The render file URL rides in the FormData "file" field and ends with
      // the league base (t2v3_uel / t2v3_uecl): fail UEL, succeed UECL.
      let file = "";
      try { file = String(opts?.body?.get?.("file") || ""); } catch {}
      if (file.includes("t2v3_uel")) return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
      return new Response(JSON.stringify({ public_id: "t2c_ok_uecl" }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
  const seen = String(NOW3 - 3600000); // settle (8 min) long past for both leagues
  const env = { TABLE_V2: "true", ROUND_ALBUM: "true", CARD_TEMPLATE: "legacy",
    STATE: fakeState({ "t2seen:uefa.europa:20261126": seen, "t2seen:uefa.europa.conf:20261126": seen }) };
  const out = await table2Tick(env, { now: NOW3 });
  const uel = out.find((e) => e.lg === "uefa.europa" && e.skip);
  const uecl = out.find((e) => e.lg === "uefa.europa.conf");
  check("(N2) UEL album failed AND left a visible skip (t2RoundAlbum's own entry)", !!uel, JSON.stringify(out).slice(0, 500));
  check("(N2) UECL (later in T2_COMPS) was still evaluated after the UEL failure", !!uecl, JSON.stringify(out).slice(0, 500));
  check("(N2) UECL round album posted (queued in dry mode)", !!uecl && uecl.kind === "round_album" && uecl.queued === true, JSON.stringify(uecl || {}).slice(0, 300));
  check("(N2) UEL day was NOT sealed on the failed album", (await env.STATE.get("t2day:uefa.europa:20261126")) === null);
  globalThis.fetch = realFetch;
  globalThis.Date = RealDate;
}

console.log(`DONE pass=${pass} fail=${fail}`);
if (fail) process.exitCode = 1;
