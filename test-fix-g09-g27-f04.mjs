// test-fix-g09-g27-f04.mjs — Phase 2 fix-everything slice g09, brief kahwa-goalbot-g27-F04.
// Every catch{} in phantomAudit was empty: a systematically failing coverage
// block (or per-row iteration) returned the normal {checked, flagged} as if the
// audit had run cleanly. The fix logs ft_missing_error when the coverage block
// throws, counts per-row throws into one phantom_audit_row_errors line, and logs
// phantom_audit_error on an outer failure — so a broken audit is visible.
// Run: node test-fix-g09-g27-f04.mjs (worker.js must sit next to it)
import { phantomAudit, guardFlush, wrapState } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra) => { console.log((cond ? "PASS" : "FAIL") + "  " + name + (cond || extra === undefined ? "" : " :: " + String(extra))); cond ? pass++ : fail++; };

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

let bundleMode = "corrupt"; // corrupt | empty
const origFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com/api/data/matches")) {
    if (bundleMode === "corrupt") return { ok: true, status: 200, json: async () => ({ leagues: [null] }) };
    return { ok: true, status: 200, json: async () => ({ leagues: [] }) };
  }
  if (u.includes("fotmob.com/api/data/matchDetails")) return { ok: false, status: 404, json: async () => null };
  return origFetch(url);
};

{
  // A corrupt bundle (null league entry) throws inside the coverage block: the
  // audit still returns normally, but the failure is now logged.
  bundleMode = "corrupt";
  const env = makeEnv();
  const out = await phantomAudit(env);
  const gl = await readGuardLog();
  check("corrupt bundle: audit returns normally", out.checked === 0 && out.flagged === 0, JSON.stringify(out));
  check("corrupt bundle: ft_missing_error logged", gl.some((l) => l.startsWith("ft_missing_error")), JSON.stringify(gl));
}
{
  // Control: clean empty bundles -> no error line.
  bundleMode = "empty";
  const env = makeEnv();
  await phantomAudit(env);
  const gl = await readGuardLog();
  check("control: clean bundles -> no ft_missing_error line", !gl.some((l) => l.startsWith("ft_missing_error")), JSON.stringify(gl));
}

console.log(`\n${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
