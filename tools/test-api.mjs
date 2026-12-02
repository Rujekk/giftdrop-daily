// API test-suite for GiftDrop Daily.
//
// Prerequisite: a server must be running (the local harness is fine):
//   GIFTDROP_MIN_ELAPSED_MS=0 node tools/local-server.mjs
// The GIFTDROP_MIN_ELAPSED_MS=0 knob (server-side, local testing only)
// lets this suite exercise the /api/score success path immediately
// instead of waiting out a real 60s round; every other check runs
// against the production validation rules.
//
// Usage: node tools/test-api.mjs [baseUrl]   (default http://localhost:8888)

import { scoreBounds } from "../lib/prng.mjs";

const BASE = process.argv[2] || "http://localhost:8888";
let failures = 0;

function check(label, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failures++;
}

async function postScore(payload) {
  const res = await fetch(`${BASE}/api/score`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// 1. Seed issuance
const seedRes = await fetch(`${BASE}/api/seed`);
const seed = await seedRes.json();
const today = new Date().toISOString().slice(0, 10);
check("GET /api/seed returns 200", seedRes.status === 200);
check("seed payload has today's UTC date", seed.date === today, seed.date);
check("seed is a uint32 integer", Number.isInteger(seed.seed) && seed.seed >= 0);
check("play token issued", typeof seed.playToken === "string" && seed.playToken.includes("."));
check("round length is 60000ms", seed.roundMs === 60000);

// Seed must be stable across calls within the day.
const seed2 = await (await fetch(`${BASE}/api/seed`)).json();
check("seed is identical on a second call", seed2.seed === seed.seed);

// 2. Leaderboard starts consistent
const board0 = await (await fetch(`${BASE}/api/leaderboard`)).json();
check("GET /api/leaderboard returns today's date", board0.date === today);
check("leaderboard has total + top array", Number.isInteger(board0.total) && Array.isArray(board0.top));

// 3. Tampered token is rejected
const tampered = seed.playToken.slice(0, -2) + "xx";
const t1 = await postScore({ name: "Mallory", score: 10, playToken: tampered, durationMs: 60000 });
check("tampered token rejected (401)", t1.status === 401, JSON.stringify(t1.data));

// 4. Garbage token is rejected
const t2 = await postScore({ name: "Mallory", score: 10, playToken: "not-a-token", durationMs: 60000 });
check("garbage token rejected (401)", t2.status === 401);

// 5. Implausible duration is rejected
const t3 = await postScore({ name: "Mallory", score: 10, playToken: seed.playToken, durationMs: 3000 });
check("too-short duration rejected (400)", t3.status === 400, JSON.stringify(t3.data));

// 6. Score above today's physical maximum is rejected
const { min, max } = scoreBounds(seed.seed);
const t4 = await postScore({ name: "Mallory", score: max + 1, playToken: seed.playToken, durationMs: 60000 });
check("score above max rejected (400)", t4.status === 400, `max=${max}`);

// 7. A name that sanitizes to empty is rejected; markup is stripped, not stored
const t5 = await postScore({ name: "%%<>", score: 10, playToken: seed.playToken, durationMs: 60000 });
check("empty-after-sanitize name rejected (400)", t5.status === 400, JSON.stringify(t5.data));
const t5b = await postScore({ name: "<b>Elf</b>", score: 10, playToken: seed.playToken, durationMs: 60000 });
check(
  "markup in name is stripped before storage",
  t5b.status === 200 && t5b.data.entry.name === "bElfb",
  JSON.stringify(t5b.data.entry ?? t5b.data)
);

// 8. A legitimate score is accepted and ranked
const boardBefore = await (await fetch(`${BASE}/api/leaderboard`)).json();
const goodScore = Math.min(120, max);
const ok = await postScore({ name: "Test Elf", score: goodScore, playToken: seed.playToken, durationMs: 60000 });
check("valid score accepted (200)", ok.status === 200, JSON.stringify(ok.data));
check("response reports a rank", ok.data.rank === 1 || ok.data.rank >= 1, `rank=${ok.data.rank}`);

// 9. The entry shows up on the leaderboard
const board1 = await (await fetch(`${BASE}/api/leaderboard`)).json();
check("leaderboard total grew by 1", board1.total === boardBefore.total + 1, `${boardBefore.total} -> ${board1.total}`);
check(
  "leaderboard contains the test entry",
  board1.top.some((e) => e.name === "Test Elf" && e.score === goodScore)
);

// 10. Bounds sanity for the day
check("score bounds are sane", min < 0 && max > 500, `min=${min} max=${max}`);

console.log(failures === 0 ? "\nALL API TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
