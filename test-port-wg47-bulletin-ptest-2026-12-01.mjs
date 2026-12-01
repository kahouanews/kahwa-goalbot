// test-port-wg47-bulletin-ptest-2026-12-01.mjs — port of kahwa-worker #105 wg47-F01/F04
// (/bulletin bad-JSON guard + Make fallback guard/timeout/try-catch,
//  ptest=album auth-inside-try + failed-fetch skip + no-mediaKey guard +
//  no create when no valid uploads) to kahwa-goalbot.
// Base: goalbot main 72b3d015c64502e14144e8b7887d03e5f1a22b5e.
// Run: node test-port-wg47-bulletin-ptest-2026-12-01.mjs
// Authority: Momo 1 Dec 2026 08:48 CET "كمّل، افتح الـ 8 PRs".
import GOALBOT from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
// On pristine main the unguarded paths THROW out of GOALBOT.fetch (no top-level
// catch) — a throw must be recorded as a FAIL, not crash the harness.
const safeFetch = async (req, env) => {
  try { const r = await GOALBOT.fetch(req, env); return { r, j: await r.json().catch(() => null), threw: null }; }
  catch (e) { return { r: null, j: null, threw: String(e && e.message || e).slice(0, 120) }; }
};

const mkState = (seed = {}) => {
  const kv = new Map(Object.entries(seed));
  return {
    kv,
    get: async (k, t) => { const v = kv.has(k) ? kv.get(k) : null; return t === "json" && v != null ? JSON.parse(v) : v; },
    put: async (k, v, o) => { kv.set(k, String(v)); },
    delete: async (k) => { kv.delete(k); },
  };
};
const mockEnv = (extra = {}) => ({ STATE: mkState(), ...extra });
const BUL = { message: "نشرة الفيديو اليومية أ", video: "https://example.com/v1.mp4", title: "t" };

// ---------- wg47-F01: /bulletin guards ----------
{
  const env = mockEnv({ BULLETIN_TOKEN: "tok", QUOTA_KEY: "SECRET" });
  const post = async (body, e = env) => safeFetch(new Request("https://x/bulletin?t=tok", { method: "POST", body, headers: { "content-type": "application/json" } }), e);

  // (a) non-JSON body -> 400 {err:"bad json"} (not a 500)
  let { r, j, threw } = await post("not json{");
  check("(a) malformed body -> 400 bad json", r && r.status === 400 && j && j.err === "bad json", threw ? "threw: " + threw : (r ? r.status + " " + JSON.stringify(j) : "no response"));

  // (b) valid JSON, chain skipped, no MAKE_VIDEO -> via fail:no-make-video, no bul: marker
  ({ r, j, threw } = await post(JSON.stringify(BUL)));
  const d = new Date().toISOString().slice(0, 10);
  check("(b) missing MAKE_VIDEO -> fail:no-make-video, no 500", r && r.status === 200 && j && j.via === "fail:no-make-video", threw ? "threw: " + threw : (r ? r.status + " " + JSON.stringify(j) : "no response"));
  check("(b) no bul: marker written (bulletin stays retryable)", env.STATE.kv.get("bul:" + d) === undefined, String(env.STATE.kv.get("bul:" + d)));

  // (c) MAKE_VIDEO fetch throwing -> via starts with "fail:", no 500
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("boom-conn"); };
  try {
    const env2 = mockEnv({ BULLETIN_TOKEN: "tok", QUOTA_KEY: "SECRET", MAKE_VIDEO: "https://make.example/hook" });
    ({ r, j, threw } = await safeFetch(new Request("https://x/bulletin?t=tok", { method: "POST", body: JSON.stringify({ ...BUL, video: "https://example.com/v2.mp4" }), headers: { "content-type": "application/json" } }), env2));
    check("(c) throwing Make fetch -> fail:*, no 500", r && r.status === 200 && typeof j.via === "string" && j.via.startsWith("fail:"), threw ? "threw: " + threw : (r ? r.status + " " + JSON.stringify(j) : "no response"));
  } finally { globalThis.fetch = realFetch; }
}

// ---------- wg47-F04: ptest=album ----------
{
  const album = async (env, fetchStub) => {
    const realFetch = globalThis.fetch;
    if (fetchStub) globalThis.fetch = fetchStub;
    try {
      const { r, j, threw } = await safeFetch(new Request("https://x/?ptest=album", { headers: { "x-kahwa-key": "SECRET" } }), env);
      return { r, j, threw };
    } finally { globalThis.fetch = realFetch; }
  };

  // (g) missing SHAPELESS_KEY -> {err} report instead of 500 (auth inside try)
  {
    const env = mockEnv({ QUOTA_KEY: "SECRET" }); // no SHAPELESS_KEY
    const { r, j, threw } = await album(env);
    check("(g) missing SHAPELESS_KEY -> {err} not 500", r && r.status === 200 && j && typeof j.err === "string", threw ? "threw: " + threw : (r ? r.status + " " + JSON.stringify(j).slice(0, 120) : "no response"));
  }

  // (d) image fetch fails -> no create call, out carries fetch1
  {
    const seen = [];
    const stub = async (url) => {
      const u = String(url); seen.push(u);
      if (u.includes("res.cloudinary.com")) return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const env = mockEnv({ QUOTA_KEY: "SECRET", SHAPELESS_KEY: "key123" });
    const { r, j, threw } = await album(env, stub);
    check("(d) failed image fetch flagged (fetch1=404)", j && j.fetch1 === 404, threw ? "threw: " + threw : JSON.stringify(j));
    check("(d) no valid upload -> create skipped, no POST to /api/posts", j && j.create === "skipped:no-media" && !seen.some((u) => u.includes("shapelessai.com/api/posts")), JSON.stringify(j) + " seen=" + seen.join(","));
  }

  // (e) uploads return no mediaKey -> out.create === "skipped:no-media", no POST to /api/posts
  {
    const seen = [];
    const stub = async (url) => {
      const u = String(url); seen.push(u);
      if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(8) };
      if (u.includes("/attachments/")) return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const env = mockEnv({ QUOTA_KEY: "SECRET", SHAPELESS_KEY: "key123" });
    const { r, j, threw } = await album(env, stub);
    check("(e) uploads with no mediaKey flagged", j && (j.upload1 === "no-mediaKey:200" || j.upload2 === "no-mediaKey:200"), threw ? "threw: " + threw : JSON.stringify(j));
    check("(e) no mediaKey -> create skipped:no-media, no POST to /api/posts", j && j.create === "skipped:no-media" && !seen.some((u) => u.includes("shapelessai.com/api/posts")), JSON.stringify(j) + " seen=" + seen.join(","));
  }

  // (f) happy path: uploads + create + cancel (guards the else branch)
  {
    const stub = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(8) };
      if (u.includes("/attachments/")) return { ok: true, status: 200, json: async () => ({ attachment: { mediaKey: "mk-test" } }), arrayBuffer: async () => new ArrayBuffer(0) };
      if (u.includes("/api/posts") && (opts.method || "GET") === "POST") return { ok: true, status: 201, json: async () => ({ id: "post9", status: "scheduled" }), arrayBuffer: async () => new ArrayBuffer(0) };
      if (u.includes("/api/posts/")) return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    };
    const env = mockEnv({ QUOTA_KEY: "SECRET", SHAPELESS_KEY: "key123" });
    const { r, j, threw } = await album(env, stub);
    check("(f) happy path uploads + creates + cancels", j && j.upload1 === 200 && j.upload2 === 200 && j.create === 201 && j.cancel === 200, threw ? "threw: " + threw : JSON.stringify(j));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
