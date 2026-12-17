'use strict';
// ===== Config =====
const COLS = 7, ROWS = 9;       // rejilla (unidades de mundo: 1 celda = 1)
const R = 0.13, PR = 0.2;       // radio bola, radio pickup
const BELOW = 2.0;                // alto (en celdas) de la zona libre bajo la línea de lanzamiento
const BASE_SPEED = 13;          // celdas/seg
const FIRE_GAP = 0.07;          // seg entre bolas
const SAVE_KEY = 'bloques-save-v1';

// Mejoras: añadir aquí nuevas. level = S.up[id]
const UPGRADES = [
  { id: 'balls',  name: 'Bolas iniciales', desc: '+1 bola al empezar cada partida', max: 15, cost: l => Math.round(40 * Math.pow(1.5, l)) },
  { id: 'power',  name: 'Daño',            desc: '+1 de daño por golpe',            max: 6,  cost: l => Math.round(90 * Math.pow(2.2, l)) },
  { id: 'speed',  name: 'Velocidad',       desc: 'Bolas un 8% más rápidas',         max: 5,  cost: l => Math.round(30 * Math.pow(1.7, l)) },
  { id: 'pickup', name: 'Bolas extra',     desc: '+10% de prob. de una bola más cada ronda', max: 8, cost: l => Math.round(60 * Math.pow(1.6, l)) },
  { id: 'coins',  name: 'Más dinero',      desc: '+15% de dinero al acabar',       max: 10, cost: l => Math.round(50 * Math.pow(1.6, l)) },
  { id: 'rescue', name: 'Rescate',         desc: 'Al perder, borra las 3 filas de abajo (1 uso por nivel)', max: 3, cost: l => Math.round(150 * Math.pow(2.5, l)) },
];

// ===== Guardado =====
const $ = id => document.getElementById(id);
const defSave = () => ({ coins: 0, best: 0, sound: true, up: {}, run: null });
let S = (() => { try { const o = JSON.parse(localStorage.getItem(SAVE_KEY)); if (o) return Object.assign(defSave(), o); } catch (e) {} return defSave(); })();
const save = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {} };
const lvl = id => S.up[id] || 0;

