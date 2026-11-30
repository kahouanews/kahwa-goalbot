// test-g60-yt-quota-2026-11-30.mjs — g60 (goalbot worker.js L6093–6231, live eb7ff1bd).
// Four fixes, all proven against pristine live bytes before the fix (prove-g60.mjs):
//   A. ytParseTeams missed three evidenced live formats (real titles fetched from
//      the official league RSS feeds 30 Nov 2026): Serie A "INTER-GENOA 4-0"
//      (trailing score), Ligue 1 "OLYMPIQUE LYONNAIS - AS MONACO (1-3)"
//      (parenthesised score), numbered teams "MAINZ 05", "SCHALKE 04",
//      "1. FC KÖLN" (old /\d/ rejection). Dormant (HIGHLIGHTS=false) —
//      verify by test only.
//   B. QuotaDO reserve left the list unsorted after push, so `last`/`resetAt`
//      read the wrong ends when a future-seeded entry was present.
//   C. QuotaDO seed accepted far-future timestamps (read filter allows only
//      +60 s); a far-future seed inflated the count until the next prune.
//   D. ytRun marker puts threw out of ytRun and skipped lineupRun/cups for
//      the tick (ytRun runs first in the scheduler chain) — against the
//      L6152 comment's own intent that a throw must not kill the tick.
// Format: column-0 `PASS — name` / `FAIL — name` (run_suite2.sh counts them).
// Run: node test-g60-yt-quota-2026-11-30.mjs
import { ytRun, ytParseTeams, QuotaDO } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS — " + name); } else { fail++; console.log("FAIL — " + name, extra); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- A. ytParseTeams (real titles, fetched live 30 Nov 2026) ----------
check("A1 Serie A trailing score parses", eq(ytParseTeams("INTER-GENOA 4-0 | EXTENDED HIGHLIGHTS | SERIE A 2026/27"), { a: "INTER", b: "GENOA", hs: "4", as: "0" }));
check("A2 Serie A MAXI SINTESI prefix stays unparsed (no garbage team)", ytParseTeams("MAXI SINTESI INTER-GENOA 4-0 | EXTENDED HIGHLIGHTS | SERIE A ENILIVE 2026/27") === null);
check("A3 Bundesliga numbered team parses: MAINZ 05", eq(ytParseTeams("Comeback In Stoppage Time! | MAINZ 05 - UNION BERLIN | Highlights | Matchday 11"), { a: "MAINZ 05", b: "UNION BERLIN", hs: undefined, as: undefined }));
check("A4 Bundesliga numbered team parses: 1. FC KÖLN", eq(ytParseTeams("FIVE GOALS! | 1. FC KÖLN - SV ELVERSBERG | Highlights | MD 11"), { a: "1. FC KÖLN", b: "SV ELVERSBERG", hs: undefined, as: undefined }));
check("A5 Bundesliga numbered team parses: SCHALKE 04", eq(ytParseTeams("Historic Win! | SC PADERBORN - SCHALKE 04 | Highlights | MD 11"), { a: "SC PADERBORN", b: "SCHALKE 04", hs: undefined, as: undefined }));
check("A6 Ligue 1 parenthesised score parses", eq(ytParseTeams("OLYMPIQUE LYONNAIS - AS MONACO (1-3) | Week 12 - Ligue 1"), { a: "OLYMPIQUE LYONNAIS", b: "AS MONACO", hs: "1", as: "3" }));
check("A7 trailing score with spaced hyphen parses", eq(ytParseTeams("INTER - GENOA 2 - 1 | Highlights"), { a: "INTER", b: "GENOA", hs: "2", as: "1" }));
check("A8 LaLiga middle score unchanged", eq(ytParseTeams("RC DEPORTIVO 1 - 5 FC BARCELONA | RESUMEN LALIGA EA SPORTS"), { a: "RC DEPORTIVO", b: "FC BARCELONA", hs: "1", as: "5" }));
check("A9 plain hyphen unchanged", eq(ytParseTeams("VFB STUTTGART - EINTRACHT FRANKFURT | Highlights"), { a: "VFB STUTTGART", b: "EINTRACHT FRANKFURT", hs: undefined, as: undefined }));
check("A10 vs form unchanged", eq(ytParseTeams("Real Madrid vs Barcelona | Highlights"), { a: "Real Madrid", b: "Barcelona", hs: undefined, as: undefined }));
check("A11 youth side rejected (U21)", ytParseTeams("MAN CITY U21 - CHELSEA U21 | Highlights") === null);
check("A12 junk segment rejected (no separator)", ytParseTeams("EVERY Goal In Matchweek 12 | 2026/27 Premier League Highlights") === null);
check("A13 junk segment rejected (Résumé round-up)", ytParseTeams("Résumé 12ème journée | Ligue 1 McDonald's 26/27") === null);
check("A14 >4-word team rejected", ytParseTeams("A Very Long Team Name Here X - B | Highlights") === null);

