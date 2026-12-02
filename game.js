// GiftDrop Daily — browser client.
//
// Flow: fetch today's seed + play-token from /api/seed (Netlify Function),
// build the deterministic drop schedule from that seed with the SHARED
// module lib/prng.mjs (the same code the server uses to validate scores),
// play a 60s round on canvas, then submit the score with the play-token
// to /api/score and show the rank from the global daily leaderboard.

import { buildSchedule, POINTS, ROUND_MS } from "./lib/prng.mjs";

const W = 420;
const H = 640;
const SLEIGH_W = 98;
const SLEIGH_TOP = H - 86; // y of the sleigh's catch line
const ITEM_R = 17;

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

const $ = (id) => document.getElementById(id);
const hudScore = $("hudScore");
const hudBest = $("hudBest");
const hudTime = $("hudTime");
const timeFill = $("timeFill");
const startScreen = $("startScreen");
const overScreen = $("overScreen");
const startBtn = $("startBtn");
const seedNote = $("seedNote");
const todayDateEl = $("todayDate");
const playersTodayEl = $("playersToday");
const finalScoreEl = $("finalScore");
const finalDetailEl = $("finalDetail");
const submitForm = $("submitForm");
const nameInput = $("nameInput");
const submitBtn = $("submitBtn");
const submitStatus = $("submitStatus");
const againBtn = $("againBtn");
const boardList = $("boardList");
const boardDate = $("boardDate");
const boardTotal = $("boardTotal");

// Crisp rendering on retina displays.
function fitCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
fitCanvas();

// ---------------------------------------------------------------- session
let session = null; // { date, seed, playToken } or { offline: true, seed, date }
let best = Number(localStorage.getItem("giftdrop-best") || 0);
hudBest.textContent = best;

function localDateSeed(dateStr) {
  // Offline fallback only: FNV-1a hash of the date string. The server
  // will not accept scores from an offline session (no play-token).
  let h = 0x811c9dc5;
  for (const ch of dateStr) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

async function loadSession() {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const res = await fetch("/api/seed");
    if (!res.ok) throw new Error(`seed request failed: ${res.status}`);
    session = await res.json();
    todayDateEl.textContent = session.date;
    seedNote.textContent =
      "Today's pattern is locked in — every player gets these exact drops.";
    startBtn.disabled = false;
    startBtn.textContent = "▶ Start today's round";
  } catch {
    session = { offline: true, date: today, seed: localDateSeed(today) };
    todayDateEl.textContent = today;
    seedNote.textContent =
      "⚠ Could not reach the server — practice mode. Scores can't be submitted.";
    startBtn.disabled = false;
    startBtn.textContent = "▶ Practice round (offline)";
  }
}

// ------------------------------------------------------------- leaderboard
async function loadBoard(highlightRank = null) {
  try {
    const res = await fetch("/api/leaderboard");
    if (!res.ok) throw new Error("board request failed");
    const data = await res.json();
    boardDate.textContent = data.date;
    boardTotal.textContent = `${data.total} player${data.total === 1 ? "" : "s"}`;
    playersTodayEl.textContent = `${data.total} player${data.total === 1 ? "" : "s"} so far today`;
    if (!data.top.length) {
      boardList.innerHTML =
        '<li class="empty">No scores yet today — be the first!</li>';
      return;
    }
    boardList.innerHTML = "";
    data.top.forEach((e, i) => {
      const li = document.createElement("li");
      if (highlightRank !== null && i + 1 === highlightRank) li.className = "me";
      const rank = document.createElement("span");
      rank.className = "rank";
      rank.textContent = i + 1;
      const who = document.createElement("span");
      who.className = "who";
      who.textContent = e.name;
      const pts = document.createElement("span");
      pts.className = "pts";
      pts.textContent = e.score;
      li.append(rank, who, pts);
      boardList.appendChild(li);
    });
  } catch {
    boardDate.textContent = session?.date ?? "";
    boardTotal.textContent = "unavailable offline";
  }
}

