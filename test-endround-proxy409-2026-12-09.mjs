// test-endround-proxy409-2026-12-09.mjs — emerald-endround 409 fix (unified design §7)
// Fable's T1–T16 as the base, plus GPT's server-vocabulary-409 and budget-guard
// cases as T17–T18. No live network: global fetch is stubbed (render-table,
// Cloudinary, /health).
// Run: node test-endround-proxy409-2026-12-09.mjs  (exit 1 on any FAIL)
//
// Notes (recorded divergences from the design text — see the implementation record):
// - OQ-2: the exact proxy 409 body was never captured live (the machine was RUNNING
//   at implementation time, so the read-only capture was impossible). The T1 fixture
//   uses the documented machine_cooldown shape from RESEARCH.md; the first
//   post-deploy occurrence pins the real body.
// - T1 is the only test that burns a real 15 s wall-clock wait (the settled delay).
//   Every other retry test sets env.__endroundRetryDelayMs = 0 and asserts the
//   settled default via ENDROUND_RETRY_DELAY_MS === 15000.
// - T11 as written assumes a 30 s attempt-1 trips the clock guard; the settled
//   formula trips it only when elapsed > 30 s (30+15+20 = 65 is NOT > 65 — a real
//   30 s timeout always lands at ~30.0x s, so the guard trips in practice). The test
//   pins the guard with a 45 s elapsed (skip) and a 20 s elapsed (retry).
// - T12: the guard LINE is capped at the live guardLog text cap of 200 chars
//   (worker.js:576), not 400 — the 240-byte CAPTURE is asserted on the outcome,
//   the line carries a shortened excerpt and stays ≤200 (which also satisfies ≤400).
// - The streak is the proxy-failure count since the last recovery, kept in the
//   ledger's additive `streak` field (the design's shape has no streak field, so
//   "consecutive" is not derivable from it alone).
import { emeraldEndroundCard, t2Publish, ENDROUND_RENDER_URL, ENDROUND_ZONES, classifyRenderOutcome, prewarmRenderTable, ENDROUND_COOLDOWN_MEMO, ENDROUND_RETRY_DELAY_MS, endroundCooldownResetForTest, guardFlush, resetGuardBuf, subReset } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + String(extra).slice(0, 400))); cond ? pass++ : fail++; };

// 1x1 transparent PNG (valid magic bytes; the card builder only checks the PNG header)
const PNG_1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const pngResp = () => new Response(PNG_1x1, { status: 200, headers: { "content-type": "image/png" } });
const realFetch = globalThis.fetch;

