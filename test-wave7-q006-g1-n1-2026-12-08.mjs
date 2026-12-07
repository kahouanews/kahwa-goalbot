// test-wave7-q006-g1-n1-2026-12-08.mjs — Wave 7 Round 2 Q-006 (G1-N1):
// gemName's VOICE service-binding fetch had NO timeout (F5 residual):
//   const r = await env.VOICE.fetch(`https://voice/raw?...`, { method: "POST", headers: {...}, body });
// no `signal`, no `AbortSignal.timeout`. It sits inside try{} per model
// attempt, looping over two models (gemini-3.5-flash-lite, gemini-3.5-flash),
// so a hung kahwa-voice binding stalled that tick's caption renders twice.
// Fix (mechanical, same pattern as the F5 fix, PR #384): per-attempt
// `signal: AbortSignal.timeout(WIKI_TIMEOUT_MS)` (10 s, fresh per attempt —
// the call sits inside the model loop, so each attempt gets its own fresh
// signal, exactly like every other fetch in this file; service bindings
// accept a signal the same way fetch does — proven in-code by feedCallSelf
// L15423, which passes AbortSignal.timeout to env.FEED_SELF.fetch).
// Worst case per name: ~20 s (10 s x 2 attempts), then gemName returns ""
// and resolveNames falls through to transliteration. A timeout on attempt 1
// is swallowed by the existing catch{} and retries attempt 2, exactly like
// an HTTP error today — no behaviour change except the bound.
// Sections §1–§2 must FAIL on unpatched main 019cc02e and PASS fixed:
//   §1 (fast stub): the signal is present, an AbortSignal, not pre-aborted,
//        and DIFFERENT per attempt (fresh, never reused across retries).
//   §2 (hang stub): a binding that never resolves is aborted twice (once
//        per model) and gemName returns "" in bounded wall time (~20 s,
//        asserted < 30 s). On unpatched main this section NEVER returns
//        (the stub promise never settles) — run it under `timeout 15`
//        against unpatched code to prove the hang.
// No live network: env.VOICE is fully stubbed. §2 takes ~20 s real time
// by design (it proves the 10 s timeout fires); no test hook was added —
// the fix stays mechanical, same as F5.
// Run: node test-wave7-q006-g1-n1-2026-12-08.mjs
import { gemName } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (ok) { pass++; console.log("  PASS", name); }
  else { fail++; console.log("  FAIL", name, "-> got", JSON.stringify(got), "want", JSON.stringify(want)); }
};

// A valid Gemini response body for "Mohamed Salah" (player prompt).
const geminiOk = (ar) => ({
  ok: true,
  json: async () => ({ candidates: [{ content: { parts: [{ text: ar }] } }] }),
});

console.log("== Q-006 §1 — fast stub: signal present, fresh per attempt, name still resolves ==");
{
  const seen = [];
  const env = {
    VOICE_TOKEN: "tok",
    VOICE: {
      fetch: async (_url, opts) => {
        seen.push(opts?.signal);
        return geminiOk("محمد صلاح");
      },
    },
  };
  const got = await gemName(env, "Mohamed Salah", "P", "Liverpool");
  check("fast-stub-resolves-name", got, "محمد صلاح");
  check("two-attempts-ran", seen.length, 1); // first model succeeds: only 1 fetch
  check("signal-passed", seen[0] instanceof AbortSignal, true);
  check("signal-not-pre-aborted", seen[0]?.aborted, false);
  // Second call, first model fails HTTP so the second model is tried:
  // the two attempts must carry DIFFERENT signal objects (fresh per
  // attempt — the F5 comment at L269 forbids reusing a signal).
  const seen2 = [];
  let n = 0;
  const env2 = {
    VOICE_TOKEN: "tok",
    VOICE: {
      fetch: async (_url, opts) => {
        seen2.push(opts?.signal);
        n++;
        if (n === 1) return { ok: false, status: 500, json: async () => ({}) };
        return geminiOk("محمد صلاح");
      },
    },
  };
  const got2 = await gemName(env2, "Mohamed Salah", "P", "Liverpool");
  check("retry-resolves-name", got2, "محمد صلاح");
  check("retry-ran-two-attempts", seen2.length, 2);
  check("signals-are-distinct-objects", seen2[0] !== seen2[1], true);
  check("retry-signals-are-abortsignals", seen2.every((s) => s instanceof AbortSignal), true);
}

console.log("== Q-006 §2 — hang stub: hung binding is aborted, gemName returns \"\" bounded ==");
{
  let aborts = 0;
  let calls = 0;
  const env = {
    VOICE_TOKEN: "tok",
    VOICE: {
      fetch: (_url, opts) => {
        calls++;
        const sig = opts?.signal;
        // Never resolves on its own; rejects only when the passed signal aborts.
        return new Promise((_resolve, reject) => {
          if (!sig) return; // unpatched: no signal at all — hangs forever
          if (sig.aborted) { aborts++; return reject(new DOMException("aborted", "AbortError")); }
          sig.addEventListener("abort", () => {
            aborts++;
            reject(new DOMException("The operation timed out", "TimeoutError"));
          }, { once: true });
        });
      },
    },
  };
  // Node note: AbortSignal.timeout()'s internal timer is unref'd, so a
  // bare never-settling stub lets the process exit (code 13, unsettled
  // top-level await) before the timeout can fire. The interval below keeps
  // the event loop alive; in Workers the in-flight binding fetch does this.
  // It is cleared as soon as gemName returns.
  const keepAlive = setInterval(() => {}, 1000);
  const t0 = Date.now();
  const got = await gemName(env, "Mohamed Salah", "P", "Liverpool");
  clearInterval(keepAlive);
  const elapsed = Date.now() - t0;
  check("hang-returns-empty", got, "");
  check("hang-tried-both-models", calls, 2);
  check("hang-aborted-both-attempts", aborts, 2);
  check("hang-bounded-under-30s", elapsed < 30000, true);
  console.log(`  (hang wall time: ${(elapsed / 1000).toFixed(1)}s — expected ~20s: 10s x 2 attempts)`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
