// Diagnostic: why did no Nations League standings post appear on 2026-11-17?
// Run cxGroupTick for the nations comp in DRY mode with an EMPTY baseline.
// - If it returns "ready" -> the posting logic works; the live baseline (cxg:nations) is
//   already >= hi (baseline trap) and must be reset for the next tick to post.
// - If it returns "" -> the gate is elsewhere (t2Day empty, cxStandings error, live-match gate).
// The `out` array carries the skip reason.
import { cxGroupTick, CX_GROUPS } from "./worker.js";

const store = new Map();
const env = {
  STATE: {
    async get(k, type) {
      const v = store.get(k);
      if (v === undefined) return null;
      if (type === "json") { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    async put(k, v) { store.set(k, v); return; },
    async delete(k) { store.delete(k); return; },
  },
};

const C = CX_GROUPS.find((x) => x.id === "nations");
console.log("comp:", JSON.stringify(C));
const out = [];
const now = Date.now();
console.log("now:", new Date(now).toISOString(), "(Algiers:", new Date(now + 3600e3).toISOString(), ")");
const res = await cxGroupTick(env, C, now, true, out, false);
console.log("cxGroupTick dry result:", JSON.stringify(res));
console.log("out:", JSON.stringify(out, null, 2));
console.log("state cxg:nations after dry:", store.get("cxg:nations") || "(none)");
