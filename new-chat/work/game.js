
"use strict";

const COLS = 20, ROWS = 20, CELL = 24;
const canvas = document.getElementById("board");
const ctx = canvas.getContext("2d");
canvas.width = COLS * CELL;
canvas.height = ROWS * CELL;

const scoreEl = document.getElementById("score");
const bestEl = document.getElementById("best");
const menuBestEl = document.getElementById("menuBest");
const finalScoreEl = document.getElementById("finalScore");
const newbestTag = document.getElementById("newbestTag");

const menuOverlay = document.getElementById("menuOverlay");
const pauseOverlay = document.getElementById("pauseOverlay");
const overOverlay = document.getElementById("overOverlay");

const DIRS = {
  up:    { x: 0,  y: -1 },
  down:  { x: 0,  y: 1 },
  left:  { x: -1, y: 0 },
  right: { x: 1,  y: 0 }
};
const OPPOSITE = { up: "down", down: "up", left: "right", right: "left" };

let best = 0;
try {
  best = parseInt(localStorage.getItem("snake-best") || "0", 10) || 0;
} catch (e) { /* private mode: keep in-memory best */ }

let snake = [], prevSnake = [], food = null;
let dir = "right", pendingTurns = [], status = "menu";
let score = 0, tickMs = 140, lastStep = 0, alpha = 0, pulse = 0;

function resetGame() {
  const cx = Math.floor(COLS / 2), cy = Math.floor(ROWS / 2);
  snake = [
    { x: cx, y: cy },
    { x: cx - 1, y: cy },
    { x: cx - 2, y: cy }
  ];
  prevSnake = snake.map(p => ({ ...p }));
  dir = "right";
  pendingTurns = [];
  score = 0;
  tickMs = 140;
  food = spawnFood();
  scoreEl.textContent = "0";
}

function spawnFood() {
  const free = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (!snake.some(p => p.x === x && p.y === y)) free.push({ x, y });
    }
  }
  if (free.length === 0) return null;
  return free[Math.floor(Math.random() * free.length)];
}

function queueTurn(name) {
  if (!DIRS[name] || !pendingTurns || pendingTurns.length >= 2) return;
  const last = pendingTurns.length ? pendingTurns[pendingTurns.length - 1] : dir;
  if (name === last || OPPOSITE[name] === last) return;
  pendingTurns.push(name);
}

function step() {
  if (pendingTurns.length) dir = pendingTurns.shift();
  const d = DIRS[dir];
  const head = { x: snake[0].x + d.x, y: snake[0].y + d.y };

  const hitWall = head.x < 0 || head.x >= COLS || head.y < 0 || head.y >= ROWS;
  const bodyHit = snake.some((p, i) => p.x === head.x && p.y === head.y);
  if (hitWall || bodyHit) {
    endGame();
    return;
  }

  prevSnake = snake.map(p => ({ ...p }));
  snake.unshift(head);
  const ate = food && head.x === food.x && head.y === food.y;
  if (ate) {
    score++;
    scoreEl.textContent = String(score);
    tickMs = Math.max(70, 140 - score * 3);
    food = spawnFood();
    if (!food) { endGame(); return; }
  } else {
    snake.pop();
  }
}

function endGame() {
  status = "over";
  const isBest = score > best;
  if (isBest) {
    best = score;
    bestEl.textContent = String(best);
    try { localStorage.setItem("snake-best", String(best)); } catch (e) {}
  }
  finalScoreEl.textContent = String(score);
  newbestTag.hidden = !isBest;
  showOverlay(overOverlay);
}

function startPlay() {
  resetGame();
  status = "playing";
  lastStep = performance.now();
  hideAllOverlays();
}

function togglePause() {
  if (status === "playing") {
    status = "paused";
    showOverlay(pauseOverlay);
  } else if (status === "paused") {
    status = "playing";
    lastStep = performance.now();
    hideAllOverlays();
  }
}

function showOverlay(el) {
  menuOverlay.classList.remove("show");
  pauseOverlay.classList.remove("show");
  overOverlay.classList.remove("show");
  el.classList.add("show");
}

function hideAllOverlays() {
  menuOverlay.classList.remove("show");
  pauseOverlay.classList.remove("show");
  overOverlay.classList.remove("show");
}

function ease(t) { return t * t * (3 - 2 * t); }

