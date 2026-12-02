// Leaderboard storage: Netlify Blobs in production, in-memory fallback
// for LOCAL TESTING ONLY.
//
// Production path: entries for each UTC day live in the Netlify Blobs
// store named "leaderboard", under the key "YYYY-MM-DD", as a JSON array
// of { id, name, score, ts } sorted best-first, capped at 100 entries.
//
// Local fallback: when Blobs is not configured (e.g. the plain-Node test
// harness in tools/, where there is no Netlify runtime context), getStore
// throws and we transparently fall back to a process-local Map. That is
// fine for a local smoke test — entries vanish when the process exits —
// and it is clearly NOT a production storage path. Under `netlify dev`
// and on Netlify itself, Blobs is available and the fallback never fires.

import { getStore } from "@netlify/blobs";

const STORE_NAME = "leaderboard";
const memory = new Map(); // date -> entries[] (local fallback only)

export async function loadEntries(date) {
  try {
    const store = getStore(STORE_NAME);
    const data = await store.get(date, { type: "json" });
    if (Array.isArray(data)) return data;
    if (data == null) return memory.get(date) ?? [];
  } catch {
    // Blobs unavailable (local harness) — use the in-memory fallback.
  }
  return memory.get(date) ?? [];
}

export async function saveEntries(date, entries) {
  // Keep the fallback warm either way; harmless in production.
  memory.set(date, entries);
  try {
    const store = getStore(STORE_NAME);
    await store.setJSON(date, entries);
    return "blobs";
  } catch {
    return "memory"; // local-only fallback (see header comment)
  }
}