// ===== Sonido =====
let ac = null;
function unlockAudio() { if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } if (ac && ac.state === 'suspended') ac.resume(); }
function beep(freq, dur, type, vol) {
  if (!S.sound || !ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type || 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(vol || 0.05, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
  o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
}
let lastHitSfx = 0;
const sfx = {
  hit() { const n = performance.now(); if (n - lastHitSfx > 35) { lastHitSfx = n; beep(300 + Math.random() * 120, 0.06, 'square', 0.025); } },
  break() { beep(520, 0.12, 'triangle', 0.06); },
  pick() { beep(880, 0.1, 'sine', 0.06); },
  over() { beep(140, 0.5, 'sawtooth', 0.07); },
};

// ===== Estado de la partida =====
let G = null;            // partida
let state = 'menu';      // menu | aim | shoot | over | shop | pause
let aim = null;          // {ang} mientras apuntas
let ff = false;          // acelerar
let shopFrom = 'menu';

const hpBase = r => 0.7 * r * (1 + r / 100);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const emptyRow = () => new Array(COLS).fill(null);

function newGame() {
  G = {
    round: 1, score: 0, balls: 1 + lvl('balls'), cells: Array.from({ length: ROWS + 1 }, emptyRow),
    lx: COLS / 2, nextLx: null, gain: 0, destroyed: 0, rescues: lvl('rescue'),
    queue: 0, fireT: 0, flying: [], turnT: 0, flash: 0,
  };
  for (let i = 0; i < 2; i++) { shiftDown(); spawnRow(true); }
}

function spawnRow(first) {
  const row = G.cells[1];   // fila 0 siempre libre: hueco para que reboten las bolas
  const base = hpBase(G.round);
  let nb = 0;
  for (let c = 0; c < COLS; c++) {
    if (Math.random() < 0.45) { row[c] = { t: 'b', hp: Math.max(1, Math.round(base * rnd(0.75, 1.5))), a: first ? 1 : 0 }; nb++; }
  }
  if (nb === 0) row[Math.floor(Math.random() * COLS)] = { t: 'b', hp: Math.max(1, Math.round(base)), a: first ? 1 : 0 };
  if (row.every(c => c)) row[Math.floor(Math.random() * COLS)] = null;   // nunca una fila llena
}

function shiftDown() { G.cells.unshift(emptyRow()); G.cells.pop(); }
const overflowed = () => G.cells[ROWS].some(c => c && c.t === 'b');

// ===== Turno =====
function fire(ang) {
  G.queue = G.balls; G.fireT = 0; G.flying = []; G.nextLx = null; G.gain = 0; G.turnT = 0;
  G.dir = { x: Math.cos(ang), y: -Math.sin(ang) };
  state = 'shoot'; ff = false;
  $('ffhint').classList.add('on');
}

function endTurn() {
  $('ffhint').classList.remove('on');
  G.round++; G.balls += 1 + (Math.random() < 0.5 ? 1 : 0) + (Math.random() < 0.1 * lvl('pickup') ? 1 : 0);   // cada ronda: 1 o 2 bolas
  G.gain = 0;
  if (G.nextLx != null) G.lx = G.nextLx;
  shiftDown(); spawnRow();
  if (overflowed()) {
    if (G.rescues > 0) {
      G.rescues--;
      for (let r = ROWS - 2; r <= ROWS; r++) for (let c = 0; c < COLS; c++) if (G.cells[r][c] && G.cells[r][c].t === 'b') { G.cells[r][c] = null; G.destroyed++; }
      G.flash = 1; sfx.break();
    }
    if (overflowed()) return gameOver();
  }
  state = 'aim'; $('score').textContent = G.score;
  snap();
}
function snap() { S.run = JSON.parse(JSON.stringify(G)); S.run.flying = []; S.run.queue = 0; save(); }

function gameOver() {
  state = 'over'; sfx.over();
  const score = G.score;
  const earn = Math.floor(score * 0.02 * (1 + 0.15 * lvl('coins')));
  S.coins += earn; S.best = Math.max(S.best, score); S.run = null; save();
  $('oScore').textContent = score; $('oBest').textContent = S.best;
  $('oEarn').textContent = '+' + earn + ' €'; $('oCoins').textContent = S.coins + ' €';
  show('over');
}

function hit(cell, r, c) {
  const d = Math.min(cell.hp, 1 + lvl('power'));
  G.score += d; $('score').textContent = G.score;
  cell.hp -= d;
  if (cell.hp <= 0) { G.cells[r][c] = null; G.destroyed++; sfx.break(); } else sfx.hit();
}

function stepBall(b, dt) {
  b.x += b.vx * dt; b.y += b.vy * dt;
  if (b.x < R) { b.x = R; b.vx = Math.abs(b.vx); } else if (b.x > COLS - R) { b.x = COLS - R; b.vx = -Math.abs(b.vx); }
  if (b.y < R) { b.y = R; b.vy = Math.abs(b.vy); }
  const c0 = Math.max(0, Math.floor(b.x - R - PR)), c1 = Math.min(COLS - 1, Math.floor(b.x + R + PR));
  const r0 = Math.max(0, Math.floor(b.y - R - PR)), r1 = Math.min(ROWS, Math.floor(b.y + R + PR));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const cell = G.cells[r][c]; if (!cell) continue;
    if (cell.t === 'p') {
      const dx = b.x - (c + .5), dy = b.y - (r + .5);
      if (dx * dx + dy * dy < (R + PR) * (R + PR)) { G.cells[r][c] = null; G.gain++; sfx.pick(); }
      continue;
    }
    const nx = clamp(b.x, c, c + 1), ny = clamp(b.y, r, r + 1);
    const dx = b.x - nx, dy = b.y - ny, d2 = dx * dx + dy * dy;
    if (d2 < R * R) {
      const d = Math.sqrt(d2);
      const ux = d < 1e-6 ? 0 : dx / d, uy = d < 1e-6 ? -1 : dy / d;
      const dot = b.vx * ux + b.vy * uy;
      if (dot < 0) { b.vx -= 2 * dot * ux; b.vy -= 2 * dot * uy; }
      b.x += ux * (R - d); b.y += uy * (R - d);
      hit(cell, r, c);
    }
  }
  // evitar trayectorias casi horizontales infinitas
  const sp = Math.hypot(b.vx, b.vy), minVy = sp * 0.12;
  if (Math.abs(b.vy) < minVy) { b.vy = (b.vy < 0 ? -1 : 1) * minVy; const k = Math.sqrt(sp * sp - b.vy * b.vy); b.vx = (b.vx < 0 ? -1 : 1) * k; }
}

function simulate(dt) {
  G.turnT += dt;
  const speed = BASE_SPEED * (1 + 0.08 * lvl('speed'));
  if (G.queue > 0) {
    G.fireT -= dt;
    while (G.queue > 0 && G.fireT <= 0) {
      G.flying.push({ x: G.lx, y: ROWS - R, vx: G.dir.x * speed, vy: G.dir.y * speed });
      G.queue--; G.fireT += FIRE_GAP;
    }
  }
  const pull = G.turnT > 25 ? (G.turnT - 25) * 0.6 : 0; // si se atasca, la gravedad las baja
  const left = [];
  for (const b of G.flying) {
    if (pull) b.vy += pull * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * dt / 0.09));
    let landed = false;
    for (let i = 0; i < steps && !landed; i++) {
      stepBall(b, dt / steps);
      if (b.vy > 0 && b.y >= ROWS - R) {
        landed = true;
        if (G.nextLx == null) G.nextLx = clamp(b.x, R, COLS - R);
      }
    }
    if (!landed) left.push(b);
  }
  G.flying = left;
  if (G.queue === 0 && G.flying.length === 0) endTurn();
}

