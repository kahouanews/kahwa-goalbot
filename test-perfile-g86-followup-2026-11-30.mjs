// test-perfile-g86-followup-2026-11-30.mjs — regression tests for the g86-followup
// koKey poison-event guard (goalbot worker.js, kickoffTick ESPN items loop, live L8864).
// A poison ESPN event (malformed/missing `date`) used to make koKey throw
// RangeError and abort the WHOLE kickoffTick before any KO was processed —
// silent, every tick, and 500ing the ?dry=1 endpoint (proof: work/g86-followup/
// prove-g86-followup.mjs, 5/5 pre-fix). The fix isolates the bad event: a visible
// `skip=ko_bad_date` row in out + a `ko_bad_date` guard-log line, and the tick
// continues with the remaining events. Run: node test-perfile-g86-followup-2026-11-30.mjs
import { kickoffTick, koKey, guardFlush, logTickSkips } from "./worker.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) { pass++; console.log("PASS —", name); } else { fail++; console.log("FAIL —", name, extra); } };

const HOME = "Young Africans", AWAY = "MC Alger";
const POISON_ID = "401932182", VALID_ID = "401932181", FM_ID = 6530901;
const koMs = Date.now() - 5 * 60000;
const todayYmd = new Date().toISOString().slice(0, 10).replace(/-/g, "");
let poisonDate = "not-a-date"; // per scenario
let poisonCount = 1; // 1 = garbage-date event only; 2 = + a missing-date event
const espnEv = (id, date) => ({
  id, date,
  status: { type: { state: "in", name: "STATUS_IN_PROGRESS", detail: "5'" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: HOME } },
    { homeAway: "away", team: { displayName: AWAY } },
  ] }],
});
const fmBundleFor = (koMs2) => ({
  leagues: [
    { name: "CAF Champions League", ccode: "INT", primaryId: 12, matches: [
      { id: FM_ID, home: { name: HOME }, away: { name: AWAY }, status: { utcTime: new Date(koMs2).toISOString(), started: false, ongoing: false, finished: false } },
    ] },
  ],
});
const fmDetailsFor = (koMs2) => ({ header: { teams: [{ name: HOME, score: 0 }, { name: AWAY, score: 0 }], status: { started: false, finished: false, utcTime: new Date(koMs2).toISOString() } } });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/soccer\/([^/]+)\/scoreboard/);
    const lg = m ? m[1] : "";
    const day = (u.match(/dates=(\d+)/) || [])[1];
    // Faithful date scoping: the scoreboard is per-day, so each event appears once.
    const evs = (lg === "caf.champions" && day === todayYmd)
      ? [espnEv(POISON_ID, poisonDate), ...(poisonCount === 2 ? [espnEv("401932183", undefined)] : []), espnEv(VALID_ID, new Date(koMs).toISOString())]
      : [];
    return { ok: true, status: 200, json: async () => ({ leagues: [{ name: lg }], events: evs }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) return { ok: true, status: 200, json: async () => fmBundleFor(koMs) };
  if (u.includes("fotmob.com/api/data/matchDetails")) {
    const id = u.match(/matchId=(\d+)/)?.[1];
    if (String(id) !== String(FM_ID)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => fmDetailsFor(koMs) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

function fakeEnv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const readKeys = [];
  return {
    _store: store, readKeys,
    STATE: {
      get: async (k, fmt) => {
        readKeys.push(k);
        if (k === "guard:log") return "[]";
        if (!store.has(k)) return null;
        const v = store.get(k);
        if (fmt === "json" && typeof v === "string") { try { return JSON.parse(v); } catch { return v; } }
        return v;
      },
      put: async (k, v) => { store.set(k, String(v)); },
      putBatched: async (k, v) => { store.set(k, String(v)); },
      delete: async (k) => { store.delete(k); },
    },
  };
}
const guardLines = async (env) => { await guardFlush(env); try { return JSON.parse(env._store.get("guard:log") || "[]"); } catch { return []; } };
const validSeed = () => ({ [koKey({ date: new Date(koMs).toISOString(), id: VALID_ID })]: "pre" });

// ---------- R1/R2/R3: garbage-date poison + valid sibling ----------
{
  poisonDate = "not-a-date"; poisonCount = 1;
  const env = fakeEnv(validSeed());
  let out = null, err = null;
  try { out = await kickoffTick(env, true); } catch (e) { err = e; }
  ok("R1 tick resolves despite the poison event (no throw)", !err && Array.isArray(out), err ? String(err) : "no out");
  const poisonRows = (out || []).filter((x) => String(x.id) === POISON_ID);
  ok("R1b poison event isolated as a visible skip row", poisonRows.length === 1 && poisonRows[0].skip === "ko_bad_date" && poisonRows[0].why === "ko_bad_date", JSON.stringify(poisonRows));
  ok("R1c skip row carries the match identity (lg/home/away/ko)", poisonRows.length === 1 && poisonRows[0].lg === "caf.champions" && poisonRows[0].home === HOME && poisonRows[0].away === AWAY && poisonRows[0].ko === "not-a-date", JSON.stringify(poisonRows[0] || null));
  const validRow = (out || []).find((x) => String(x.id) === VALID_ID);
  ok("R1d valid sibling still processed (hold branch reached)", !!validRow && validRow.skip === "truth_not-started", JSON.stringify(validRow));
  const lines = await guardLines(env);
  const g = lines.find((l) => l.what === "ko_bad_date");
  ok("R2 guard log carries a ko_bad_date line naming the poison event", !!g && g.text.includes(POISON_ID) && g.text.includes("not-a-date"), JSON.stringify(g));
  await logTickSkips(env, "ko", out);
  const lines2 = await guardLines(env);
  const s = lines2.find((l) => l.what === "ko_skip" && /ko_bad_date/.test(l.text || ""));
  ok("R3 logTickSkips surfaces the skip as a ko_skip line (scheduled-tick log)", !!s && s.text.includes(HOME) && s.text.includes(AWAY), JSON.stringify(s));
}

// ---------- R4: missing-date poison (undefined) ----------
{
  poisonDate = undefined; poisonCount = 1;
  const env = fakeEnv(validSeed());
  let out = null, err = null;
  try { out = await kickoffTick(env, true); } catch (e) { err = e; }
  const poisonRows = (out || []).filter((x) => String(x.id) === POISON_ID);
  ok("R4 missing-date poison skipped the same way, tick resolves", !err && poisonRows.length === 1 && poisonRows[0].skip === "ko_bad_date", err ? String(err) : JSON.stringify(poisonRows));
  const validRow = (out || []).find((x) => String(x.id) === VALID_ID);
  ok("R4b valid sibling still processed with a missing-date poison present", !!validRow && validRow.skip === "truth_not-started", JSON.stringify(validRow));
}

// ---------- R5: two poisons at once (garbage + missing) ----------
{
  poisonDate = "garbage!!"; poisonCount = 2;
  const env = fakeEnv(validSeed());
  let out = null, err = null;
  try { out = await kickoffTick(env, true); } catch (e) { err = e; }
  const bad = (out || []).filter((x) => x.skip === "ko_bad_date");
  ok("R5 two poison events both isolated, tick resolves", !err && bad.length === 2, err ? String(err) : JSON.stringify(bad.map((b) => b.id)));
  const validRow = (out || []).find((x) => String(x.id) === VALID_ID);
  ok("R5b valid sibling still processed with two poisons present", !!validRow && validRow.skip === "truth_not-started", JSON.stringify(validRow));
}

// ---------- R6: control — no poison, behaviour unchanged ----------
{
  poisonDate = new Date(koMs).toISOString(); poisonCount = 1; // poison slot now a valid date (different id, same shape)
  const env = fakeEnv(validSeed());
  let out = null, err = null;
  try { out = await kickoffTick(env, true); } catch (e) { err = e; }
  const bad = (out || []).filter((x) => x.skip === "ko_bad_date");
  const validRow = (out || []).find((x) => String(x.id) === VALID_ID);
  ok("R6 control: no poison => no ko_bad_date rows, valid event unchanged", !err && bad.length === 0 && !!validRow && validRow.skip === "truth_not-started", err ? String(err) : JSON.stringify(out));
}

console.log(`\ntest-perfile-g86-followup: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
