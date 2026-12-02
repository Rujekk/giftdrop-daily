// Automated visual QA for GiftDrop Daily.
//
// Drives the REAL game in a headless Chromium: loads the start screen,
// starts a round, steers the sleigh toward the lowest falling gift with
// the mouse for a full 60s round (production validation rules — no test
// shortcuts), submits a score, and screenshots each stage into qa/.
//
// Prerequisite: the game server running, e.g.
//   PLAY_TOKEN_SECRET=qa-secret node tools/local-server.mjs
// Usage: node qa/play.mjs [baseUrl]

import puppeteer from "puppeteer-core";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.argv[2] || "http://localhost:8888";
const OUT = dirname(fileURLToPath(import.meta.url));
const EXE =
  process.env.CHROME_EXE ||
  "/home/hatch/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: EXE,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const page = await browser.newPage();
await page.setViewport({ width: 1180, height: 940 });
page.on("console", (m) => console.log("[page]", m.type(), m.text()));
page.on("pageerror", (e) => console.log("[pageerror]", e.message));

await page.goto(BASE, { waitUntil: "networkidle0", timeout: 30000 });
await page.waitForFunction(
  () => document.querySelector("#startBtn") && !document.querySelector("#startBtn").disabled,
  { timeout: 15000 }
);
await sleep(700);
await page.screenshot({ path: `${OUT}/01-start.png` });
console.log("shot 01-start.png");

await page.click("#startBtn");
await sleep(500);
const box = await page.$eval("#game", (el) => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
});

const t0 = Date.now();
let shot2 = false;
let over = false;
while (Date.now() - t0 < 100000) {
  const st = await page.evaluate(() => window.__gift?.state);
  if (!st) {
    await sleep(200);
    continue;
  }
  if (st.status === "over") {
    over = true;
    break;
  }
  if (st.status === "playing") {
    // Steer toward the lowest falling non-coal item.
    let target = 0.5;
    let bestY = -1;
    for (const it of st.items) {
      if (it.type !== "coal" && it.y > bestY) {
        bestY = it.y;
        target = it.x;
      }
    }
    await page.mouse.move(box.left + target * box.width, box.top + box.height * 0.9, { steps: 3 });
    if (!shot2 && Date.now() - t0 > 17000) {
      await page.screenshot({ path: `${OUT}/02-gameplay.png` });
      console.log("shot 02-gameplay.png");
      shot2 = true;
    }
  }
  await sleep(90);
}
console.log("game over reached:", over);
const finalState = await page.evaluate(() => window.__gift?.state);
console.log("final state:", JSON.stringify(finalState));

await sleep(600);
await page.screenshot({ path: `${OUT}/03-gameover.png` });
console.log("shot 03-gameover.png");

await page.type("#nameInput", "QA Tester");
await page.click("#submitBtn");
await page.waitForFunction(
  () => (document.querySelector("#submitStatus")?.textContent || "").length > 3 &&
        !/Submitting/.test(document.querySelector("#submitStatus").textContent),
  { timeout: 15000 }
).catch(() => console.log("submit status wait timed out"));
await sleep(900);
await page.screenshot({ path: `${OUT}/04-leaderboard.png` });
console.log("shot 04-leaderboard.png");

const status = await page.$eval("#submitStatus", (el) => el.textContent);
console.log("submit status:", status);
const board = await page.evaluate(async () => {
  const r = await fetch("/api/leaderboard");
  return r.json();
});
console.log("leaderboard:", JSON.stringify(board));

await browser.close();
if (!over) process.exit(2);
if (!board.top.some((e) => e.name === "QA Tester")) process.exit(3);
console.log("QA PLAYTHROUGH OK");