function fakeEnv(extra = {}) {
  const m = new Map();
  return { TABLE_V2: "true", ENABLED: "true", ENDROUND_RENDER_KEY: "test-key", ...extra,
    STATE: { _m: m,
      get: async (k, type) => { const v = m.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      putBatched: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
      delete: async (k) => { m.delete(k); } } };
}
const guardEntries = async (env) => { const flushed = []; const fenv = { STATE: { get: async () => "[]", putBatched: async (k, v) => { flushed.push(v); } } }; await guardFlush(fenv); return flushed.flatMap((v) => { try { return JSON.parse(v); } catch { return []; } }); };

const T2_ROWS = [
  { rank: 1, team: "شبيبة القبائل", played: 10, W: 6, D: 3, L: 1, GF: 14, GA: 4, GD: 10, pts: 21, form: null, crestUrl: "https://images.fotmob.com/image_resources/logo/teamlogo/101630.png" },
  { rank: 2, team: "شباب بلوزداد", played: 9, W: 6, D: 2, L: 1, GF: 13, GA: 8, GD: 5, pts: 20, form: null },
];
const PAYLOAD = { league: "alg", round: 12, rows: T2_ROWS, zones: ENDROUND_ZONES.alg };
// t2Publish fixture (same C/T as test-endround-2026-11-24 §(g))
const T = { n: 34, sig: "s", psig: "p",
  rows: [
    { id: "1", en: "Arsenal", ar: "أرسنال", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/359.png", rank: 1, P: 34, W: 22, D: 8, L: 4, GF: 60, GA: 30, GD: 30, PTS: 74, note: "Champions League" },
    { id: "2", en: "Liverpool", ar: "ليفربول", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/364.png", rank: 2, P: 34, W: 21, D: 9, L: 4, GF: 58, GA: 32, GD: 26, PTS: 72, note: "Champions League" },
    { id: "3", en: "Chelsea", ar: "تشيلسي", logo: "https://a.espncdn.com/i/teamlogos/soccer/500/363.png", rank: 3, P: 34, W: 18, D: 10, L: 6, GF: 50, GA: 35, GD: 15, PTS: 64, note: "" },
    { id: "4", en: "Ipswich", ar: "إبسويتش", logo: "", rank: 4, P: 34, W: 5, D: 8, L: 21, GF: 25, GA: 60, GD: -35, PTS: 23, note: "Relegation" },
  ], form: { 1: "WDLWW", 2: "WWLWD" } };
const C = { lg: "eng.1", key: "eng", ar: "الدوري الإنجليزي الممتاز" };

let renderCalls = 0, healthCalls = 0, healthStatus = 404, healthThrow = false;
let renderHandler = null; // (n) => Response | throw — n is the 1-based render call index
function stub() {
  renderCalls = 0; healthCalls = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u === ENDROUND_RENDER_URL) { renderCalls++; if (renderHandler) return renderHandler(renderCalls, opts); return pngResp(); }
    if (u.endsWith("/health")) { healthCalls++; if (healthThrow) throw new Error("health down"); return new Response(JSON.stringify({}), { status: healthStatus }); }
    if (u.includes("api.cloudinary.com")) return new Response(JSON.stringify({ public_id: "kahwa_br/endround_test123", secure_url: "https://res.cloudinary.com/l7scqr2u/image/upload/kahwa_br/endround_test123.png" }), { status: 200, headers: { "content-type": "application/json" } });
    if (u.includes("res.cloudinary.com")) return pngResp();
    return new Response(JSON.stringify({}), { status: 404 });
  };
}
const proxy409 = (body = { error: "machine_cooldown", until: "2026-12-09T05:40:19Z" }) => new Response(JSON.stringify(body), { status: 409, headers: { "content-type": "application/json" } });
const serverResp = (status, body = {}, server = "BaseHTTP/0.6 Python/3.12.3") => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { server, "content-type": "application/json" } });
const direct = (env, lg = "alg", zone = "", rnd = 12) => emeraldEndroundCard(env, { lg, lgAr: "x", zone, rnd, payload: PAYLOAD });

// ---------- T1: proxy 409 machine_cooldown, real 15 s gap ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub(); healthStatus = 404; healthThrow = false;
  renderHandler = () => proxy409();
  const env = { ENDROUND_RENDER_KEY: "test-key" }; // NO delay override: the real 15 s wait
  const t0 = Date.now();
  let e = null; try { await direct(env); } catch (err) { e = err; }
  const el = Date.now() - t0;
  check("T1: proxy 409 machine_cooldown throws HTTP 409", e && /HTTP 409/.test(e.message), e && e.message);
  check("T1: exactly 2 attempts", renderCalls === 2, "calls=" + renderCalls);
  check("T1: 15 s gap (real wait)", el >= 14000 && el < 25000, "elapsed=" + el);
  check("T1: class=proxy, machine_cooldown_signal=true", e && e.renderOutcome && e.renderOutcome.class === "proxy" && e.renderOutcome.machine_cooldown_signal === true, JSON.stringify(e && e.renderOutcome));
  check("T1: settled delay constant is 15000", ENDROUND_RETRY_DELAY_MS === 15000, "delay=" + ENDROUND_RETRY_DELAY_MS);
  globalThis.fetch = realFetch;
}

// ---------- T2: proxy 409 with `instabox` in the body ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => proxy409({ error: "instabox: machine unavailable" });
  const env = { ENDROUND_RENDER_KEY: "test-key", __endroundRetryDelayMs: 0 };
  let e = null; try { await direct(env); } catch (err) { e = err; }
  check("T2: instabox body -> class=proxy, 2 attempts", e && e.renderOutcome.class === "proxy" && e.renderOutcome.attempts === 2 && renderCalls === 2 && e.renderOutcome.machine_cooldown_signal === false, JSON.stringify(e && e.renderOutcome));
  globalThis.fetch = realFetch;
}

