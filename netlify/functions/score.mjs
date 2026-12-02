// POST /api/score — validate and record a finished round.
//
// Validation layers (all server-side):
//   1. The play-token must verify: HMAC signature intact, not expired,
//      issued for TODAY (UTC), and bound to today's real seed.
//   2. Enough wall-clock time must have passed since the token was
//      issued for a full 60s round to have been played.
//   3. The reported round duration must be plausible for a 60s round.
//   4. The name is sanitized to 1–16 safe characters.
//   5. The score must be an integer inside the physically possible
//      [min, max] bounds of today's deterministic drop schedule
//      (lib/prng.mjs -> scoreBounds) — you cannot claim points for
//      gifts that never fell.
//
// Accepted entries are stored in Netlify Blobs ("leaderboard" store,
// key = UTC date), sorted best-first, capped at the top 100 per day.
// The response carries the player's rank (null if outside the top 100).

import { randomUUID } from "node:crypto";
import {
  json,
  verifyPlayToken,
  sanitizeName,
  MIN_ELAPSED_MS,
  ROUND_MS,
} from "../../lib/core.mjs";
import { scoreBounds } from "../../lib/prng.mjs";
import { loadEntries, saveEntries } from "../../lib/store.mjs";

const MAX_ENTRIES_PER_DAY = 100;

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid JSON body" }, 400);
  }

  // 1. Play-token.
  const verdict = verifyPlayToken(body?.playToken);
  if (!verdict.ok) {
    return json({ error: `invalid play token: ${verdict.reason}` }, 401);
  }

  // 2. A full round must have had time to happen.
  const now = Date.now();
  if (now - verdict.iat < MIN_ELAPSED_MS) {
    return json(
      { error: "round finished too quickly — play a full round first" },
      400
    );
  }

  // 3. Reported duration must fit a 60s round (small clock slack allowed).
  const durationMs = Number(body?.durationMs);
  if (
    !Number.isFinite(durationMs) ||
    durationMs < ROUND_MS - 5000 ||
    durationMs > ROUND_MS + 30000
  ) {
    return json({ error: "implausible round duration" }, 400);
  }

  // 4. Name.
  const name = sanitizeName(body?.name);
  if (name.length < 1) {
    return json({ error: "name must be 1–16 letters or numbers" }, 400);
  }

  // 5. Score within today's physically possible bounds.
  const score = Number(body?.score);
  const { min, max } = scoreBounds(verdict.seed);
  if (!Number.isInteger(score) || score < min || score > max) {
    return json(
      { error: `score out of plausible range (${min} to ${max})` },
      400
    );
  }

  // Store, rank, respond.
  const entries = await loadEntries(verdict.date);
  const entry = { id: randomUUID(), name, score, ts: now };
  entries.push(entry);
  entries.sort((x, y) => y.score - x.score || x.ts - y.ts);
  const trimmed = entries.slice(0, MAX_ENTRIES_PER_DAY);
  const idx = trimmed.findIndex((e) => e.id === entry.id);
  await saveEntries(verdict.date, trimmed);

  return json({
    ok: true,
    rank: idx >= 0 ? idx + 1 : null, // null = played, but outside top 100
    total: trimmed.length,
    date: verdict.date,
    entry: { name, score },
  });
};
