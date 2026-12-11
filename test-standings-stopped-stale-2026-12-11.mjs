// test-standings-stopped-stale-2026-12-11.mjs — emerald_endround_blocked radical fix
// (Momo 11 Dec 2026: "حل كل شيء جذريا بعد بحث عميق"). Root cause: while publishing
// was stopped, standingsRun built the caption + logged emerald_endround_blocked +
// send2_stopped every :05/:20/:35/:50 slot and sealed nothing (send2 settled:false),
// retrying a stale bra.1 R38 / sau.1 R14 table for days (7-11 Dec guard-log flood).
// Covers the 4-part design:
//   Part 1 stopped-state parity (warm-snap): gate/fetch/snapshot warm while stopped;
//     caption/render/blocked-log/send2 never execute; nothing sealed; ENABLED2
//     seal-without-posting trap closed at the caller; legacy migration deferred.
//   Part 2 resume-stale guard: last FT > 72h seals "stale" (even while stopped),
//     one standings_stale_sealed line, never posted; 71h posts / 73h seals.
//   Part 3 ENDROUND_ZONES bra.1/sau.1/egy.1 explicit + endroundZonesFor exact-fit
//     validation (row-mismatch -> null -> text-only, never a wrong paint).
//   Part 4 guardLogOnce throttles: blocked / send2_stopped / table2 held logs,
//     one line per key per day, no caption dump.
// No live network: global fetch is stubbed (ESPN scoreboard/standings, Wikipedia,
// FotMob, render-table, Cloudinary).
import { standingsRun, table2Tick, send2, guardFlush, guardLogOnce, ENDROUND_ZONES, endroundZonesFor, ST_POST_MAX_AGE_MS, ENDROUND_RENDER_URL } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const pngResp = () => new Response(PNG_1x1, { status: 200, headers: { "content-type": "image/png" } });
const H = 3600000, NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");