// ---------- T3: proxy 409 with `suspended` in the body ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => proxy409({ error: "instance suspended" });
  const env = { ENDROUND_RENDER_KEY: "test-key", __endroundRetryDelayMs: 0 };
  let e = null; try { await direct(env); } catch (err) { e = err; }
  check("T3: suspended body -> class=proxy, 2 attempts", e && e.renderOutcome.class === "proxy" && e.renderOutcome.attempts === 2 && renderCalls === 2 && e.renderOutcome.machine_cooldown_signal === false, JSON.stringify(e && e.renderOutcome));
  globalThis.fetch = realFetch;
}

// ---------- T4: server 409 — BaseHTTP header, empty body ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => serverResp(409, "");
  const env = { ENDROUND_RENDER_KEY: "test-key", __endroundRetryDelayMs: 0 };
  let e = null; try { await direct(env); } catch (err) { e = err; }
  check("T4: server 409 (BaseHTTP, empty body) -> class=server, exactly 1 attempt", e && e.renderOutcome.class === "server" && e.renderOutcome.attempts === 1 && renderCalls === 1, JSON.stringify(e && e.renderOutcome));
  globalThis.fetch = realFetch;
}

// ---------- T5: server 400 with BaseHTTP header ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => serverResp(400, { error: "bad request" });
  const env = { ENDROUND_RENDER_KEY: "test-key", __endroundRetryDelayMs: 0 };
  let e = null; try { await direct(env); } catch (err) { e = err; }
  check("T5: server 400 -> class=server, 1 attempt, no retry", e && e.renderOutcome.class === "server" && e.renderOutcome.attempts === 1 && renderCalls === 1, JSON.stringify(e && e.renderOutcome));
  globalThis.fetch = realFetch;
}

// ---------- T6: attempt 1 proxy 409, attempt 2 200 + valid PNG (via t2Publish) ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub(); healthStatus = 404; healthThrow = false;
  renderHandler = (n) => n === 1 ? proxy409() : pngResp();
  const env = fakeEnv({ __endroundRetryDelayMs: 0 });
  const outP = [];
  const okP = await t2Publish(env, C, T, "round", false, outP, "test");
  check("T6: attempt 2 succeeds, card published", okP === true && outP.length === 1 && (outP[0].image || "").includes("kahwa_emerald_endround"), JSON.stringify(outP.map((o) => (o.image || "").slice(0, 80))));
  check("T6: exactly 2 fetch calls", renderCalls === 2, "calls=" + renderCalls);
  const logged = await guardEntries(env);
  check("T6: no emerald_endround_fail", !logged.some((l) => l.what === "emerald_endround_fail"), JSON.stringify(logged).slice(0, 300));
  globalThis.fetch = realFetch;
}

// ---------- T7: both attempts proxy 409 (via t2Publish) ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub(); healthStatus = 404; healthThrow = false;
  renderHandler = () => proxy409();
  const env = fakeEnv({ __endroundRetryDelayMs: 0 });
  const outP = [];
  const okP = await t2Publish(env, C, T, "round", false, outP, "test");
  check("T7: fallback published (text-only), still returns true", okP === true && outP.length === 1 && outP[0].image === "", JSON.stringify(outP));
  check("T7: exactly 2 fetch calls", renderCalls === 2, "calls=" + renderCalls);
  const logged = await guardEntries(env);
  const fails = logged.filter((l) => l.what === "emerald_endround_fail");
  check("T7: exactly one emerald_endround_fail", fails.length === 1, "fails=" + fails.length);
  check("T7: line carries class=proxy attempts=2", fails[0] && /class=proxy/.test(fails[0].text) && /attempts=2/.test(fails[0].text), fails[0] && fails[0].text);
  check("T7: line carries machine_cooldown_signal=true", fails[0] && /machine_cooldown_signal=true/.test(fails[0].text), fails[0] && fails[0].text);
  globalThis.fetch = realFetch;
}

