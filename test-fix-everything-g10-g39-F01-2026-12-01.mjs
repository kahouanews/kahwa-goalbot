// test-fix-everything-g10-g39-F01-2026-12-01.mjs — fifaDateStr fails loudly on an unknown month.
// Brief: kahwa-goalbot-g39-F01.md. Base: goalbot main 911a0d54.
// An unrecognised month spelling (abbreviation, typo, numeric) used to emit an
// invalid ISO month "00" ("2026-00-25"), which sorts before every real edition date
// and corrupts the ranking gate silently. It must now return null, and the Wikipedia
// leg must return {err} like every other parse failure.
// Run: node test-fix-everything-g10-g39-F01-2026-12-01.mjs
import { fifaDateStr, fifaRankingFetchWiki } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// (a) direct unit pins
const nov = fifaDateStr({ day: 25, month: "November", year: 2026 });
check("full month name still works", nov !== null && nov.iso === "2026-11-25" && nov.ar === "25 نوفمبر 2026", JSON.stringify(nov));
check("abbreviated month 'Sept' -> null", fifaDateStr({ day: 25, month: "Sept", year: 2026 }) === null, JSON.stringify(fifaDateStr({ day: 25, month: "Sept", year: 2026 })));
check("numeric month '11' -> null", fifaDateStr({ day: 25, month: "11", year: 2026 }) === null, JSON.stringify(fifaDateStr({ day: 25, month: "11", year: 2026 })));
check("typo month 'Novembr' -> null", fifaDateStr({ day: 25, month: "Novembr", year: 2026 }) === null);
check("December still works", fifaDateStr({ day: 16, month: "December", year: 2026 })?.iso === "2026-12-16", JSON.stringify(fifaDateStr({ day: 16, month: "December", year: 2026 })));

// (b) Wikipedia leg: bad month -> {err}, good month -> success
const rows = Array.from({ length: 25 }, (_, i) => `{"Team${i + 1}", ${i + 1}, 0, 1500.00}`).join(",\n");
const wikiContent = (month, nextMonth = "December") => `data.updated = { day = 25, month = '${month}', year = 2026 }\ndata.next = { day = 16, month = '${nextMonth}', year = 2026 }\n${rows}`;
let currentContent = "";
const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ query: { pages: [{ revisions: [{ slots: { main: { content: currentContent } } }] }] } }) });
const env = {};

currentContent = wikiContent("Sept");
const bad = await fifaRankingFetchWiki(env);
check("wiki leg with month 'Sept' -> {err}", bad && typeof bad.err === "string" && bad.err.includes("wiki bad month"), JSON.stringify(bad)?.slice(0, 120));
check("wiki leg with bad month returns NO updated date", bad && !bad.updated, JSON.stringify(bad)?.slice(0, 120));

currentContent = wikiContent("November", "Dec");
const badNext = await fifaRankingFetchWiki(env);
check("wiki leg with bad NEXT month 'Dec' -> {err}", badNext && typeof badNext.err === "string" && badNext.err.includes("wiki bad next month"), JSON.stringify(badNext)?.slice(0, 120));

currentContent = wikiContent("November", "December");
const good = await fifaRankingFetchWiki(env);
check("wiki leg with full month names succeeds", good && !good.err && good.updated?.iso === "2026-11-25" && good.next?.iso === "2026-12-16", JSON.stringify(good)?.slice(0, 160));

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
