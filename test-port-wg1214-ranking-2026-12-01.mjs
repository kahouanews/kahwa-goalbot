// test-port-wg1214-ranking-2026-12-01.mjs
// Port of kahwa-worker #105 (wg47-F02) + #107 (wg12-F01) to kahwa-goalbot.
// A1 rankingSeed one-time guard: refuse re-seed unless force=1 (409 on the
//   /ranking seed endpoint); C2 rankingCaption: Algeria listed once — the alg
//   line must not repeat Algeria when already top1 / climber / faller /
//   first-Arab.
// Run: node test-port-wg1214-ranking-2026-12-01.mjs
import { rankingSeed, rankingCaption } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- mock env: plain Map KV ----------
function makeEnv() {
  const store = new Map();
  const STATE = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
  };
  return { STATE, _store: store };
}

// ---------- fetch stub: FIFA leg has no bid -> Wiki leg serves canned rows ----------
const WIKI_ROWS = [
  ["Spain", 1, 0, 1877.5], ["Argentina", 2, 0, 1873], ["France", 3, 1, 1870],
  ["England", 4, -1, 1860], ["Brazil", 5, 0, 1850], ["Portugal", 6, 0, 1840],
  ["Netherlands", 7, 0, 1830], ["Belgium", 8, 0, 1820], ["Italy", 9, 0, 1810],
  ["Germany", 10, 0, 1800], ["Morocco", 11, 2, 1790], ["Croatia", 12, 0, 1780],
  ["USA", 13, 0, 1770], ["Mexico", 14, 0, 1760], ["Senegal", 15, 0, 1750],
  ["Colombia", 16, 0, 1740], ["Uruguay", 17, 0, 1730], ["Switzerland", 18, 0, 1720],
  ["Japan", 19, 0, 1710], ["South Korea", 20, 0, 1700], ["Tunisia", 25, 0, 1690],
  ["Egypt", 32, -1, 1680], ["Algeria", 35, 1, 1670], ["Qatar", 40, 0, 1660],
  ["Saudi Arabia", 45, 0, 1650], ["Iraq", 50, 0, 1640], ["Jordan", 55, 0, 1630],
  ["United Arab Emirates", 60, 0, 1620], ["Oman", 65, 0, 1610],
].map(([t, r, m, p]) => `{"${t}", ${r}, ${m}, ${p}}`).join("\n");
const wikiContent = () => `data.updated = { day = 18, month = 'November', year = 2026 }\ndata.next = { day = 18, month = 'December', year = 2026 }\n${WIKI_ROWS}`;
let fetchCalls = 0;
globalThis.fetch = async (url) => {
  fetchCalls++;
  const u = String(url);
  if (u.includes("inside.fifa.com")) return { ok: true, status: 200, text: async () => "<html>no bid</html>", json: async () => ({}) };
  if (u.includes("wikipedia.org")) return { ok: true, status: 200, json: async () => ({ query: { pages: [{ revisions: [{ slots: { main: { content: wikiContent() } } }] }] } }), text: async () => "" };
  throw new Error("live fetch forbidden in this test: " + u);
};

const SEEDED = JSON.stringify({ updated: "2026-11-18", kind: "seeded", postedAt: "2026-11-18T00:00:00.000Z", top1: "Spain", via: "seed", src: "wiki" });

// ---------- (a) ranking:last set + no force -> already-seeded, stored value unchanged ----------
{
  const env = makeEnv();
  await env.STATE.put("ranking:last", SEEDED);
  fetchCalls = 0;
  const r = await rankingSeed(env);
  check("(a) re-seed without force -> {ok:false, err:already-seeded}", r && r.ok === false && r.err === "already-seeded", JSON.stringify(r));
  check("(a) re-seed without force -> seeded echoes stored updated", r && r.seeded === "2026-11-18", JSON.stringify(r));
  check("(a) stored ranking:last unchanged", (await env.STATE.get("ranking:last")) === SEEDED, await env.STATE.get("ranking:last"));
  check("(a) no fetch on refused re-seed (guard runs before fifaRankingFetch)", fetchCalls === 0, "fetchCalls=" + fetchCalls);
}

// ---------- (b) same + force -> seeds ----------
{
  const env = makeEnv();
  await env.STATE.put("ranking:last", SEEDED);
  const r = await rankingSeed(env, true);
  check("(b) re-seed with force -> ok:true", r && r.ok === true, JSON.stringify(r));
  check("(b) re-seed with force -> seeded is the fetched release", r && r.seeded === "2026-11-18", JSON.stringify(r));
  const stored = JSON.parse(await env.STATE.get("ranking:last"));
  check("(b) re-seed with force -> stored value refreshed", stored && stored.updated === "2026-11-18" && stored.kind === "seeded", JSON.stringify(stored));
}

// ---------- (c) no stored value -> seeds ----------
{
  const env = makeEnv();
  const r = await rankingSeed(env);
  check("(c) first seed (nothing stored) -> ok:true", r && r.ok === true, JSON.stringify(r));
  check("(c) first seed -> seeded 2026-11-18", r && r.seeded === "2026-11-18", JSON.stringify(r));
  const stored = JSON.parse(await env.STATE.get("ranking:last"));
  check("(c) first seed -> ranking:last written", stored && stored.updated === "2026-11-18", JSON.stringify(stored));
}