function fakeEnv(extra = {}) {
  const m = new Map();
  return { TABLE_V2: "true", ENABLED: "true", ENDROUND_RENDER_KEY: "test-key", ...extra,
    STATE: { _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
const sbEv = (home, away, state, ms) => ({
  id: "e" + home + away, date: iso(ms), status: { type: { state } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: home } },
    { homeAway: "away", team: { displayName: away } } ] }],
});
const stEnt = (id, name, rank, pts, gp) => ({ team: { id: String(id), displayName: name, logos: [{ href: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` }] }, stats: [
  { name: "rank", value: rank }, { name: "points", value: pts }, { name: "gamesPlayed", value: gp },
  { name: "wins", value: 10 }, { name: "ties", value: 4 }, { name: "losses", value: 2 },
  { name: "pointsFor", value: 30 }, { name: "pointsAgainst", value: 12 }, { name: "pointDifferential", value: 18 } ] });
const BRA_TEAMS = ["Flamengo", "Palmeiras", "Cruzeiro", "Mirassol", "Botafogo", "Bahia", "Fluminense", "São Paulo", "Grêmio", "Bragantino", "Atlético Mineiro", "Santos", "Corinthians", "Vasco da Gama", "Vitória", "Internacional", "Ceará", "Fortaleza", "Juventude", "Sport Recife"];
const SAU_TEAMS = ["Al Hilal", "Al Nassr", "Al Qadsiah", "Al Ahli", "Al Ittihad", "Al Taawoun", "Al Ettifaq", "Al Fateh", "Al Shabab", "Al Fayha", "Al Khaleej", "Al Riyadh", "Damac", "Al Okhdood", "Al Hazem", "Al Najma", "Al Kholood", "Neom"];
const tableOf = (teams, gp, n = teams.length) => ({ children: [{ name: "2026", standings: { entries: teams.slice(0, n).map((t, i) => stEnt(100 + i, t, i + 1, 82 - i * 3, gp)) } }] });

// Mutable fixtures: each scenario sets SB/STANDINGS then runs.
let SB = {}, STANDINGS = {}, renderPayloads = [], fetchUrls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url); fetchUrls.push(u);
  const body = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (u === ENDROUND_RENDER_URL) { renderPayloads.push(JSON.parse(String(opts.body || "{}"))); return pngResp(); }
  if (u.includes("api.cloudinary.com")) return body({ public_id: "kahwa_br/endround_test", secure_url: "https://res.cloudinary.com/x/image/upload/kahwa_br/endround_test.png" });
  if (u.includes("res.cloudinary.com")) return pngResp();
  if (u.includes("fotmob.com")) return body({ leagues: [] });
  if (u.includes("thesportsdb.com")) return body({ events: null });
  if (u.includes("/scoreboard?dates=")) { const lg = (u.match(/soccer\/([^/]+)\/scoreboard/) || [])[1] || ""; return body(SB[lg] || { events: [] }); }
  if (u.includes("/standings")) { const lg = (u.match(/soccer\/([^/]+)\/standings/) || [])[1] || "";
    if (lg === "egy.1") return body({ error: "unknown league" }, 400); // ESPN egy.1 is dead (verified live 11 Dec 2026)
    return body(STANDINGS[lg] || { children: [] }); }
  if (u.includes("en.wikipedia.org")) return body({ query: { pages: [] } });
  if (u.includes("wikidata.org") || u.includes("ar.wikipedia.org")) return body({ query: { search: [] }, search: [] });
  return body({}, 404);
};
const guardEntries = async () => { const flushed = []; const fenv = { STATE: { get: async () => "[]", putBatched: async (k, v) => { flushed.push(v); } } }; await guardFlush(fenv); return flushed.flatMap((v) => { try { return JSON.parse(v); } catch { return []; } }); };
const standingsPosts = (out) => out.filter((o) => o.kind === "standings");
async function ageSnaps(env) {
  for (const k of [...env.STATE._m.keys()].filter((x) => x.startsWith("st:snap:"))) {
    const s = JSON.parse(env.STATE._m.get(k)); s.t = Date.now() - 3 * H; env.STATE._m.set(k, JSON.stringify(s));
  }
  await env.STATE.delete("stlock");
}
async function settle(env) { const o = await standingsRun(env, false, false); await ageSnaps(env); return o; }
const braFresh = (lastFT, gp = 38, n = 20) => {
  SB = { "bra.1": { events: [sbEv("Flamengo", "Palmeiras", "post", lastFT), sbEv("Botafogo", "São Paulo", "post", lastFT - 2 * H)] } };
  STANDINGS = { "bra.1": tableOf(BRA_TEAMS, gp, n) };
};

// ---------- Part 3 units: zones config exact + validation ----------
check("zones: ST_POST_MAX_AGE_MS is 72h", ST_POST_MAX_AGE_MS === 72 * 3600000);
check("zones: bra.1 exact", JSON.stringify(ENDROUND_ZONES["bra.1"]) === JSON.stringify([
  { start: 1, end: 4, color: "#35E5A0", label: "كأس ليبرتادوريس" }, { start: 5, end: 5, color: "#8BE8C6", label: "تصفيات كأس ليبرتادوريس" },
  { start: 6, end: 11, color: "#F2B705", label: "كأس سودأمريكانا" }, { start: 17, end: 20, color: "#F23D53", label: "الهبوط" }]));
check("zones: sau.1 exact", JSON.stringify(ENDROUND_ZONES["sau.1"]) === JSON.stringify([
  { start: 1, end: 3, color: "#35E5A0", label: "دوري أبطال آسيا للنخبة" }, { start: 4, end: 5, color: "#8BE8C6", label: "تصفيات دوري أبطال آسيا للنخبة" },
  { start: 6, end: 6, color: "#F2B705", label: "دوري أبطال آسيا 2" }, { start: 16, end: 18, color: "#F23D53", label: "الهبوط" }]));
check("zones: egy.1 exact", JSON.stringify(ENDROUND_ZONES["egy.1"]) === JSON.stringify([
  { start: 1, end: 6, color: "#35E5A0", label: "مجموعة التتويج" }]));
const rowsN = (n) => Array.from({ length: n }, (_, i) => ({ r: i + 1 }));
check("zonesFor: bra 20 rows fits", endroundZonesFor("bra.1", rowsN(20)) === ENDROUND_ZONES["bra.1"]);
check("zonesFor: bra 19 rows -> null (never wrong paint)", endroundZonesFor("bra.1", rowsN(19)) === null);
check("zonesFor: bra 21 rows -> null", endroundZonesFor("bra.1", rowsN(21)) === null);
check("zonesFor: sau 18 rows fits", endroundZonesFor("sau.1", rowsN(18)) === ENDROUND_ZONES["sau.1"]);
check("zonesFor: sau 20 rows -> null", endroundZonesFor("sau.1", rowsN(20)) === null);
check("zonesFor: egy 20 rows fits", endroundZonesFor("egy.1", rowsN(20)) === ENDROUND_ZONES["egy.1"]);
check("zonesFor: egy 18 rows -> null", endroundZonesFor("egy.1", rowsN(18)) === null);
check("zonesFor: arg.1 unpinned keeps trusted config", endroundZonesFor("arg.1", rowsN(4)) === ENDROUND_ZONES["arg.1"]);
check("zonesFor: unknown league -> null", endroundZonesFor("uefa.champions", rowsN(36)) === null);
check("zonesFor: empty rows -> null", endroundZonesFor("bra.1", []) === null);

// ---------- Part 1: under-stop zero send/render/blocked + snapshot warm + not sealed ----------
{
  braFresh(NOW - 5 * H);
  renderPayloads = []; await guardEntries(); // drain buffer
  const env = fakeEnv({ ENABLED: "false", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.com/make2" });
  const out1 = await settle(env); // first run stores the snapshot
  check("stopped: snapshot warmed while stopped", [...env.STATE._m.keys()].some((k) => k.startsWith("st:snap:bra.1")), JSON.stringify([...env.STATE._m.keys()]));
  const out = await standingsRun(env, false, false);
  check("stopped: zero standings posts", standingsPosts(out).length === 0, JSON.stringify(out));
  check("stopped: skip says publishing stopped (not sealed)", out.some((o) => o.id === "bra.1" && o.skip === "publishing stopped (not sealed)"), JSON.stringify(out.filter((o) => o.id === "bra.1")));
  check("stopped: round NOT sealed", (await env.STATE.get("st:round:bra.1:38")) === null);
  check("stopped: zero render calls", renderPayloads.length === 0, String(renderPayloads.length));
  const logged = await guardEntries();
  check("stopped: zero emerald_endround_blocked lines", !logged.some((l) => l.what === "emerald_endround_blocked"), JSON.stringify(logged.map((l) => l.what)));
  check("stopped: zero send2_stopped lines", !logged.some((l) => l.what === "send2_stopped"), JSON.stringify(logged.map((l) => l.what)));
  // resume: posts once + seals; second run silent
  env.ENABLED = "true"; delete env.ENABLED2; delete env.MAKE_WEBHOOK2; // diagnostic settled path (P0-7/P0-8 pinned)
  await env.STATE.delete("stlock");
  const outR = await standingsRun(env, false, false);
  const posts = standingsPosts(outR);
  check("resume fresh: posts once", posts.length === 1 && posts[0].message.includes("الدوري البرازيلي"), JSON.stringify(posts.map((p) => p.message.split("\n")[0])));
  check("resume fresh: card rendered with bra zones", renderPayloads.length === 1 && JSON.stringify(renderPayloads[0].zones) === JSON.stringify(ENDROUND_ZONES["bra.1"]), JSON.stringify(renderPayloads.map((p) => p.zones)));
  check("resume fresh: post carries card image", !!(posts[0] && posts[0].image && posts[0].image.includes("kahwa_emerald_endround")), JSON.stringify(posts.map((p) => (p.image || "").slice(0, 60))));
  check("resume fresh: round sealed", (await env.STATE.get("st:round:bra.1:38")) === "1");
  await env.STATE.delete("stlock");
  const outR2 = await standingsRun(env, false, false);
  check("resume fresh: second run re-posts nothing", standingsPosts(outR2).length === 0 && outR2.some((o) => (o.skip || "").includes("already posted round")), JSON.stringify(outR2));
}

// ---------- Part 2: resume stale 8d seals stale + one log + silent second run ----------
{
  braFresh(NOW - 8 * 24 * H);
  await guardEntries();
  const env = fakeEnv();
  await settle(env);
  const out = await standingsRun(env, false, false);
  check("stale 8d: no post", standingsPosts(out).length === 0, JSON.stringify(out));
  check("stale 8d: sealed stale", (await env.STATE.get("st:round:bra.1:38")) === "stale");
  const logged = await guardEntries();
  const staleLines = logged.filter((l) => l.what === "standings_stale_sealed");
  check("stale 8d: exactly one standings_stale_sealed line with age_h", staleLines.length === 1 && /age_h=19[0-9]/.test(staleLines[0].text), JSON.stringify(staleLines));
  await env.STATE.delete("stlock");
  const out2 = await standingsRun(env, false, false);
  const logged2 = await guardEntries();
  check("stale 8d: second run silent (no post, no new stale line)", standingsPosts(out2).length === 0 && !logged2.some((l) => l.what === "standings_stale_sealed"), JSON.stringify(logged2.map((l) => l.what)));
}

// ---------- Part 2 boundary: 71h posts / 73h seals ----------
{
  braFresh(NOW - 71 * H);
  const env = fakeEnv();
  await settle(env);
  const out = await standingsRun(env, false, false);
  check("boundary 71h: posts", standingsPosts(out).length === 1, JSON.stringify(out.map((o) => o.skip || o.kind)));
  check("boundary 71h: sealed as posted", (await env.STATE.get("st:round:bra.1:38")) === "1");
}
{
  braFresh(NOW - 73 * H);
  const env = fakeEnv();
  await settle(env);
  const out = await standingsRun(env, false, false);
  check("boundary 73h: no post, sealed stale", standingsPosts(out).length === 0 && (await env.STATE.get("st:round:bra.1:38")) === "stale", JSON.stringify(out));
}

// ---------- Part 2: stale while stopped seals; resume never posts it ----------
{
  braFresh(NOW - 8 * 24 * H);
  const env = fakeEnv({ ENABLED: "false", ENABLED2: "true" });
  await settle(env);
  const out = await standingsRun(env, false, false);
  check("stale while stopped: sealed stale under stop", (await env.STATE.get("st:round:bra.1:38")) === "stale" && standingsPosts(out).length === 0, JSON.stringify(out));
  env.ENABLED = "true"; delete env.ENABLED2;
  await env.STATE.delete("stlock");
  const outR = await standingsRun(env, false, false);
  check("stale while stopped: resume does not post the stale table", standingsPosts(outR).length === 0, JSON.stringify(outR));
}

// ---------- Part 1: ENABLED2 trap skip, then posts after flip ----------
{
  braFresh(NOW - 5 * H);
  renderPayloads = [];
  const env = fakeEnv({ ENABLED: "true", ENABLED2: "false", MAKE_WEBHOOK2: "https://example.com/make2" });
  await settle(env);
  const out = await standingsRun(env, false, false);
  check("ENABLED2 trap: skip disabled (not sealed)", out.some((o) => o.id === "bra.1" && o.skip === "disabled: ENABLED2/webhook (not sealed)"), JSON.stringify(out.filter((o) => o.id === "bra.1")));
  check("ENABLED2 trap: no post, no seal, no render", standingsPosts(out).length === 0 && (await env.STATE.get("st:round:bra.1:38")) === null && renderPayloads.length === 0);
  delete env.ENABLED2; delete env.MAKE_WEBHOOK2; // flip back to a working config (diagnostic settled)
  await env.STATE.delete("stlock");
  const out2 = await standingsRun(env, false, false);
  check("ENABLED2 trap: posts after flip + seals", standingsPosts(out2).length === 1 && (await env.STATE.get("st:round:bra.1:38")) === "1", JSON.stringify(out2.map((o) => o.skip || o.kind)));
}
{
  braFresh(NOW - 5 * H);
  const env = fakeEnv({ ENABLED: "true", ENABLED2: "true" }); // no MAKE_WEBHOOK2
  await settle(env);
  const out = await standingsRun(env, false, false);
  check("webhook missing: skip disabled (not sealed)", out.some((o) => o.id === "bra.1" && o.skip === "disabled: ENABLED2/webhook (not sealed)") && (await env.STATE.get("st:round:bra.1:38")) === null, JSON.stringify(out.filter((o) => o.id === "bra.1")));
}

// ---------- Part 1: legacy migration deferred while stopped ----------
{
  braFresh(NOW - 5 * H);
  const env = fakeEnv({ ENABLED: "false", ENABLED2: "true" });
  await env.STATE.put(`st:bra.1:${ymd(new Date(NOW - 5 * H))}`, "1"); // old date key
  await settle(env);
  const out = await standingsRun(env, false, false);
  check("legacy deferred: no migration seal while stopped", (await env.STATE.get("st:round:bra.1:38")) === null && standingsPosts(out).length === 0, JSON.stringify(out));
  env.ENABLED = "true"; delete env.ENABLED2;
  await env.STATE.delete("stlock");
  const out2 = await standingsRun(env, false, false);
  check("legacy deferred: migration seals on resume, no re-post", (await env.STATE.get("st:round:bra.1:38")) === "1" && standingsPosts(out2).length === 0, JSON.stringify(out2));
}

// ---------- Part 3 integration: sau.1 card with zones; row-mismatch text-only ----------
{
  SB = { "ksa.1": { events: [sbEv("Al Hilal", "Al Nassr", "post", NOW - 5 * H)] }, "sau.1": { events: [sbEv("Al Hilal", "Al Nassr", "post", NOW - 5 * H)] } };
  STANDINGS = { "ksa.1": tableOf(SAU_TEAMS, 14) };
  renderPayloads = [];
  const env = fakeEnv();
  await settle(env);
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out);
  check("sau: posts with card", posts.length === 1 && posts[0].message.includes("الدوري السعودي") && !!(posts[0].image || "").includes("kahwa_emerald_endround"), JSON.stringify(posts.map((p) => [p.message.split("\n")[0], (p.image || "").slice(0, 50)])));
  check("sau: payload zones exact", renderPayloads.length === 1 && JSON.stringify(renderPayloads[0].zones) === JSON.stringify(ENDROUND_ZONES["sau.1"]), JSON.stringify(renderPayloads.map((p) => p.zones)));
}
{
  braFresh(NOW - 5 * H, 38, 19); // 19 rows: zones do not fit
  renderPayloads = []; await guardEntries();
  const env = fakeEnv();
  await settle(env);
  const out = await standingsRun(env, false, false);
  const posts = standingsPosts(out);
  check("row-mismatch: posts text-only (no wrong paint)", posts.length === 1 && posts[0].image === "" && renderPayloads.length === 0, JSON.stringify(posts.map((p) => p.image)));
  const logged = await guardEntries();
  const blocked = logged.filter((l) => l.what === "emerald_endround_blocked");
  check("row-mismatch: one blocked line, no caption dump", blocked.length === 1 && !blocked[0].text.includes("ترتيب") && blocked[0].text.includes("rows=19"), JSON.stringify(blocked));
}

// ---------- Part 4: blocked throttle 3 runs -> 1 line (send2 day-cap refusal retries) ----------
{
  braFresh(NOW - 5 * H, 38, 19);
  await guardEntries();
  const env = fakeEnv();
  await env.STATE.put("pday:" + new Date().toISOString().slice(0, 10), "999"); // day cap reached: send2 refuses, round stays unsealed
  await settle(env);
  for (let i = 0; i < 3; i++) { await standingsRun(env, false, false); await env.STATE.delete("stlock"); }
  const logged = await guardEntries();
  check("blocked throttle: 3 runs -> 1 blocked line", logged.filter((l) => l.what === "emerald_endround_blocked").length === 1, JSON.stringify(logged.map((l) => l.what)));
  check("blocked throttle: round still unsealed (retryable)", (await env.STATE.get("st:round:bra.1:38")) === null);
}

// ---------- Part 4: send2_stopped throttle per kind/day ----------
{
  await guardEntries();
  const env = fakeEnv({ ENABLED: "false", ENABLED2: "true" });
  const msg = "اختبار\n\n🕘 الجزائر 20:00 | غرينتش 19:00 | السعودية 22:00\n\n#كرة_القدم";
  const out = [];
  for (let i = 0; i < 3; i++) await send2(env, "standings", msg, false, out, "");
  for (let i = 0; i < 2; i++) await send2(env, "lineup", msg, false, out, "");
  const logged = await guardEntries();
  const stopped = logged.filter((l) => l.what === "send2_stopped");
  check("send2_stopped throttle: 3 standings + 2 lineup -> 2 lines (one per kind)", stopped.length === 2, JSON.stringify(stopped));
}

// ---------- Part 4: guardLogOnce unit (3 -> 1, fail-open) ----------
{
  await guardEntries();
  const env = fakeEnv();
  for (let i = 0; i < 3; i++) await guardLogOnce(env, "stblog:bra.1:38:20261211", "emerald_endround_blocked", "x", ["bra.1"]);
  const logged = await guardEntries();
  check("guardLogOnce: 3 calls same key -> 1 line", logged.filter((l) => l.what === "emerald_endround_blocked").length === 1, JSON.stringify(logged));
  const broken = { STATE: { get: async () => { throw new Error("kv down"); }, put: async () => { throw new Error("kv down"); } } };
  await guardLogOnce(broken, "k", "emerald_endround_blocked", "y", []);
  const logged2 = await guardEntries();
  check("guardLogOnce: fail-open toward visibility on store failure", logged2.filter((l) => l.what === "emerald_endround_blocked").length === 1, JSON.stringify(logged2));
}

// ---------- Part 4: table2 held throttle (albq + scorers companion) ----------
{
  await guardEntries();
  const env = fakeEnv({ ENABLED: "false", ENABLED2: "true", ROUND_ALBUM: "true" });
  await env.STATE.put("albq", JSON.stringify([{ key: "eng.1:round:16", due: NOW - 1000 }]));
  await env.STATE.put("t2scp", "eng.1");
  for (let i = 0; i < 3; i++) { await table2Tick(env, {}); await env.STATE.delete("t2lock"); }
  const logged = await guardEntries();
  const held = logged.filter((l) => l.what === "emerald_endround_blocked");
  check("table2 held throttle: 3 ticks -> 1 albq line + 1 scp line", held.length === 2, JSON.stringify(held));
}

// ---------- Dry preview unaffected (stopped env, dry+force still previews) ----------
{
  braFresh(NOW - 5 * H);
  const env = fakeEnv({ ENABLED: "false", ENABLED2: "true" });
  const out = await standingsRun(env, true, true);
  check("dry preview: standings post previewed while stopped", standingsPosts(out).length >= 1, JSON.stringify(out.map((o) => o.skip || o.kind)));
  check("dry preview: nothing sealed", (await env.STATE.get("st:round:bra.1:38")) === null);
}

globalThis.fetch = realFetch;
console.log(`standings-stopped-stale: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