// ---------- helpers: fake KV + stubbed fetch ----------
// (worker.js has no package.json "type" field; node syntax-detects it as ESM.)
const kvFake = (opts = {}) => {
  const m = new Map(opts.seed || []);
  const puts = [];
  return {
    m, puts,
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => {
      puts.push(k);
      if (opts.throwOn && opts.throwOn.some((p) => k.startsWith(p))) throw new Error("KV down (simulated)");
      m.set(k, v);
    },
    delete: async (k) => { m.delete(k); },
  };
};
const YT_XML = (title, id = "VID12345678") => `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:videoId>${id}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${id}"/><published>${new Date().toISOString()}</published></entry></feed>`;
const EMPTY_XML = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"></feed>`;
const YT_CH = ["UCTv-XvfzLX3i4IGWAm4sbmA", "UCG5qGWdu8nIRZqJ_GgDwQ-w", "UCBJeMCIeLQos7wacox4hmLQ", "UC6UL29enLNe4mqwTfAyeNuw", "UCQsH5XtIc9hONE1BQjucM0g", "UCyGa1YEx9ST66rYrJTGIKOw"];
const withFetch = async (fn, route) => {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => route(String(url));
  try { return await fn(); } finally { globalThis.fetch = orig; }
};

// ---------- D (+P2-33 lock). ytRun dry + marker-throw ----------
{
  // Dry preview of a Serie A highlight: parses end-to-end, writes no markers.
  const state = kvFake();
  const env = { HIGHLIGHTS: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.invalid/make", STATE: state };
  const out = await withFetch(() => ytRun(env, true), (url) => {
    if (url.includes("youtube.com/feeds/videos.xml")) {
      const ch = url.match(/channel_id=([^&]+)/)[1];
      return { ok: true, text: async () => (ch === "UCBJeMCIeLQos7wacox4hmLQ" ? YT_XML("INTER-GENOA 4-0 | EXTENDED HIGHLIGHTS | SERIE A 2026/27") : EMPTY_XML) };
    }
    return { ok: true, text: async () => "" };
  });
  check("D1 dry ytRun parses Serie A title end-to-end", out.length === 1 && out[0].kind === "highlights" && out[0].title.startsWith("INTER-GENOA 4-0"), JSON.stringify(out));
  check("D2 dry ytRun score lines carry 4-0", out.length === 1 && /: 4/.test(out[0].message) && /: 0/.test(out[0].message), out[0] ? out[0].message : "");
  check("D3 dry ytRun writes no dedupe markers (P2-33)", !state.puts.some((k) => k.startsWith("ytm:") || k.startsWith("yt:")), JSON.stringify(state.puts));
}
{
  // Marker KV put throws after a confirmed post: ytRun must resolve, not reject.
  const state = kvFake({ throwOn: ["ytm:", "yt:"], seed: YT_CH.map((ch) => ["ytinit:" + ch, "1"]) });
  const env = { HIGHLIGHTS: "true", ENABLED2: "true", MAKE_WEBHOOK2: "https://example.invalid/make", STATE: state };
  let threw = null, out = null;
  await withFetch(async () => { try { out = await ytRun(env, false); } catch (e) { threw = e; } }, (url) => {
    if (url.includes("youtube.com/feeds/videos.xml")) {
      const ch = url.match(/channel_id=([^&]+)/)[1];
      return { ok: true, text: async () => (ch === "UCTv-XvfzLX3i4IGWAm4sbmA" ? YT_XML("REAL MADRID 2 - 1 BARCELONA | Highlights") : EMPTY_XML) };
    }
    return { ok: true, text: async () => "" }; // Make webhook: accepted
  });
  check("D4 ytRun resolves when marker KV put throws (no tick-kill)", threw === null, threw ? String(threw) : "");
  check("D5 ytRun still returns the posted video", Array.isArray(out) && out.length === 1 && out[0].kind === "highlights", JSON.stringify(out));
}

// ---------- B + C. QuotaDO ----------
const memStore = () => {
  const m = new Map();
  return {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, v); },
    delete: async (k) => { m.delete(k); },
  };
};
const doCall = async (q, body) => (await q.fetch(new Request("https://quota/", { method: "POST", body: JSON.stringify(body) }))).json();
{
  const now = Date.now();
  const q = new QuotaDO({ storage: memStore() });
  await doCall(q, { op: "seed", kind: "story", prefix: "q24:", list: [now + 30000] });
  const res = await doCall(q, { op: "reserve", kind: "story", prefix: "q24:" });
  check("B1 reserve last is the max timestamp after future seed", res.last === now + 30000, JSON.stringify(res));
  check("B2 reserve resetAt is oldest + 24h after future seed", res.resetAt === new Date(res.ts + 86400000).toISOString(), JSON.stringify(res));
  check("B3 reserve count includes seeded + new", res.count === 2, JSON.stringify(res));
}
{
  const now = Date.now();
  const q = new QuotaDO({ storage: memStore() });
  const far = await doCall(q, { op: "seed", kind: "story", prefix: "q24:", list: [now + 3600000] });
  check("C1 seed rejects far-future (+1h) timestamp", far.count === 0, JSON.stringify(far));
  const near = await doCall(q, { op: "seed", kind: "story", prefix: "q24:", list: [now + 30000] });
  check("C2 seed still accepts +30 s (clock-skew allowance)", near.count === 1, JSON.stringify(near));
  const past = await doCall(q, { op: "seed", kind: "story", prefix: "q24:", list: [now - 3600000] });
  check("C3 seed still accepts past timestamps", past.count === 2, JSON.stringify(past));
}

console.log(`g60: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