function drawSegment(pos, radius, color, shadow) {
  ctx.beginPath();
  ctx.arc(pos.x * CELL + CELL / 2, pos.y * CELL + CELL / 2, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (shadow) {
    ctx.fillStyle = "rgba(0,0,0,.18)";
    ctx.beginPath();
    ctx.arc(pos.x * CELL + CELL / 2, pos.y * CELL + CELL / 2 + 1, radius * 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
}

function render() {
  const now = performance.now();
  pulse += 0.016;

  // background
  ctx.fillStyle = "#141a1f";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#171e24";
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if ((x + y) % 2 === 0) ctx.fillRect(x * CELL, y * CELL, CELL, CELL);
    }
  }

  const a = ease(Math.max(0, Math.min(1, alpha)));

  // food
  if (food) {
    const fx = food.x * CELL + CELL / 2;
    const fy = food.y * CELL + CELL / 2 + Math.sin(pulse * 3) * 1.5;
    const r = 6.5 + Math.sin(pulse * 4) * 0.8;
    ctx.beginPath();
    ctx.arc(fx, fy, r, 0, Math.PI * 2);
    ctx.fillStyle = "#fb923c";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(fx - 2, fy - 2, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,.55)";
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(fx, fy - r + 1);
    ctx.lineTo(fx + 1.5, fy - r - 4);
    ctx.strokeStyle = "#7c5a33";
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // snake
  for (let i = snake.length - 1; i >= 0; i--) {
    const target = snake[i];
    let base = prevSnake[i] || target;
    const px = (base.x + (target.x - base.x) * a) * CELL + CELL / 2;
    const py = (base.y + (target.y - base.y) * a) * CELL + CELL / 2;
    if (i === 0) {
      ctx.beginPath();
      ctx.arc(px, py, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = "#4ade80";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.fillStyle = "#22c55e";
      ctx.fill();
      // eyes
      const d = DIRS[dir];
      const ex = d.x, ey = d.y;
      const perpX = -ey, perpY = ex;
      const eyeL = { x: px + ex * 3 + perpX * 3, y: py + ey * 3 + perpY * 3 };
      const eyeR = { x: px + ex * 3 - perpX * 3, y: py + ey * 3 - perpY * 3 };
      ctx.beginPath();
      ctx.arc(eyeL.x, eyeL.y, 1.8, 0, Math.PI * 2);
      ctx.arc(eyeR.x, eyeR.y, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = "#0b2419";
      ctx.fill();
    } else {
      const color = i % 2 === 0 ? "#16a34a" : "#15803d";
      drawSegment({ x: (px - CELL / 2) / CELL, y: (py - CELL / 2) / CELL }, 8, color, true);
    }
  }
}

function frame(now) {
  if (status === "playing") {
    while (now - lastStep >= tickMs) {
      step();
      if (status !== "playing") break;
      lastStep += tickMs;
      alpha = 0;
    }
    if (status === "playing") {
      alpha = (now - lastStep) / tickMs;
    } else {
      alpha = 1;
    }
  } else {
    alpha = 1;
  }
  render();
  requestAnimationFrame(frame);
}

// controls
document.getElementById("startBtn").addEventListener("click", startPlay);
document.getElementById("resumeBtn").addEventListener("click", togglePause);
document.getElementById("againBtn").addEventListener("click", startPlay);
document.getElementById("pauseBtn").addEventListener("click", togglePause);
document.getElementById("restartBtn").addEventListener("click", startPlay);

document.querySelectorAll(".dpad button").forEach(btn => {
  btn.addEventListener("click", () => queueTurn(btn.dataset.dir));
});

document.addEventListener("keydown", e => {
  const key = e.key.toLowerCase();
  if (key === " " || key === "p") {
    if (status === "playing" || status === "paused") {
      e.preventDefault();
      togglePause();
    }
    return;
  }
  if (key === "r" || key === "enter") {
    if (status === "over" || status === "menu") {
      e.preventDefault();
      startPlay();
    }
    return;
  }
  const map = { arrowup: "up", w: "up", arrowdown: "down", s: "down", arrowleft: "left", a: "left", arrowright: "right", d: "right" };
  const d = map[key];
  if (d) {
    e.preventDefault();
    queueTurn(d);
  }
});

const boardWrap = document.getElementById("boardWrap");
let touchStart = null;
boardWrap.addEventListener("touchstart", e => {
  touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
boardWrap.addEventListener("touchend", e => {
  if (!touchStart) return;
  const dx = e.changedTouches[0].clientX - touchStart.x;
  const dy = e.changedTouches[0].clientY - touchStart.y;
  touchStart = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  if (Math.abs(dx) > Math.abs(dy)) queueTurn(dx > 0 ? "right" : "left");
  else queueTurn(dy > 0 ? "down" : "up");
}, { passive: true });

bestEl.textContent = String(best);
menuBestEl.textContent = "鏈€楂樼邯褰?" + best;
resetGame();
lastStep = performance.now();
requestAnimationFrame(frame);

