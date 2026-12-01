// test-fix-g09-g26-f01.mjs — Phase 2 fix-everything slice g09, briefs
// kahwa-goalbot-g26-F01 + kahwa-goalbot-g27-F02 (same live line).
// phantomAudit read the last 24h of posted_fixtures with a single LIMIT 500 and
// silently dropped the oldest rows — no pagination, no count, no log. The fix
// pages (LIMIT 500 OFFSET ?) until a short page, dedupes, and guard-logs if the
// 5000-row safety cap is hit. This file's mock D1 honours OFFSET (the repo's
// phantom-claims mock ignores it, so it cannot prove pagination).
// Run: node test-fix-g09-g26-f01.mjs (worker.js must sit next to it)
import { phantomAudit } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };
const dayOf = (ms) => { const d = new Date(ms); return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, "0") + String(d.getUTCDate()).padStart(2, "0"); };
const DAY = dayOf(Date.now());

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
function seedRows(env, n) {
  const now = Date.now();
  for (let i = 0; i < n; i++) env.__d1.tables.posted_fixtures.push({ fm_id: "100", day: DAY, kind: "ft", post_id: "fb-p" + i, score: "1-0", home: "Arsenal", away: "Chelsea", league: "Premier League", actor: "feed", via: "feed", created_at: now - i * 1000 });
}

// FotMob stub: matchDetails id 100 -> finished Arsenal 1-0 Chelsea (matches every
// seeded row, so nothing flags); day bundles -> empty (no ft_missing coverage).
const ARS_FINISHED = { header: { teams: [{ name: "Arsenal", score: 1 }, { name: "Chelsea", score: 0 }], status: { cancelled: false, started: true, finished: true, utcTime: new Date(Date.now() - 7200e3).toISOString() } }, content: { matchFacts: { events: { events: [] } }, lineup: { homeTeam: null, awayTeam: null } } };
const origFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matchDetails")) { const id = new URL(u).searchParams.get("matchId"); return id === "100" ? { ok: true, status: 200, json: async () => ARS_FINISHED } : { ok: false, status: 404, json: async () => null }; }
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
  return origFetch(url);
};

{
  const env = makeEnv();
  seedRows(env, 1200);
  const out = await phantomAudit(env);
  check("1200 rows in 24h: audit checks all 1200, flags 0", out.checked === 1200 && out.flagged === 0, JSON.stringify(out));
}
{
  const env = makeEnv();
  seedRows(env, 3);
  const out = await phantomAudit(env);
  check("control: 3 rows -> checked 3", out.checked === 3 && out.flagged === 0, JSON.stringify(out));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