// ===== Render =====
// Número centrado de verdad: se mide la caja real de los dígitos con una fuente grande
const mctx = document.createElement('canvas').getContext('2d'), numCache = {};
const FONT = 'Outfit, -apple-system, system-ui, sans-serif';
function numMetrics(t) {
  if (numCache[t]) return numCache[t];
  mctx.font = '400 100px ' + FONT;
  const m = mctx.measureText(t);
  return numCache[t] = { l: m.actualBoundingBoxLeft, r: m.actualBoundingBoxRight, a: mctx.measureText('0').actualBoundingBoxAscent };
}
function drawNum(n, cx, cy) {
  const t = String(n), size = t.length >= 3 ? 0.38 : 0.5, k = size / 100, m = numMetrics(t);
  ctx.font = '400 ' + size + 'px ' + FONT;
  ctx.fillText(t, cx - (m.r - m.l) * k / 2, cy + m.a * k / 2);
}
const cv = $('cv'), ctx = cv.getContext('2d');
let W = 0, H = 0, cell = 1, ox = 0, oy = 0, dpr = 1;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = W * dpr; cv.height = H * dpr;
  const hud = $('hud').offsetHeight, safeB = parseFloat(getComputedStyle($('probe')).paddingBottom) || 0;
  const availH = H - hud - safeB - 28;
  cell = Math.min(W / COLS, availH / (ROWS + BELOW));   // +1: fila libre bajo la línea de lanzamiento
  ox = (W - COLS * cell) / 2; oy = hud;   // campo pegado arriba; lo que sobra queda abajo para el dedo
}