// ---------- T8: attempt 1 timeout, attempt 2 200 ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = (n) => { if (n === 1) { const e = new Error("The operation timed out"); e.name = "TimeoutError"; throw e; } return pngResp(); };
  const env = { ENDROUND_RENDER_KEY: "test-key", __endroundRetryDelayMs: 0 };
  const url = await direct(env);
  check("T8: card published after transport retry (2 attempts)", url.includes("kahwa_emerald_endround") && renderCalls === 2, "calls=" + renderCalls);
  const oc = classifyRenderOutcome(null, "", 0);
  check("T8: no response classifies transport + retryable (unit)", oc.class === "transport" && oc.retryable === true && oc.status === "net", JSON.stringify(oc));
  globalThis.fetch = realFetch;
}

// ---------- T9: cooldown memo — 3 leagues, same tick ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => proxy409();
  const env = fakeEnv({ __endroundRetryDelayMs: 0 });
  let e1, e2, e3;
  try { await direct(env, "alg", "", 12); } catch (e) { e1 = e; }
  try { await direct(env, "arg.1", "A", 16); } catch (e) { e2 = e; }
  try { await direct(env, "arg.1", "B", 16); } catch (e) { e3 = e; }
  check("T9: first league makes 2 attempts", renderCalls === 2 && e1 && e1.renderOutcome.attempts === 2, "calls=" + renderCalls);
  check("T9: siblings make 0 fetch calls, memo=cooldown", e2 && e2.renderOutcome.memo === "cooldown" && e2.renderOutcome.attempts === 0 && e3 && e3.renderOutcome.memo === "cooldown" && e3.renderOutcome.attempts === 0, JSON.stringify([e2 && e2.renderOutcome, e3 && e3.renderOutcome]));
  check("T9: siblings class=proxy", e2 && e2.renderOutcome.class === "proxy" && e3 && e3.renderOutcome.class === "proxy");
  globalThis.fetch = realFetch;
}

// ---------- T10: memo expires — next invocation probes again ----------
{
  // (continues from T9: the memo is live)
  check("T10: memo is live after a proxy failure", ENDROUND_COOLDOWN_MEMO.until > Date.now(), "until=" + ENDROUND_COOLDOWN_MEMO.until);
  endroundCooldownResetForTest();
  check("T10: reset clears the memo", ENDROUND_COOLDOWN_MEMO.until === 0, "until=" + ENDROUND_COOLDOWN_MEMO.until);
  stub();
  renderHandler = () => pngResp();
  const env = fakeEnv({ __endroundRetryDelayMs: 0 });
  check("T10: memo is never persisted to KV", ![...env.STATE._m.keys()].some((k) => /cooldown|memo/i.test(k)), JSON.stringify([...env.STATE._m.keys()]));
  const url = await direct(env);
  check("T10: next invocation probes again (fetch re-attempted)", url.includes("kahwa_emerald_endround") && renderCalls === 1, "calls=" + renderCalls);
  globalThis.fetch = realFetch;
}

// ---------- T11: clock guard ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => proxy409();
  // (a) tick started 45 s ago -> 45+15+20 = 80 > 65 -> skip
  const envA = { ENDROUND_RENDER_KEY: "test-key", __endroundTickStart: Date.now() - 45000, __endroundRetryDelayMs: 0 };
  let eA = null; try { await direct(envA); } catch (e) { eA = e; }
  check("T11: clock guard skips the retry (memo=clock, attempts=1)", eA && eA.renderOutcome.memo === "clock" && eA.renderOutcome.attempts === 1 && renderCalls === 1, JSON.stringify(eA && eA.renderOutcome));
  // (b) tick started 20 s ago -> 20+15+20 = 55 <= 65 -> retry proceeds
  endroundCooldownResetForTest(); stub();
  renderHandler = () => proxy409();
  const envB = { ENDROUND_RENDER_KEY: "test-key", __endroundTickStart: Date.now() - 20000, __endroundRetryDelayMs: 0 };
  let eB = null; try { await direct(envB); } catch (e) { eB = e; }
  check("T11: room left -> retry proceeds (memo=-, attempts=2)", eB && eB.renderOutcome.memo === "-" && eB.renderOutcome.attempts === 2 && renderCalls === 2, JSON.stringify(eB && eB.renderOutcome));
  globalThis.fetch = realFetch;
}

