// test-k1-f10-snapshots-2026-12-03.mjs — Wave 6 K1-F10 regression test.
// The live snapshots must match current live state: live-sync.meta.json
// (regenerated from the live settings API) must agree with the in-repo
// live settings snapshot and wrangler.toml, and kahwa-goalbot-service.json
// must carry a current modified_on. Before the fix the meta recorded 55
// bindings with no D1 and missing ENDROUND_RENDER_KEY / D1_PRIMARY,
// while live has 60 — a stale snapshot is worse than none.
// Run: node test-k1-f10-snapshots-2026-12-03.mjs (exit 0 = all pass).
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const meta = JSON.parse(readFileSync("./live-sync.meta.json", "utf8"));
const settings = JSON.parse(readFileSync("./kahwa-goalbot-settings.json", "utf8"));
const service = JSON.parse(readFileSync("./kahwa-goalbot-service.json", "utf8"));
const toml = readFileSync("./wrangler.toml", "utf8");

const live = settings.result.bindings;
const plainLive = live.filter((b) => b.type === "plain_text").map((b) => b.name);
const secretLive = live.filter((b) => b.type === "secret_text").map((b) => b.name);
const d1Live = live.filter((b) => b.type === "d1").map((b) => b.name);
const tomlPlain = [...toml.matchAll(/^([A-Z][A-Z0-9_]*) = /gm)].map((m) => m[1]);

check("meta total_bindings matches live settings", meta.total_bindings === live.length, `${meta.total_bindings} vs ${live.length}`);
check("meta plain_names match live plain bindings", JSON.stringify([...meta.plain_names].sort()) === JSON.stringify([...plainLive].sort()), `${meta.plain_names.length} vs ${plainLive.length}`);
check("meta plain_names match wrangler.toml [vars]", JSON.stringify([...meta.plain_names].sort()) === JSON.stringify([...tomlPlain].sort()), `${meta.plain_names.length} vs ${tomlPlain.length}`);
check("meta secret_names match live secret bindings", JSON.stringify([...meta.secret_names].sort()) === JSON.stringify([...secretLive].sort()), `${meta.secret_names.length} vs ${secretLive.length}`);
check("meta d1 lists the live D1 binding", JSON.stringify(meta.d1) === JSON.stringify(d1Live), JSON.stringify(meta.d1));
check("ENDROUND_RENDER_KEY present in meta secrets", meta.secret_names.includes("ENDROUND_RENDER_KEY"));
check("D1_PRIMARY present in meta plain names", meta.plain_names.includes("D1_PRIMARY"));
check("service snapshot modified_on is current (Dec 2026)", (service.result.default_environment.modified_on || "").startsWith("2026-12"), service.result.default_environment.modified_on);
check("meta generated after the service snapshot it describes", new Date(meta.generated_utc) >= new Date(service.result.default_environment.modified_on), `${meta.generated_utc} vs ${service.result.default_environment.modified_on}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
