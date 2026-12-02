# 🎁 GiftDrop Daily

A daily-seeded holiday gift-catching game, built for **Netlify Unwrapped — Week 1 (Games)** with **Netlify Server** as the featured primitive powering the game's core.

**One world, one gift-drop pattern.** Every player on Earth plays the *exact same* drop pattern today. A new pattern drops at 00:00 UTC. Catch gifts with Santa's sleigh for 60 seconds, dodge the coal, and climb the global daily leaderboard.

![Start screen](qa/01-start.png)
![Gameplay](qa/02-gameplay.png)
![Leaderboard](qa/04-leaderboard.png)

## How to play

- **Move the sleigh:** mouse, touch, or ← / → arrow keys (A / D work too).
- **Round length:** 60 seconds.
- **Scoring:**

  | Item | Points |
  | --- | --- |
  | 🔴 Red gift | +10 |
  | 🟢 Green gift | +15 |
  | 🔵 Blue gift | +25 |
  | 🟡 Golden gift | +50 |
  | ⚫ Coal | −25 and a 0.7s sleigh stun |

- When time runs out, enter your name and submit — you'll get your rank on today's global board.

## How Netlify Server powers the core

This is not a static page with a decorative function attached. The game's fairness and its global leaderboard *are* Netlify Functions + Netlify Blobs:

1. **Daily seed issuance — `netlify/functions/seed.mjs`** (`GET /api/seed`)
   Derives today's seed server-side as `HMAC-SHA256(PLAY_TOKEN_SECRET, date)` (UTC date). Everyone gets the same seed; nobody can predict tomorrow's. The client turns the seed into the drop schedule with a seeded PRNG (mulberry32, `lib/prng.mjs`), so the pattern is identical for every player without shipping a pattern file.

2. **Signed play-tokens** (same endpoint)
   Along with the seed, the server returns a play-token: an HMAC-SHA256 signature over `date · seed · issued-at · expiry` (10-minute TTL). A score submission must present this token — it proves the score came from a real session of today's game.

3. **Server-validated scores — `netlify/functions/score.mjs`** (`POST /api/score`)
   Five validation layers: token signature/expiry/date/seed binding → minimum elapsed time since token issuance (a full round must fit) → plausible reported round duration → name sanitized to 1–16 safe characters → **score must lie within the physically possible [min, max] bounds of today's deterministic schedule** (the server rebuilds the schedule from the seed with the same shared `lib/prng.mjs` — you can't claim points for gifts that never fell). Accepted entries return the player's rank.

4. **Leaderboard API — `netlify/functions/leaderboard.mjs`** (`GET /api/leaderboard`)
   Returns today's top 20 and total player count. Entries live in **Netlify Blobs** (store `leaderboard`, key = UTC date, top 100/day, best-first) via `@netlify/blobs` — see `lib/store.mjs`.

The `/api/*` routes are mapped to the functions with redirects in `netlify.toml`.

> **Local fallback:** when Blobs is unavailable (the plain-Node harness in `tools/`, which has no Netlify runtime context), `lib/store.mjs` falls back to an in-memory map so the full loop can be smoke-tested locally. That fallback is for local testing only; under `netlify dev` and in production, Blobs is used.

## Run it locally

**Option A — real Netlify runtime (recommended):**

```bash
npm install
cp .env.example .env   # set PLAY_TOKEN_SECRET to any long random string
npx netlify dev        # http://localhost:8888
```

**Option B — zero-dependency harness** (serves the statics and routes `/api/*` to the real function handlers; storage uses the in-memory fallback):

```bash
npm install            # needed once, for @netlify/blobs
npm run dev:local      # http://localhost:8888
```

**Tests:**

```bash
# API suite (needs a server running; the env knob is a server-side,
# local-testing-only switch that skips the 55s token-age wait):
GIFTDROP_MIN_ELAPSED_MS=0 node tools/local-server.mjs &
npm run test:api

# Full visual QA: a headless browser plays a real 60s round, submits a
# score, and screenshots every stage into qa/ (see qa/play.mjs):
PLAY_TOKEN_SECRET=qa-secret node tools/local-server.mjs &
node qa/play.mjs
```

## Deploy (when you're ready)

1. Push this repo to GitHub/GitLab, or deploy from the CLI.
2. In the Netlify UI (or `netlify init`), create a site from this repo — build settings are already in `netlify.toml` (publish = repo root, functions = `netlify/functions`). No build command is needed.
3. **Set the environment variable** `PLAY_TOKEN_SECRET` to a long random value (Site configuration → Environment variables), e.g. the output of `openssl rand -hex 32`. Without it the functions use a well-known development fallback secret — fine locally, **not** acceptable in production, since anyone could then forge play-tokens.
4. Deploy:
   ```bash
   npx netlify deploy --prod
   ```
5. Submit the live site URL to Netlify Unwrapped before **Mon Dec 7, 11:59pm PT**.

## Project layout

```
index.html                  start/game-over overlays, HUD, leaderboard panel
style.css                   holiday theme
game.js                     canvas game client (imports lib/prng.mjs)
lib/prng.mjs                shared seeded PRNG + schedule + score bounds
lib/core.mjs                server core: seed derivation, HMAC play-tokens, validation
lib/store.mjs               Netlify Blobs storage (+ local in-memory fallback)
netlify/functions/seed.mjs         GET  /api/seed
netlify/functions/score.mjs        POST /api/score
netlify/functions/leaderboard.mjs  GET  /api/leaderboard
netlify.toml                publish dir, functions dir, /api/* redirects
tools/local-server.mjs      plain-Node dev harness (not deployed logic)
tools/test-api.mjs          API test suite (19 checks)
qa/play.mjs                 headless-browser playthrough + screenshots
qa/*.png                    visual proof from the automated playthrough
```

## Notes & limitations

- Scores are validated for plausibility, not replayed server-side; a determined cheater with a valid token could still claim any score within today's [min, max] bounds after waiting out a round. For a holiday leaderboard this is a reasonable trade-off, and every layer is documented in `netlify/functions/score.mjs`.
- Leaderboard writes are read-modify-write on a single Blobs key; two scores landing in the same instant could theoretically race. At hackathon traffic levels this is a non-issue.
- The pattern is deterministic per UTC day; the decorative snowfall is cosmetic and intentionally not seeded.