// ---------- caption helpers ----------
// Headline section only (lines before the grouped Arab block): the grouped
// block legitimately re-lists every Arab team, so the dedup under test is
// about the headline lines (top1 / climber / faller / first-Arab / alg).
const headlineAlgCount = (cap) => cap.split("\n").slice(0, cap.split("\n").findIndex((l) => l.includes("📋 المنتخبات العربية:")) === -1 ? undefined : cap.split("\n").findIndex((l) => l.includes("📋 المنتخبات العربية:"))).filter((l) => l.includes("الجزائر")).length;
const row = (team, rank, move, pts) => ({ team, rank, move, pts });
const baseRows = () => [
  row("Spain", 1, 0, 1877.5), row("Argentina", 2, 0, 1873), row("France", 3, 1, 1870),
  row("England", 4, -1, 1860), row("Brazil", 5, 0, 1850), row("Portugal", 6, 0, 1840),
  row("Netherlands", 7, 0, 1830), row("Belgium", 8, 0, 1820), row("Italy", 9, 0, 1810),
  row("Germany", 10, 0, 1800), row("Morocco", 11, 2, 1790), row("Croatia", 12, 0, 1780),
  row("USA", 13, 0, 1770), row("Tunisia", 25, 0, 1690), row("Egypt", 32, -1, 1680),
  row("Qatar", 40, 0, 1660), row("Saudi Arabia", 45, 0, 1650),
];
const mkD = (rows, alg) => ({ updated: { iso: "2026-11-18", ar: "18 نوفمبر 2026" }, next: { iso: "2026-12-18", ar: "18 ديسمبر 2026" }, rows, alg });

// ---------- (d) Algeria as top1 AND d.alg -> Algeria exactly once in the headline ----------
{
  const rows = baseRows();
  rows[0] = row("Algeria", 1, 0, 1900); // top1 = Algeria; Morocco (11) is first Arab after it
  rows.splice(10, 0, row("Spain", 2, 0, 1877.5)); // keep Spain in the table
  const d = mkD(rows, rows.find((r) => r.team === "Algeria"));
  const cap = rankingCaption(d);
  check("(d) top1 Algeria + alg -> headline Algeria exactly once", headlineAlgCount(cap) === 1, "count=" + headlineAlgCount(cap) + " :: " + cap.split("\n").slice(0, 6).join(" | "));
  check("(d) top1 line still present (Algeria in the lead)", cap.includes("الجزائر") && cap.includes("في الصدارة"), cap.split("\n").slice(0, 3).join(" | "));
}

// ---------- (e) Algeria as climber only -> once ----------
{
  const rows = baseRows();
  rows.splice(4, 0, row("Algeria", 5, 3, 1860)); // biggest climber (+3); Morocco (11) is first Arab after it
  const d = mkD(rows, rows.find((r) => r.team === "Algeria"));
  const cap = rankingCaption(d);
  check("(e) climber Algeria + alg -> headline Algeria exactly once", headlineAlgCount(cap) === 1, "count=" + headlineAlgCount(cap) + " :: " + cap.split("\n").slice(0, 6).join(" | "));
  check("(e) climber line still present", cap.includes("يقفز إلى المركز الـ5 (+3)"), cap.split("\n").slice(0, 6).join(" | "));
}

// ---------- (g) Algeria as first-Arab only -> once ----------
{
  const rows = baseRows();
  rows.splice(10, 0, row("Algeria", 11, 0, 1795)); // first Arab (Morocco pushed below it)
  rows[11] = row("Morocco", 12, 0, 1790); // Morocco was shifted to index 11 by the splice
  const d = mkD(rows, rows.find((r) => r.team === "Algeria"));
  const cap = rankingCaption(d);
  check("(g) first-Arab Algeria + alg -> headline Algeria exactly once", headlineAlgCount(cap) === 1, "count=" + headlineAlgCount(cap) + " :: " + cap.split("\n").slice(0, 6).join(" | "));
}

// ---------- (h) regression: Algeria in none of top1/climber/faller/first-Arab -> alg line kept ----------
{
  const rows = baseRows();
  rows.push(row("Algeria", 35, 0, 1670)); // Morocco (11, +2) is climber + first Arab
  const d = mkD(rows, rows.find((r) => r.team === "Algeria"));
  const cap = rankingCaption(d);
  check("(h) plain Algeria + alg -> headline Algeria exactly once (alg line kept)", headlineAlgCount(cap) === 1, "count=" + headlineAlgCount(cap) + " :: " + cap.split("\n").slice(0, 6).join(" | "));
  check("(h) alg line present with rank 35", cap.includes("الجزائر في المركز الـ35 (1670.00 نقطة)"), cap.split("\n").slice(0, 6).join(" | "));
}

// ---------- (f) endpoint shape — source pins ----------
// The /ranking seed handler must pass force through and return 409 on a
// refused re-seed (rankingSeed itself returns {ok:false} in that case).
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const seedLine = src.split("\n").find((l) => l.includes('q.get("seed")'));
  check("(f) seed handler passes force=1 through", !!seedLine && seedLine.includes('rankingSeed(env, q.get("force") === "1")'), seedLine || "no seed line");
  check("(f) seed handler returns 409 on refused re-seed", !!seedLine && seedLine.includes("409"), seedLine || "no seed line");
  check("(f) rankingSeed carries the already-seeded guard", src.includes('"already-seeded"') && src.includes("async function rankingSeed(env, force = false)"), "guard/signature missing");
  check("(f) caption alg line is seen-guarded", src.includes("if (d.alg && !seen.has(d.alg.team))"), "alg guard missing");
}

console.log(`\ntest-port-wg1214-ranking: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
