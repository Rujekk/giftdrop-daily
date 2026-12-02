// GET /api/leaderboard — today's top 20 + total player count.
//
// Reads today's entry list from the Netlify Blobs "leaderboard" store
// (key = UTC date). See lib/store.mjs for the storage details and the
// local-only in-memory fallback.

import { utcDateString, json } from "../../lib/core.mjs";
import { loadEntries } from "../../lib/store.mjs";

export default async (req) => {
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  const date = utcDateString();
  const entries = await loadEntries(date);
  return json({
    date,
    total: entries.length,
    top: entries.slice(0, 20).map(({ name, score, ts }) => ({ name, score, ts })),
  });
};