// ------------------------------------------------------------------ game
let status = "ready"; // ready | playing | over
let schedule = [];
let spawnIdx = 0;
let items = []; // { x, y, type, speedPx, wob }
let popups = []; // { x, y, text, color, born }
let score = 0;
let caught = 0;
let coals = 0;
let startTs = 0;
let endElapsed = 0;
let lastFrame = 0;
let submitted = false;

const sleigh = { x: W / 2, tx: W / 2, stunUntil: 0, shake: 0 };
const keys = { left: false, right: false };

// Decorative snowfall (not part of the seeded pattern).
const flakes = Array.from({ length: 70 }, () => ({
  x: Math.random() * W,
  y: Math.random() * H,
  r: 1 + Math.random() * 2.2,
  s: 12 + Math.random() * 26,
  drift: Math.random() * Math.PI * 2,
}));

function pointerToGameX(clientX) {
  const rect = canvas.getBoundingClientRect();
  return ((clientX - rect.left) / rect.width) * W;
}
canvas.addEventListener("pointermove", (e) => {
  sleigh.tx = pointerToGameX(e.clientX);
});
canvas.addEventListener("pointerdown", (e) => {
  sleigh.tx = pointerToGameX(e.clientX);
});
function typingInField(e) {
  return e.target instanceof Element && !!e.target.closest("input, textarea, select");
}
window.addEventListener("keydown", (e) => {
  if (typingInField(e)) return; // don't eat spaces/arrows in the name field
  if (e.key === "ArrowLeft" || e.key === "a") keys.left = true;
  if (e.key === "ArrowRight" || e.key === "d") keys.right = true;
  if (["ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
});
window.addEventListener("keyup", (e) => {
  if (typingInField(e)) return;
  if (e.key === "ArrowLeft" || e.key === "a") keys.left = false;
  if (e.key === "ArrowRight" || e.key === "d") keys.right = false;
});

function startRound() {
  if (!session) return;
  schedule = buildSchedule(session.seed);
  spawnIdx = 0;
  items = [];
  popups = [];
  score = 0;
  caught = 0;
  coals = 0;
  submitted = false;
  sleigh.x = W / 2;
  sleigh.tx = W / 2;
  sleigh.stunUntil = 0;
  status = "playing";
  startTs = performance.now();
  startScreen.classList.add("hidden");
  overScreen.classList.add("hidden");
  submitStatus.textContent = "";
  submitStatus.className = "note";
  submitBtn.disabled = false;
  hudScore.textContent = "0";
}

function endRound() {
  status = "over";
  endElapsed = ROUND_MS;
  finalScoreEl.textContent = score;
  finalDetailEl.textContent = `Caught ${caught} gift${caught === 1 ? "" : "s"}` +
    (coals ? ` · hit ${coals} coal${coals === 1 ? "" : "s"} (−${coals * 25})` : "") +
    (session.offline ? " · offline practice round" : "");
  if (score > best) {
    best = score;
    localStorage.setItem("giftdrop-best", String(best));
    hudBest.textContent = best;
  }
  const saved = localStorage.getItem("giftdrop-name");
  if (saved && !nameInput.value) nameInput.value = saved;
  submitBtn.disabled = !!session.offline;
  if (session.offline) {
    submitStatus.textContent = "Offline practice — this score can't be submitted.";
  }
  overScreen.classList.remove("hidden");
}

function update(now, dt) {
  const elapsed = now - startTs;

  // Time / HUD
  const left = Math.max(0, ROUND_MS - elapsed);
  hudTime.textContent = Math.ceil(left / 1000);
  timeFill.style.width = `${(left / ROUND_MS) * 100}%`;
  if (elapsed >= ROUND_MS) {
    endRound();
    return;
  }

  // Sleigh movement (frozen while stunned by coal)
  const stunned = now < sleigh.stunUntil;
  if (!stunned) {
    const vel = 560; // px/s for keyboard
    if (keys.left) sleigh.tx -= vel * dt;
    if (keys.right) sleigh.tx += vel * dt;
    sleigh.tx = Math.max(SLEIGH_W / 2 - 10, Math.min(W - SLEIGH_W / 2 + 10, sleigh.tx));
    sleigh.x += (sleigh.tx - sleigh.x) * Math.min(1, dt * 14);
  }
  sleigh.shake = stunned ? Math.sin(now / 28) * 5 : 0;

  // Spawn from the deterministic schedule
  while (spawnIdx < schedule.length && schedule[spawnIdx].t <= elapsed) {
    const s = schedule[spawnIdx++];
    items.push({
      x: s.x * W,
      y: -ITEM_R - 4,
      type: s.type,
      speedPx: s.speed * H,
      wob: Math.random() * Math.PI * 2,
    });
  }

  // Fall + catch
  const catchHalf = SLEIGH_W / 2 + ITEM_R * 0.45;
  items = items.filter((it) => {
    it.y += it.speedPx * dt;
    it.wob += dt * 3;
    const inCatchBand = it.y + ITEM_R >= SLEIGH_TOP + 4 && it.y <= SLEIGH_TOP + 36;
    if (inCatchBand && Math.abs(it.x - sleigh.x) <= catchHalf) {
      const pts = POINTS[it.type];
      score += pts;
      if (it.type === "coal") {
        coals++;
        sleigh.stunUntil = now + 700;
        popups.push({ x: it.x, y: SLEIGH_TOP - 26, text: `${pts} 💥`, color: "#ff8fa3", born: now });
      } else {
        caught++;
        popups.push({ x: it.x, y: SLEIGH_TOP - 26, text: `+${pts}`, color: "#ffd166", born: now });
      }
      hudScore.textContent = score;
      return false;
    }
    return it.y - ITEM_R <= H + 8; // keep until it leaves the bottom
  });

  popups = popups.filter((p) => now - p.born < 850);
}

// --------------------------------------------------------------- drawing
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

const GIFT_COLORS = {
  red: { box: "#e63946", lid: "#c22433", ribbon: "#ffd166" },
  green: { box: "#2a9d4f", lid: "#1f7a3c", ribbon: "#ffe66d" },
  blue: { box: "#3a86ff", lid: "#2b68cc", ribbon: "#ffd166" },
  gold: { box: "#ffc300", lid: "#e0a800", ribbon: "#e63946" },
};

function drawGift(it, now) {
  const s = ITEM_R * 2;
  const x = it.x - ITEM_R + Math.sin(it.wob) * 2.5;
  const y = it.y - ITEM_R;
  const c = GIFT_COLORS[it.type];
  ctx.save();
  // box + lid
  ctx.fillStyle = c.box;
  roundRect(x, y + 5, s, s - 5, 5);
  ctx.fill();
  ctx.fillStyle = c.lid;
  roundRect(x - 2, y, s + 4, 10, 4);
  ctx.fill();
  // ribbon cross
  ctx.fillStyle = c.ribbon;
  ctx.fillRect(it.x - 3 + Math.sin(it.wob) * 2.5, y, 6, s);
  ctx.fillRect(x, y + s / 2 - 3, s, 6);
  // bow
  ctx.beginPath();
  ctx.ellipse(it.x - 6 + Math.sin(it.wob) * 2.5, y - 3, 6, 3.6, -0.5, 0, Math.PI * 2);
  ctx.ellipse(it.x + 6 + Math.sin(it.wob) * 2.5, y - 3, 6, 3.6, 0.5, 0, Math.PI * 2);
  ctx.fill();
  if (it.type === "gold") {
    // sparkles on the golden gift
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 2;
    const tw = 4 + Math.sin(now / 120 + it.wob) * 2;
    for (const [sx, sy] of [[x - 4, y + 2], [x + s - 2, y + s - 6]]) {
      ctx.beginPath();
      ctx.moveTo(sx - tw, sy);
      ctx.lineTo(sx + tw, sy);
      ctx.moveTo(sx, sy - tw);
      ctx.lineTo(sx, sy + tw);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawCoal(it) {
  ctx.save();
  ctx.fillStyle = "#2b2d42";
  const cx = it.x + Math.sin(it.wob) * 2;
  const cy = it.y;
  for (const [ox, oy, r] of [[-8, 3, 10], [7, 4, 11], [0, -6, 11], [-2, 7, 9]]) {
    ctx.beginPath();
    ctx.arc(cx + ox, cy + oy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#6c757d";
  for (const [ox, oy] of [[-6, -4], [5, 2], [0, 8]]) {
    ctx.beginPath();
    ctx.arc(cx + ox, cy + oy, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawSleigh(now) {
  const cx = sleigh.x + sleigh.shake;
  const base = H - 26; // runner line
  const stunned = now < sleigh.stunUntil;
  ctx.save();
  ctx.translate(cx, 0);

  // runners (gold)
  ctx.strokeStyle = "#e0a800";
  ctx.lineWidth = 5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-SLEIGH_W / 2, base);
  ctx.lineTo(SLEIGH_W / 2 - 12, base);
  ctx.quadraticCurveTo(SLEIGH_W / 2 + 8, base, SLEIGH_W / 2 + 6, base - 14);
  ctx.stroke();
  // struts
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-30, base); ctx.lineTo(-26, base - 12);
  ctx.moveTo(26, base); ctx.lineTo(22, base - 12);
  ctx.stroke();

  // body (chunky red sleigh with curled front)
  ctx.fillStyle = stunned ? "#8d99ae" : "#d62828";
  ctx.beginPath();
  ctx.moveTo(-SLEIGH_W / 2, base - 12);
  ctx.lineTo(-SLEIGH_W / 2, base - 34);
  ctx.quadraticCurveTo(-SLEIGH_W / 2, base - 44, -SLEIGH_W / 2 + 12, base - 44);
  ctx.lineTo(SLEIGH_W / 2 - 26, base - 44);
  ctx.quadraticCurveTo(SLEIGH_W / 2 + 4, base - 44, SLEIGH_W / 2 + 4, base - 22);
  ctx.quadraticCurveTo(SLEIGH_W / 2 + 4, base - 12, SLEIGH_W / 2 - 14, base - 12);
  ctx.closePath();
  ctx.fill();
  // gold trim
  ctx.strokeStyle = "#ffc300";
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(-SLEIGH_W / 2 + 2, base - 40);
  ctx.lineTo(SLEIGH_W / 2 - 20, base - 40);
  ctx.stroke();

  // gift sack at the back with gifts peeking out
  ctx.fillStyle = "#8a5a2b";
  roundRect(-SLEIGH_W / 2 + 4, base - 62, 34, 24, 8);
  ctx.fill();
  ctx.fillStyle = "#2a9d4f";
  roundRect(-SLEIGH_W / 2 + 8, base - 70, 14, 14, 3);
  ctx.fill();
  ctx.fillStyle = "#3a86ff";
  roundRect(-SLEIGH_W / 2 + 22, base - 66, 12, 12, 3);
  ctx.fill();

  // lantern at the curled front
  ctx.fillStyle = "#ffc300";
  ctx.beginPath();
  ctx.arc(SLEIGH_W / 2 + 2, base - 34, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255,195,0,0.25)";
  ctx.beginPath();
  ctx.arc(SLEIGH_W / 2 + 2, base - 34, 12, 0, Math.PI * 2);
  ctx.fill();

  if (stunned) {
    ctx.font = "900 20px 'Trebuchet MS', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("💫", 0, base - 74);
  }
  ctx.restore();
}

function drawBackground(now, dt) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, "#0b2545");
  grad.addColorStop(0.65, "#103a2d");
  grad.addColorStop(1, "#0f3d2e");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // moon
  ctx.fillStyle = "#fdf6d8";
  ctx.beginPath();
  ctx.arc(W - 52, 64, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(11,37,69,0.9)";
  ctx.beginPath();
  ctx.arc(W - 62, 56, 19, 0, Math.PI * 2);
  ctx.fill();

  // string lights across the top
  ctx.strokeStyle = "rgba(255,255,255,0.25)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.quadraticCurveTo(W / 2, 44, W, 8);
  ctx.stroke();
  const bulbColors = ["#ff5964", "#ffd166", "#6bf178", "#4cc9f0", "#ff9f1c"];
  for (let i = 0; i < 11; i++) {
    const t = i / 10;
    const bx = t * W;
    const by = 8 + Math.sin(t * Math.PI) * 20 + 4;
    ctx.fillStyle = bulbColors[i % bulbColors.length];
    ctx.beginPath();
    ctx.arc(bx, by, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // snowy ground
  ctx.fillStyle = "#eef6f3";
  ctx.beginPath();
  ctx.moveTo(0, H - 14);
  ctx.quadraticCurveTo(W * 0.25, H - 26, W * 0.5, H - 16);
  ctx.quadraticCurveTo(W * 0.75, H - 8, W, H - 18);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();

  // pine silhouettes
  ctx.fillStyle = "#0a2e20";
  for (const [px, s] of [[18, 1], [W - 30, 1.25], [52, 0.7]]) {
    const baseY = H - 12;
    ctx.beginPath();
    ctx.moveTo(px, baseY - 64 * s);
    ctx.lineTo(px - 16 * s, baseY - 26 * s);
    ctx.lineTo(px - 7 * s, baseY - 26 * s);
    ctx.lineTo(px - 19 * s, baseY);
    ctx.lineTo(px + 19 * s, baseY);
    ctx.lineTo(px + 7 * s, baseY - 26 * s);
    ctx.lineTo(px + 16 * s, baseY - 26 * s);
    ctx.closePath();
    ctx.fill();
  }

  // snowfall
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  for (const f of flakes) {
    f.y += f.s * dt;
    f.x += Math.sin(now / 900 + f.drift) * 8 * dt;
    if (f.y > H) { f.y = -4; f.x = Math.random() * W; }
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function draw(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000 || 0.016);
  lastFrame = now;
  drawBackground(now, status === "playing" ? dt : dt * 0.4);
  if (status === "playing") update(now, dt);
  for (const it of items) {
    if (it.type === "coal") drawCoal(it);
    else drawGift(it, now);
  }
  drawSleigh(now);
  // score popups
  for (const p of popups) {
    const age = (now - p.born) / 850;
    ctx.save();
    ctx.globalAlpha = 1 - age;
    ctx.font = "900 19px 'Trebuchet MS', sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(8,28,20,0.8)";
    const y = p.y - age * 34;
    ctx.strokeText(p.text, p.x, y);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x, y);
    ctx.restore();
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);

// ---------------------------------------------------------------- submit
submitForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (submitted || status !== "over" || !session || session.offline) return;
  const name = nameInput.value.trim();
  if (!name) {
    submitStatus.textContent = "Please enter a name first.";
    submitStatus.className = "note err";
    return;
  }
  submitBtn.disabled = true;
  submitStatus.textContent = "Submitting…";
  submitStatus.className = "note";
  try {
    const res = await fetch("/api/score", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        score,
        playToken: session.playToken,
        durationMs: Math.round(endElapsed),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `submit failed (${res.status})`);
    submitted = true;
    localStorage.setItem("giftdrop-name", name);
    submitStatus.textContent = data.rank
      ? `🎉 You ranked #${data.rank} of ${data.total} today!`
      : `Score saved — just outside today's top 100 (of ${data.total}).`;
    submitStatus.className = "note ok";
    await loadBoard(data.rank);
  } catch (err) {
    submitStatus.textContent = `Could not submit: ${err.message}`;
    submitStatus.className = "note err";
    submitBtn.disabled = false;
  }
});

startBtn.addEventListener("click", startRound);
againBtn.addEventListener("click", async () => {
  // A fresh token for the next round (tokens are single-session).
  overScreen.classList.add("hidden");
  await loadSession();
  startRound();
});

// QA / debugging hook: lets the automated screenshot driver in qa/
// observe game state and steer the sleigh. Harmless in production.
window.__gift = {
  get state() {
    return {
      status,
      score,
      sleighX: sleigh.x / W,
      items: items.map((i) => ({ x: i.x / W, y: i.y, type: i.type })),
    };
  },
  start: startRound,
};

// ------------------------------------------------------------------ boot
(async () => {
  nameInput.value = localStorage.getItem("giftdrop-name") || "";
  await loadSession();
  await loadBoard();
})();
