// Shared deterministic PRNG + daily drop-schedule generation.
//
// This module is PURE JavaScript (no Node or browser APIs) and is used by
// BOTH sides of the game:
//   - the browser client (game.js) renders today's gift-drop pattern from it
//   - the Netlify score function uses it to compute the plausible score
//     bounds for today's seed, so a submitted score can be validated
//     server-side against the exact pattern the player was shown.
//
// Same seed in -> same schedule out, for every player, everywhere.

export const ROUND_MS = 60000;

export const POINTS = { red: 10, green: 15, blue: 25, gold: 50, coal: -25 };

// Gift type colors (client rendering + docs).
export const GIFT_TYPES = ["red", "green", "blue", "gold", "coal"];

// mulberry32: tiny, fast, deterministic 32-bit PRNG.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Build the full spawn schedule for a round from a seed.
// Each item: { t (ms into the round), x (0..1 across the canvas),
//             type, speed (fraction of canvas height per second) }
export function buildSchedule(seed) {
  const rand = mulberry32(seed);
  const items = [];
  let t = 700;
  while (t < ROUND_MS - 600) {
    const x = 0.07 + rand() * 0.86;
    const r = rand();
    let type;
    if (r < 0.1) type = "gold"; // rare, 50 pts
    else if (r < 0.24) type = "coal"; // hazard, -25 pts + stun
    else if (r < 0.55) type = "red"; // 10 pts
    else if (r < 0.8) type = "green"; // 15 pts
    else type = "blue"; // 25 pts
    const speed = 0.2 + rand() * 0.18;
    items.push({ t, x, type, speed });
    t += 340 + Math.floor(rand() * 330);
  }
  return items;
}

// The lowest and highest scores that are physically possible for a seed:
// max = catch every gift and dodge every coal; min = catch every coal and
// dodge every gift. The server rejects anything outside [min, max].
export function scoreBounds(seed) {
  let min = 0;
  let max = 0;
  for (const item of buildSchedule(seed)) {
    const p = POINTS[item.type];
    if (p > 0) max += p;
    else min += p;
  }
  return { min, max };
}