// ---------- T12: long upstream body (1,000 bytes) ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  const longBody = "x".repeat(1000);
  renderHandler = () => new Response(longBody, { status: 409, headers: { "content-type": "text/plain" } });
  const env = fakeEnv({ __endroundRetryDelayMs: 0 });
  let e = null; try { await direct(env); } catch (err) { e = err; }
  check("T12: body capture is exactly 240 bytes", e && e.renderOutcome && e.renderOutcome.body.length === 240, "len=" + (e && e.renderOutcome && e.renderOutcome.body.length));
  // the guard line carries a shortened excerpt and stays within the live cap
  endroundCooldownResetForTest(); stub();
  renderHandler = () => new Response(longBody, { status: 409, headers: { "content-type": "text/plain" } });
  const env2 = fakeEnv({ __endroundRetryDelayMs: 0 });
  const outP = []; await t2Publish(env2, C, T, "round", false, outP, "test");
  const logged = await guardEntries(env2);
  const line = logged.find((l) => l.what === "emerald_endround_fail");
  check("T12: guard line ≤200 chars (live guardLog cap)", line && line.text.length <= 200, "len=" + (line && line.text.length));
  check("T12: guard line ≤400 chars (design cap)", line && line.text.length <= 400, "len=" + (line && line.text.length));
  globalThis.fetch = realFetch;
}

// ---------- redaction: the body must never carry ENDROUND_RENDER_KEY ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => proxy409({ error: "machine_cooldown", key: "test-key" });
  const env = { ENDROUND_RENDER_KEY: "test-key", __endroundRetryDelayMs: 0 };
  let e = null; try { await direct(env); } catch (err) { e = err; }
  check("redaction: outcome body never carries the render key", e && e.renderOutcome && !e.renderOutcome.body.includes("test-key") && e.renderOutcome.body.includes("[redacted]"), e && e.renderOutcome && e.renderOutcome.body);
  globalThis.fetch = realFetch;
}

// ---------- T13: pre-warm ping ----------
{
  // (a) /health returns 404 when awake -> prewarm=404 on the next guard line
  endroundCooldownResetForTest(); resetGuardBuf(); stub(); healthStatus = 404; healthThrow = false;
  renderHandler = () => proxy409();
  const env = fakeEnv({ __endroundRetryDelayMs: 0 });
  const outP = []; await t2Publish(env, C, T, "round", false, outP, "test");
  const logged = await guardEntries(env);
  const line = logged.find((l) => l.what === "emerald_endround_fail");
  check("T13: prewarm=404 recorded on the guard line", line && /prewarm=404/.test(line.text), line && line.text);
  check("T13: pre-warm ping fired (1 health call)", healthCalls === 1, "healthCalls=" + healthCalls);
  // (b) /health throws -> the render is never blocked
  endroundCooldownResetForTest(); resetGuardBuf(); stub(); healthThrow = true;
  renderHandler = () => pngResp();
  const env2 = fakeEnv({ __endroundRetryDelayMs: 0 });
  const outP2 = []; const okP2 = await t2Publish(env2, C, T, "round", false, outP2, "test");
  check("T13: a pre-warm failure never blocks the render", okP2 === true && (outP2[0].image || "").includes("kahwa_emerald_endround"), JSON.stringify(outP2.map((o) => (o.image || "").slice(0, 60))));
  check("T13: pre-warm failure records prewarm=err", env2.__endroundPrewarm === "err", "prewarm=" + env2.__endroundPrewarm);
  // (c) /health returns 409 when down -> prewarm=409 (unit)
  endroundCooldownResetForTest(); stub(); healthStatus = 409; healthThrow = false;
  const env3 = fakeEnv();
  const st = await prewarmRenderTable(env3);
  check("T13: pre-warm records the down status (409)", st === "409" && env3.__endroundPrewarm === "409", "status=" + st);
  globalThis.fetch = realFetch;
}

