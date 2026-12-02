// GET /api/seed — issue today's daily seed + a signed play-token.
//
// The seed is derived server-side from (UTC date, PLAY_TOKEN_SECRET), so
// every player worldwide plays the identical drop pattern today, and the
// pattern cannot be predicted in advance. The play-token (HMAC-SHA256,
// 10-minute TTL) must be presented back when submitting a score, which
// proves the score belongs to a real session of today's game.

import {
  utcDateString,
  dailySeed,
  signPlayToken,
  ROUND_MS,
  json,
} from "../../lib/core.mjs";

export default async (req) => {
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  const date = utcDateString();
  const seed = dailySeed(date);
  const { token, exp } = signPlayToken(date, seed);
  return json({
    date,
    seed,
    playToken: token,
    expiresAt: exp,
    roundMs: ROUND_MS,
  });
};
