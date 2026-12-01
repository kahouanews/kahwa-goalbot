// test-fix-g09-g27-f01.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g27-F01.
// phantomAudit's FT-coverage check built ftIds from posted_fixtures rows created
// in the last rolling 24h, but scanned the FotMob day bundles for BOTH today and
// yesterday (up to ~48h). An FT posted for a yesterday-morning match was >24h
// old, absent from ftIds, and false-flagged ft_missing on every run. The fix
// pulls the older FT ids too (back to the start of yesterday, UTC).
// Run: node test-fix-g09-g27-f01.mjs (worker.js must sit next to it)
import { phantomAudit, guardFlush, wrapState } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };
const dayOf = (ms) => { const d = new Date(ms); return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, "0") + String(d.getUTCDate()).padStart(2, "0"); };
const DAY = dayOf(Date.now());
const isoAgo = (min) => new Date(Date.now() - min * 60000).toISOString();

const UCL_BUNDLE = { leagues: [{ name: "Champions League", ccode: "INT", matches: [
  { id: 6000002, home: { name: "Club Brugge" }, away: { name: "Liverpool" }, status: { started: true, finished: true, utcTime: isoAgo(120) } },
] }] };

function makeD1() {
  const T = { posted_fixtures: [], guard_log: [], phantom_flags: [] };
  const db = {
    tables: T,
    prepare(sql) {
      return { bind(...p) { return {
        run: async () => {
          const s = String(sql).toUpperCase();
          if (s.startsWith("INSERT INTO GUARD_LOG")) { T.guard_log.push({ ts: p[0], what: p[1], text: p[2], issues: p[3] }); return { success: true }; }
          if (s.startsWith("INSERT INTO PHANTOM_FLAGS")) { T.phantom_flags.push({ fm_id: p[0] }); return { success: true }; }
          return { success: true };
        },
        all: async () => {
          const s = String(sql).toUpperCase();
          if (s.includes("SELECT COUNT(*) AS N FROM GUARD_LOG")) return { success: true, results: [{ n: T.guard_log.length }] };
          if (s.includes("FROM GUARD_LOG WHERE WHAT LIKE")) return { success: true, results: [] };
          if (s.includes("FROM POSTED_FIXTURES")) {
            const off = p[1] || 0;
            const rows = T.posted_fixtures.filter((r) => r.created_at > p[0]).sort((a, b) => b.created_at - a.created_at).slice(off, off + 500);
            return { success: true, results: rows };
          }
          return { success: true, results: [] };
        },
        first: async () => {
          const s = String(sql).toUpperCase();
          if (s.includes("SELECT COUNT(*) AS N FROM GUARD_LOG")) return { n: T.guard_log.length };
          return null;
        },
      }; } };
    },
  };
  return db;
}
function makeEnv() {
  const m = new Map();
  const state = { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, String(v)); }, delete: async (k) => { m.delete(k); }, list: async () => ({ keys: [], cursor: "" }) };
  state.raw = state;
  const d1 = makeD1();
  return { STATE: state, DB: d1, D1_PRIMARY: "true", ENABLED: "true", __d1: d1 };
}
const readGuardLog = async () => {
  const store = new Map();
  const STATE = { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, String(v)); }, delete: async (k) => { store.delete(k); } };
  STATE.raw = STATE;
  const w2 = wrapState({ STATE, QUOTA: { idFromName: (_n) => "page", get: (_id) => ({ fetch: async () => ({ json: async () => ({ ok: true }) }) }) } });
  await guardFlush(w2);
  const lines = JSON.parse((await w2.STATE.get("guard:log")) || "[]");
  return lines.map((l) => l.what + "::" + l.text);
};

const origFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matchDetails")) return { ok: false, status: 404, json: async () => null };
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => UCL_BUNDLE };
  return origFetch(url);
};

{
  // FT row for the finished UCL match, posted 30h ago (outside the rolling 24h
  // window, inside yesterday). The FT WAS posted: no ft_missing.
  const env = makeEnv();
  env.__d1.tables.posted_fixtures.push({ fm_id: "6000002", day: dayOf(Date.now() - 30 * 3600e3), kind: "ft", post_id: "fb-old", score: "2-1", home: "Club Brugge", away: "Liverpool", league: "Champions League", actor: "feed", via: "feed", created_at: Date.now() - 30 * 3600e3 });
  await phantomAudit(env);
  const gl = await readGuardLog();
  check("30h-old FT row exempts the match (no ft_missing)", !gl.some((l) => l.startsWith("ft_missing") && l.includes("Club Brugge")), JSON.stringify(gl.filter((l) => l.includes("ft_missing"))));
}
{
  // Control: no FT row at all -> ft_missing IS logged.
  const env = makeEnv();
  await phantomAudit(env);
  const gl = await readGuardLog();
  check("control: genuinely missing FT still flags ft_missing", gl.some((l) => l.startsWith("ft_missing") && l.includes("Club Brugge")), JSON.stringify(gl.filter((l) => l.includes("ft_missing"))));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