// ---------- T14: streak — 4 consecutive proxy-fail ticks ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => proxy409();
  const env = fakeEnv({ __endroundRetryDelayMs: 0 });
  const streaks = [];
  for (let i = 0; i < 3; i++) {
    endroundCooldownResetForTest(); // fresh invocation each tick (the memo expires between 15-min ticks)
    try { await direct(env, "eng.1", "", 34); } catch (e) { streaks.push(e.renderOutcome.streak); }
  }
  check("T14: streak counts 1,2,3 across ticks", JSON.stringify(streaks) === "[1,2,3]", JSON.stringify(streaks));
  const led = JSON.parse(env.STATE._m.get("st:render:eng.1::34"));
  check("T14: ledger shape {fails, proxy, streak, first_fail, last_fail}", led && led.fails === 3 && led.proxy === 3 && led.streak === 3 && !!led.first_fail && !!led.last_fail, JSON.stringify(led));
  // tick 4 through t2Publish (same lg/rnd) — the guard line carries streak=4
  endroundCooldownResetForTest(); stub();
  renderHandler = () => proxy409();
  const outP = []; await t2Publish(env, C, T, "round", false, outP, "test");
  const logged = await guardEntries(env);
  const line = logged.find((l) => l.what === "emerald_endround_fail");
  check("T14: streak=4 on the fourth line (operator trigger)", line && /streak=4/.test(line.text), line && line.text);
  globalThis.fetch = realFetch;
}

// ---------- T15: 200 path untouched + recovery line ----------
{
  // (a) fresh env, 200 -> exactly 1 fetch, no ok line
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => pngResp();
  const env = fakeEnv({ __endroundRetryDelayMs: 0 });
  const url = await direct(env);
  check("T15: 200 path untouched — exactly 1 fetch", url.includes("kahwa_emerald_endround") && renderCalls === 1, "calls=" + renderCalls);
  const loggedA = await guardEntries(env);
  check("T15: no emerald_endround_ok when after_fail == 0", !loggedA.some((l) => l.what === "emerald_endround_ok"), JSON.stringify(loggedA).slice(0, 200));
  // (b) fail once, then succeed -> ok line with after_fail=1
  endroundCooldownResetForTest(); stub();
  renderHandler = () => proxy409();
  try { await direct(env); } catch {}
  endroundCooldownResetForTest(); stub(); renderHandler = () => pngResp();
  const url2 = await direct(env);
  check("T15: recovery still returns the card", url2.includes("kahwa_emerald_endround"), url2.slice(0, 80));
  const loggedB = await guardEntries(env);
  const okLine = loggedB.find((l) => l.what === "emerald_endround_ok");
  check("T15: recovery emits emerald_endround_ok with after_fail=1", okLine && /after_fail=1/.test(okLine.text), okLine && okLine.text);
  globalThis.fetch = realFetch;
}

// ---------- T16: error contract preserved ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => new Response("boom", { status: 500 });
  const env = { ENDROUND_RENDER_KEY: "test-key", __endroundRetryDelayMs: 0 };
  let e500 = null; try { await direct(env); } catch (e) { e500 = e; }
  check("T16: 500 still produces a message matching /HTTP 500/", e500 && /HTTP 500/.test(e500.message), e500 && e500.message);
  check("T16: 500 retried once (class=5xx, attempts=2)", e500 && e500.renderOutcome.class === "5xx" && e500.renderOutcome.attempts === 2 && renderCalls === 2, JSON.stringify(e500 && e500.renderOutcome));
  endroundCooldownResetForTest(); stub();
  renderHandler = () => new Response("not an image", { status: 200, headers: { "content-type": "image/png" } });
  let ePng = null; try { await direct(env); } catch (e) { ePng = e; }
  check("T16: bad PNG still matches /bad PNG/", ePng && /bad PNG/.test(ePng.message), ePng && ePng.message);
  check("T16: bad PNG never retried (class=badpng, attempts=1)", ePng && ePng.renderOutcome.class === "badpng" && ePng.renderOutcome.attempts === 1 && renderCalls === 1, JSON.stringify(ePng && ePng.renderOutcome));
  globalThis.fetch = realFetch;
}

