// test-buffer-channel-fallback-2026-12-01 — Buffer channel fallback must be the
// real Sports channel (Round 3, BUFFER-CHANNEL-VERIFY.md).
//
// Defect (verified live 1 Dec 2026 ~20:01-20:04 CET): the live var
// BUFFER_CHANNEL = 6adf24302f1f5ed648d6e3a0 is NOT in the Buffer org
// (GraphQL channel query -> NOT_FOUND), and the same dead id was hardcoded
// as the fallback `env.BUFFER_CHANNEL || "6adf24302f1f5ed648d6e3a0"` at BOTH
// use sites in worker.js: (1) bufferPost0 publish leg (L7848) — every
// Sports post's Buffer leg would fail after a resume; (2) /health
// diagnostics channel query (L14674). Fix: fallback is now the real Sports
// channel 6b083dab8541f09ecbb01000 at both sites.
//
// Checks 1, 3, 4, 5, 6, 7 FAIL on pristine (dead fallback / stale org id
// present) and PASS patched; check 2 passes on both (an explicit
// BUFFER_CHANNEL still wins).

const _setTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ..._a) => _setTimeout(fn, 0);

import { readFileSync } from "node:fs";
import { bufferPost0 } from "./worker.js";

const DEAD = "6adf24302f1f5ed648d6e3a0";
const SPORTS = "6b083dab8541f09ecbb01000";
const STALE_ORG = "6adf23d9fdbdc81be0f3a049";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fake KV + env (no BUFFER_CHANNEL unless stated) ----------
function makeKv() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
  };
}
function makeEnv(extra = {}) {
  const kv = makeKv();
  return { BUFFER_ON: "true", BUFFER_KEY: "k-test", STATE: kv, kv, ...extra };
}

// ---------- stubbed fetch: createPost succeeds at once with status "sent"
// (so bufferPost0 skips its 6 s re-check) and records the request body ----------
let bodies = [];
globalThis.fetch = async (_url, init) => {
  bodies.push(JSON.parse(init.body));
  return { status: 200, json: async () => ({ data: { createPost: { post: { id: "p1", status: "sent" } } } }) };
};

// 1. behavioural: with NO BUFFER_CHANNEL set, the createPost goes to the real Sports channel
bodies = [];
const ok1 = await bufferPost0(makeEnv(), "test post", "", "", "post");
const sent1 = bodies[0]?.variables?.i;
check("1 bufferPost0 fallback channelId is the real Sports channel", ok1 === true && sent1?.channelId === SPORTS, `ok=${ok1} channelId=${sent1?.channelId}`);

// 2. behavioural: an explicit BUFFER_CHANNEL still wins (no behaviour change)
bodies = [];
const ok2 = await bufferPost0(makeEnv({ BUFFER_CHANNEL: "custom-chan" }), "test post", "", "", "post");
const sent2 = bodies[0]?.variables?.i;
check("2 explicit BUFFER_CHANNEL still wins over the fallback", ok2 === true && sent2?.channelId === "custom-chan", `ok=${ok2} channelId=${sent2?.channelId}`);

// ---------- source checks on worker.js ----------
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const count = (s) => src.split(s).length - 1;

// 3. the dead channel id appears nowhere in worker.js
check("3 dead channel id absent from worker.js", count(DEAD) === 0, `occurrences=${count(DEAD)}`);

// 4. the real Sports channel id is the fallback at exactly the 2 use sites
check("4 real Sports channel id occurs exactly 2x in worker.js", count(SPORTS) === 2, `occurrences=${count(SPORTS)}`);

// 5. the diagnostics /health channel query uses the real id too
check("5 /health diagnostics channel query uses the real Sports channel", src.includes(`channel(input:{id:\${JSON.stringify(env.BUFFER_CHANNEL || "${SPORTS}")}})`), "diagnostics fallback string not found");

// 6. (D3 fix 5 Dec 2026) the stale Buffer org id appears nowhere in worker.js
check("6 stale Buffer org id absent from worker.js", count(STALE_ORG) === 0, `occurrences=${count(STALE_ORG)}`);

// 7. (D3 fix 5 Dec 2026) bufferPost0's ambiguity lookup reads the org id from
// env.BUFFER_ORG_ID (live plain var, same as kahwa-worker) — never a literal
check("7 bufferPost0 lookup uses env.BUFFER_ORG_ID", src.includes('organizationId:"${env.BUFFER_ORG_ID}"'), "lookup org expression not found");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