function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!G) return;
  ctx.save(); ctx.translate(ox, oy); ctx.scale(cell, cell);
  // líneas
  ctx.strokeStyle = '#1c1c1c'; ctx.lineWidth = 1 / cell;
  ctx.beginPath(); ctx.moveTo(-ox / cell, 0); ctx.lineTo((W - ox) / cell, 0);
  ctx.moveTo(-ox / cell, ROWS); ctx.lineTo((W - ox) / cell, ROWS); ctx.stroke();
  // bloques y pickups
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.font = '400 0.5px Outfit, -apple-system, system-ui, sans-serif';
  for (let r = 0; r <= ROWS; r++) for (let c = 0; c < COLS; c++) {
    const k = G.cells[r][c]; if (!k) continue;
    if (k.t === 'p') {
      ctx.strokeStyle = '#c8c8c8'; ctx.lineWidth = 0.035; ctx.beginPath(); ctx.arc(c + .5, r + .5, PR * 0.85, 0, 7); ctx.stroke();
      ctx.fillStyle = '#c8c8c8'; ctx.beginPath(); ctx.arc(c + .5, r + .5, 0.05, 0, 7); ctx.fill();
      continue;
    }
    if (k.a < 1) k.a = Math.min(1, k.a + frameDt * 2.5);
    ctx.globalAlpha = 0.25 + 0.75 * k.a;
    ctx.strokeStyle = '#e04a2a'; ctx.lineWidth = 0.085;
    const m = 0.085; ctx.strokeRect(c + m, r + m, 1 - 2 * m, 1 - 2 * m);
    ctx.fillStyle = '#d6d6d6'; drawNum(k.hp, c + .5, r + .5);
    ctx.globalAlpha = 1;
  }
  // apuntado
  if (state === 'aim' && aim) {
    let x = G.lx, y = ROWS - R, vx = Math.cos(aim.ang), vy = -Math.sin(aim.ang), len = 0;
    const maxLen = 0.9 + aim.pull * 1.4;   // más tirón = flecha más larga
    ctx.strokeStyle = '#9a9a9a'; ctx.lineWidth = 0.07; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x, y);
    while (len < maxLen) {
      x += vx * 0.05; y += vy * 0.05; len += 0.05;
      if (x < R || x > COLS - R) vx = -vx;
      if (y < R) vy = -vy;
      const cc = Math.floor(x), rr = Math.floor(y);
      if (rr >= 0 && rr <= ROWS && cc >= 0 && cc < COLS && G.cells[rr][cc] && G.cells[rr][cc].t === 'b') break;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // bolas
  ctx.fillStyle = '#c8c8c8';
  if (state === 'shoot') for (const b of G.flying) { ctx.beginPath(); ctx.arc(b.x, b.y, R, 0, 7); ctx.fill(); }
  const showLauncher = state !== 'shoot' || G.queue > 0 || G.nextLx != null;
  const lx = state === 'shoot' && G.nextLx != null ? G.nextLx : G.lx;
  if (showLauncher) { ctx.beginPath(); ctx.arc(lx, ROWS - R, R, 0, 7); ctx.fill(); }
  // contador de bolas
  const cnt = state === 'shoot' ? G.queue : G.balls;
  ctx.font = '400 0.3px Outfit, -apple-system, system-ui, sans-serif'; ctx.fillStyle = '#d0d0d0';
  const left = lx > 0.9; ctx.textAlign = left ? 'right' : 'left';
  if (cnt > 0) ctx.fillText(cnt, lx + (left ? -0.26 : 0.26), ROWS - R - 0.02);
  if (G.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${G.flash * 0.25})`; ctx.fillRect(-1, -1, COLS + 2, ROWS + 2); }
  ctx.restore();
  if (state === 'aim' && !sling && G.round <= 4) {
    ctx.fillStyle = '#555'; ctx.font = '400 14px -apple-system, system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('Arrastra hacia abajo y suelta', W / 2, oy + (ROWS + 1.1) * cell);
  }
}

// ===== Bucle =====
let last = performance.now(), acc = 0, frameDt = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; frameDt = dt;
  if (G && G.flash > 0) G.flash = Math.max(0, G.flash - dt * 2);
  if (state === 'shoot') {
    acc += dt;
    const step = 1 / 60, n = ff ? 3 : 1;
    while (acc >= step && state === 'shoot') { for (let i = 0; i < n && state === 'shoot'; i++) simulate(step); acc -= step; }
  }
  draw();
  requestAnimationFrame(frame);
}

// ===== Entrada =====
let dragging = false, sling = null;
function angFrom(sx, sy, cx, cy) {
  // tirachinas: tiras hacia abajo/atrás y la bola sale en sentido contrario
  const dx = sx - cx, dy = cy - sy, len = Math.hypot(dx, dy) / cell;
  if (len < 0.45 || dy <= 0) return null;
  return clamp(Math.atan2(dy, dx), 0.14, Math.PI - 0.14);
}
cv.addEventListener('pointerdown', e => {
  unlockAudio();
  if (state === 'shoot') { ff = true; return; }
  if (state !== 'aim') return;
  if (e.clientY < oy + ROWS * cell * 0.45) return;      // solo se apunta en la parte de abajo
  dragging = true; cv.setPointerCapture(e.pointerId);
  sling = { sx: e.clientX, sy: e.clientY, cx: e.clientX, cy: e.clientY }; aim = null;
});
cv.addEventListener('pointermove', e => {
  if (!dragging || state !== 'aim') return;
  sling.cx = e.clientX; sling.cy = e.clientY;
  const a = angFrom(sling.sx, sling.sy, sling.cx, sling.cy);
  aim = a == null ? null : { ang: a, pull: Math.min(4, Math.hypot(sling.cx - sling.sx, sling.cy - sling.sy) / cell) };
});
function release() { if (!dragging) return; dragging = false; const a = aim; aim = null; sling = null; if (state === 'aim' && a) fire(a.ang); }
cv.addEventListener('pointerup', release);
cv.addEventListener('pointercancel', () => { dragging = false; aim = null; sling = null; });
document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault());

// ===== Pantallas =====
function show(name) {
  for (const id of ['menu', 'over', 'shop', 'pause']) $(id).hidden = id !== name;
  if (name === 'menu') refreshMenu();
  if (name === 'shop') renderShop();
}
function hideAll() { show(null); }
function refreshMenu() {
  $('menuBest').textContent = 'Récord: ' + S.best;
  $('menuCoins').textContent = '· ' + S.coins + ' €';
  $('btnContinue').hidden = !S.run;
}
function renderShop() {
  $('shopCoins').innerHTML = '<span>Dinero</span><b>' + S.coins + ' €</b>';
  const list = $('shopList'); list.innerHTML = '';
  for (const u of UPGRADES) {
    const l = lvl(u.id), maxed = l >= u.max, cost = u.cost(l);
    const el = document.createElement('div'); el.className = 'up';
    el.innerHTML = '<div class="info"><div class="name">' + u.name + '</div><div class="desc">' + u.desc + '</div><div class="lvl">Nivel ' + l + ' / ' + u.max + '</div></div>';
    const b = document.createElement('button');
    b.textContent = maxed ? 'MAX' : cost + ' €'; b.disabled = maxed || S.coins < cost;
    b.onclick = () => { if (S.coins >= cost && !maxed) { S.coins -= cost; S.up[u.id] = l + 1; save(); renderShop(); beep(660, 0.1, 'triangle', 0.06); } };
    el.appendChild(b); list.appendChild(el);
  }
}
function startNew() { unlockAudio(); newGame(); snap(); $('score').textContent = 0; state = 'aim'; hideAll(); }
$('btnPlay').onclick = startNew;
$('btnAgain').onclick = startNew;
$('btnContinue').onclick = () => { unlockAudio(); G = JSON.parse(JSON.stringify(S.run)); G.flying = []; G.queue = 0; G.score = G.score || 0; $('score').textContent = G.score; state = 'aim'; hideAll(); };
$('btnShopMenu').onclick = () => { shopFrom = 'menu'; state = 'shop'; show('shop'); };
$('btnShopOver').onclick = () => { shopFrom = 'over'; state = 'shop'; show('shop'); };
$('btnShopBack').onclick = () => { state = shopFrom === 'over' ? 'over' : 'menu'; show(shopFrom === 'over' ? 'over' : 'menu'); };
$('btnPause').onclick = () => { if (state === 'aim' || state === 'shoot') { prevState = state; state = 'pause'; show('pause'); } };
let prevState = 'aim';
$('btnResume').onclick = () => { state = prevState; hideAll(); };
$('btnQuit').onclick = () => {
  // se conserva la partida guardada al inicio del turno (S.run)
  state = 'menu';
  $('ffhint').classList.remove('on'); G = null; show('menu');
};
function updateSoundIcon() {
  $('btnSoundP').textContent = 'Sonido: ' + (S.sound ? 'sí' : 'no');
  $('btnSound').innerHTML = S.sound
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="#8a8a8a" stroke-width="2" stroke-linecap="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="#8a8a8a"/><path d="M16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="#8a8a8a" stroke-width="2" stroke-linecap="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="#8a8a8a"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
}
function toggleSound() { S.sound = !S.sound; save(); updateSoundIcon(); unlockAudio(); }
$('btnSound').onclick = toggleSound;
$('btnSoundP').onclick = toggleSound;
$('btnEnd').onclick = () => armed($('btnEnd'), 'Terminar partida', () => gameOver());
$('btnReset').onclick = () => armed($('btnReset'), 'Reiniciar mejoras', () => {
  S.up = {}; S.coins = 0; save(); renderShop(); beep(200, 0.3, 'sawtooth', 0.05);
});
// botón de dos toques: el primero pide confirmar
function armed(btn, label, fn) {
  if (btn.dataset.arm) { clearTimeout(+btn.dataset.arm); delete btn.dataset.arm; btn.classList.remove('arm'); btn.textContent = label; return fn(); }
  btn.classList.add('arm'); btn.textContent = '¿Seguro? Toca otra vez';
  btn.dataset.arm = setTimeout(() => { delete btn.dataset.arm; btn.classList.remove('arm'); btn.textContent = label; }, 4000);
}

// ===== Arranque =====
window.addEventListener('resize', resize);
resize(); updateSoundIcon(); show('menu');
if (document.fonts) document.fonts.load('400 20px Outfit').then(() => { for (const k in numCache) delete numCache[k]; });
requestAnimationFrame(frame);
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const had = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded && state === 'menu') { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