// ---------- T17 (GPT): server-vocabulary 409 never retried ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => serverResp(409, { error: "conflict", detail: "duplicate round" });
  const env = { ENDROUND_RENDER_KEY: "test-key", __endroundRetryDelayMs: 0 };
  let e = null; try { await direct(env); } catch (err) { e = err; }
  check("T17: server 409 (BaseHTTP + JSON body) is class=server, 1 attempt", e && e.renderOutcome.class === "server" && e.renderOutcome.attempts === 1 && renderCalls === 1, JSON.stringify(e && e.renderOutcome));
  check("T17: server 409 error still says HTTP 409", e && /HTTP 409/.test(e.message), e && e.message);
  globalThis.fetch = realFetch;
}

// ---------- T18 (GPT): budget guard skips the retry ----------
{
  endroundCooldownResetForTest(); resetGuardBuf(); stub();
  renderHandler = () => proxy409();
  const env = fakeEnv({ __endroundRetryDelayMs: 0 });
  subReset(env, 35); // at the non-critical stop: no room for the retry + the caller's remaining work
  let e = null; try { await direct(env); } catch (err) { e = err; }
  check("T18: budget exhausted -> retry skipped, memo=budget, attempts=1", e && e.renderOutcome.memo === "budget" && e.renderOutcome.attempts === 1 && renderCalls === 1, JSON.stringify(e && e.renderOutcome));
  check("T18: fallback still throws HTTP 409", e && /HTTP 409/.test(e.message), e && e.message);
  // boundary: subN = 34 leaves room -> retry proceeds
  endroundCooldownResetForTest(); stub();
  renderHandler = () => proxy409();
  const env2 = fakeEnv({ __endroundRetryDelayMs: 0 });
  subReset(env2, 34);
  let e2 = null; try { await direct(env2); } catch (err) { e2 = err; }
  check("T18: subN=34 leaves room -> retry proceeds (attempts=2)", e2 && e2.renderOutcome.memo === "-" && e2.renderOutcome.attempts === 2 && renderCalls === 2, JSON.stringify(e2 && e2.renderOutcome));
  globalThis.fetch = realFetch;
}

// ---------- classifier unit table (supporting checks, not T-cases) ----------
{
  const resp = (status, headers = {}) => new Response("", { status, headers });
  const cls = (r, b = "") => classifyRenderOutcome(r, b, 0);
  check("classifier: 400/401/404/413/415/422 -> server, never retry", [400, 401, 404, 413, 415, 422].every((s) => { const o = cls(resp(s)); return o.class === "server" && o.retryable === false; }));
  check("classifier: 500/501 -> 5xx, retry once", [500, 501].every((s) => { const o = cls(resp(s)); return o.class === "5xx" && o.retryable === true; }));
  check("classifier: 502/503/504/429 (no header) -> proxy, retry", [502, 503, 504, 429].every((s) => { const o = cls(resp(s)); return o.class === "proxy" && o.retryable === true; }));
  check("classifier: bare 409 (no fingerprint, no header) -> proxy via host+status", (() => { const o = cls(resp(409)); return o.class === "proxy" && o.retryable === true; })());
  check("classifier: unlisted status 418 -> unknown, retry once, body carried", (() => { const o = cls(resp(418), "teapot"); return o.class === "unknown" && o.retryable === true && o.body === "teapot"; })());
  check("classifier: 200 -> badpng, never retry", (() => { const o = cls(resp(200)); return o.class === "badpng" && o.retryable === false && o.status === 200; })());
  check("classifier: BaseHTTP 500 is 5xx (step 2 is 4xx-only)", (() => { const o = cls(resp(500, { server: "BaseHTTP/0.6 Python/3.12.3" })); return o.class === "5xx" && o.retryable === true; })());
  check("classifier: body keyword beats BaseHTTP header (fingerprint first)", (() => { const o = cls(resp(409, { server: "BaseHTTP/0.6 Python/3.12.3" }), '{"error":"machine_cooldown"}'); return o.class === "proxy" && o.machine_cooldown_signal === true; })());
  check("classifier: newlines stripped, body truncated to 240 bytes", (() => { const o = cls(resp(409), "a\nb\r\n" + "x".repeat(500)); return o.body.length === 240 && !/[\r\n]/.test(o.body); })());
}

console.log(`\nENDROUND-PROXY409-2026-12-09: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
