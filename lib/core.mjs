// Server-side core for GiftDrop Daily: daily seed derivation, signed
// play-tokens, and payload validation helpers.
//
// Used only by the Netlify Functions (Node runtime) — never shipped logic
// the client depends on for trust decisions. The client receives the seed
// (it needs it to render the pattern) but CANNOT forge a play-token,
// because tokens are HMAC-SHA256 signed with PLAY_TOKEN_SECRET, which
// never leaves the server.

import { createHmac, timingSafeEqual } from "node:crypto";
import { ROUND_MS } from "./prng.mjs";

export { ROUND_MS };

// A play-token lives 10 minutes: long enough to fetch the seed, idle on
// the start screen a moment, play a 60s round, and submit.
export const TOKEN_TTL_MS = 10 * 60 * 1000;

// A score may only be submitted once at least this much time has passed
// since the token was issued (a real round takes ROUND_MS).
//
// LOCAL-TESTING KNOB: GIFTDROP_MIN_ELAPSED_MS overrides this so the API
// test-suite in tools/ can exercise the success path without waiting a
// full minute per run. It is read from the server environment only and
// must NEVER be set in production.
export const MIN_ELAPSED_MS = Number(
  process.env.GIFTDROP_MIN_ELAPSED_MS ?? ROUND_MS - 5000
);

export function utcDateString(now = new Date()) {
  return now.toISOString().slice(0, 10); // YYYY-MM-DD in UTC
}

export function getSecret() {
  // In production this MUST be set (Netlify site env var). The fallback
  // exists only so the game runs out-of-the-box in local development.
  return (
    process.env.PLAY_TOKEN_SECRET ||
    "local-dev-secret-do-not-use-in-production"
  );
}

// The daily seed is a pure function of (UTC date, server secret): every
// player asking on the same UTC day gets the same seed, and nobody can
// predict tomorrow's seed without the secret.
export function dailySeed(dateStr) {
  const digest = createHmac("sha256", getSecret())
    .update(`giftdrop-seed:${dateStr}`)
    .digest();
  return digest.readUInt32BE(0);
}

// Sign a play-token binding (date, seed, issued-at, expiry).
export function signPlayToken(dateStr, seed, now = Date.now()) {
  const iat = now;
  const exp = now + TOKEN_TTL_MS;
  const payload = `${dateStr}.${seed}.${iat}.${exp}`;
  const sig = createHmac("sha256", getSecret()).update(payload).digest("hex");
  const token = `${Buffer.from(payload, "utf8").toString("base64url")}.${sig}`;
  return { token, iat, exp };
}

// Verify a play-token presented with a score submission.
// Returns { ok: true, date, seed, iat, exp } or { ok: false, reason }.
export function verifyPlayToken(token, now = Date.now()) {
  if (typeof token !== "string" || !token.includes(".")) {
    return { ok: false, reason: "malformed token" };
  }
  const [b64, sig] = token.split(".");
  let payload;
  try {
    payload = Buffer.from(b64, "base64url").toString("utf8");
  } catch {
    return { ok: false, reason: "malformed token" };
  }
  const expected = createHmac("sha256", getSecret())
    .update(payload)
    .digest("hex");
  const a = Buffer.from(sig ?? "", "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "bad signature" };
  }
  const [date, seedStr, iatStr, expStr] = payload.split(".");
  const seed = Number(seedStr);
  const iat = Number(iatStr);
  const exp = Number(expStr);
  if (
    !date ||
    !Number.isInteger(seed) ||
    !Number.isFinite(iat) ||
    !Number.isFinite(exp)
  ) {
    return { ok: false, reason: "malformed payload" };
  }
  if (now > exp) return { ok: false, reason: "token expired" };
  if (date !== utcDateString(new Date(now))) {
    return { ok: false, reason: "token is not for today" };
  }
  if (seed !== dailySeed(date)) return { ok: false, reason: "seed mismatch" };
  return { ok: true, date, seed, iat, exp };
}

// Keep leaderboard names tidy and safe to render: letters/numbers (any
// language), spaces, and a few punctuation marks; max 16 characters.
export function sanitizeName(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/[^\p{L}\p{N} _.\-!]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return [...cleaned].slice(0, 16).join("");
}

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}
