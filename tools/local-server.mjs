// LOCAL DEV HARNESS — not part of the deployed site.
//
// Serves the static files and routes /api/* to the REAL Netlify Function
// handlers, so the full loop (seed -> play -> submit -> leaderboard) can
// be exercised with plain Node, no Netlify CLI or account needed:
//
//     node tools/local-server.mjs          -> http://localhost:8888
//
// For the genuine Netlify runtime (including Blobs emulation), use
// `npx netlify dev` instead. In this harness there is no Netlify Blobs
// context, so lib/store.mjs transparently uses its in-memory fallback —
// exactly what that fallback exists for (local testing only).

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.env.PORT || 8888);
if (!process.env.PLAY_TOKEN_SECRET) {
  process.env.PLAY_TOKEN_SECRET = "local-harness-secret";
}

const apiRoutes = {
  "/api/seed": "../netlify/functions/seed.mjs",
  "/api/score": "../netlify/functions/score.mjs",
  "/api/leaderboard": "../netlify/functions/leaderboard.mjs",
};
const handlers = {};
for (const [route, rel] of Object.entries(apiRoutes)) {
  handlers[route] = (await import(new URL(rel, import.meta.url))).default;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".md": "text/plain; charset=utf-8",
  ".toml": "text/plain; charset=utf-8",
};

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const handler = handlers[url.pathname];
    if (handler) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
      });
      const resp = await handler(request);
      res.writeHead(resp.status, Object.fromEntries(resp.headers));
      res.end(Buffer.from(await resp.arrayBuffer()));
      return;
    }
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const filePath = normalize(join(root, rel));
    if (!filePath.startsWith(root)) {
      res.writeHead(403);
      return res.end("forbidden");
    }
    const data = await readFile(filePath);
    res.writeHead(200, {
      "content-type": MIME[extname(filePath)] || "application/octet-stream",
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
}).listen(port, () =>
  console.log(`GiftDrop local harness -> http://localhost:${port}`)
);
