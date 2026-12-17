'use strict';
// ===== Config =====
const COLS = 7, ROWS = 9;       // rejilla (unidades de mundo: 1 celda = 1)
const R = 0.13, PR = 0.2;       // radio bola, radio pickup
const BELOW = 2.0;              // alto (en celdas) de la zona libre bajo la línea de lanzamiento
const BASE_SPEED = 13;          // celdas/seg
const FIRE_GAP = 0.07;          // seg entre bolas
const SAVE_KEY = 'bloques-save-v1';

// Mejoras (precios en céntimos). level = S.up[id]
const UPGRADES = [
  { id: 'balls',  name: 'Bolas iniciales', desc: '+1 bola al empezar cada partida',          max: 15, cost: l => Math.round(300 * Math.pow(1.7, l)) },
  { id: 'power',  name: 'Daño',            desc: '+1 de daño por golpe',                     max: 6,  cost: l => Math.round(800 * Math.pow(2.4, l)) },
  { id: 'speed',  name: 'Velocidad',       desc: 'Bolas un 8% más rápidas',                  max: 5,  cost: l => Math.round(200 * Math.pow(1.8, l)) },
  { id: 'pickup', name: 'Bolas extra',     desc: '+10% de prob. de una bola más cada ronda', max: 8,  cost: l => Math.round(500 * Math.pow(1.7, l)) },
  { id: 'coins',  name: 'Premio extra',    desc: '+5% al premio de cada victoria',           max: 10, cost: l => Math.round(500 * Math.pow(1.8, l)) },
  { id: 'rescue', name: 'Rescate',         desc: 'Al perder, borra las 3 filas de abajo (1 uso por nivel)', max: 3, cost: l => Math.round(1500 * Math.pow(2.6, l)) },
];

// Mesas: entrada en céntimos. Premio = 1,8 × entrada (la gratis paga 0,50 €)
const TABLE_ENTRIES = [0, 10, 25, 50, 100, 200, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000,
  1000000, 2500000, 5000000, 10000000, 25000000, 50000000, 100000000];
const TABLES = TABLE_ENTRIES.map((e, i) => ({ i, entry: e, prize: e === 0 ? 50 : Math.round(e * 1.8) }));
const tier = e => e === 0 ? 'Gratis' : e < 100 ? 'Céntimos' : e < 10000 ? 'Bronce' : e < 1000000 ? 'Plata' : e < 100000000 ? 'Oro' : 'Diamante';

// Ajustes
const BOT_LEVELS = { easy: 'Fácil', normal: 'Normal', hard: 'Difícil' };
const COLORS_BLOCK = ['#e04a2a', '#e8b031', '#3fb37f', '#3a86ff', '#9b5de5', '#f15bb5', '#e6e6e6'];
const COLORS_BALL = ['#c8c8c8', '#ffffff', '#ffd166', '#4cc9f0', '#ff6b6b'];
const COLORS_BG = ['#000000', '#0b0b10', '#0c141c', '#16100c'];

// ===== Guardado =====
const $ = id => document.getElementById(id);
const defSet = () => ({ bot: 'easy', block: '#e04a2a', ball: '#c8c8c8', bg: '#000000', speed: 1, guide: 1 });
const defSave = () => ({ cents: 0, best: 0, sound: true, up: {}, run: null, set: defSet() });
let S = (() => {
  let o = null; try { o = JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) {}
  const s = Object.assign(defSave(), o || {});
  s.set = Object.assign(defSet(), s.set || {});
  if (o && o.cents == null && o.coins != null) s.cents = Math.max(0, Math.round(o.coins)) * 100; // antes: euros enteros
  delete s.coins;
  if (s.run && !s.run.mode) s.run = null;   // partidas de versiones viejas
  return s;
})();
const save = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch (e) {} };

let G = null;            // partida en pantalla
let SIM = false;         // true mientras se simula al bot (sin sonido ni pantalla)
const lvl = id => (G && G.isBot) ? 0 : (S.up[id] || 0);

const fmtN = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
function fmt(c) {
  c = Math.max(0, Math.round(c));
  const e = Math.floor(c / 100), ct = c % 100;
  return fmtN(e) + (ct ? ',' + String(ct).padStart(2, '0') : '') + ' €';
}

// ===== Sonido =====
let ac = null;
function unlockAudio() { if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} } if (ac && ac.state === 'suspended') ac.resume(); }
function beep(freq, dur, type, vol, delay) {
  if (SIM || !S.sound || !ac) return;
  const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + (delay || 0);
  o.type = type || 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(vol || 0.05, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur);
}
let lastHitSfx = 0;
const sfx = {
  hit() { const n = performance.now(); if (n - lastHitSfx > 35) { lastHitSfx = n; beep(300 + Math.random() * 120, 0.06, 'square', 0.025); } },
  break() { beep(520, 0.12, 'triangle', 0.06); },
  over() { beep(140, 0.5, 'sawtooth', 0.07); },
  win() { beep(660, 0.12, 'triangle', 0.07); beep(880, 0.12, 'triangle', 0.07, 0.12); beep(1320, 0.25, 'triangle', 0.07, 0.24); },
};

// ===== Azar con semilla (mismo tablero para ti y para el bot) =====
function rndOf(g, k) {
  let a = g[k] = (g[k] + 0x6D2B79F5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rand = k => rndOf(G, k);
const newSeed = () => (Math.random() * 4294967296) | 0;

// ===== Partida =====
let state = 'menu';      // menu | tables | aim | shoot | over | shop | pause | settings | waiting
let aim = null;
let ff = false;
let slide = 0;            // 1 → 0: desplazamiento de la bajada de filas
let shopFrom = 'menu';

const hpBase = r => 0.7 * r * (1 + r / 100);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const emptyRow = () => new Array(COLS).fill(null);

function makeGame(o) {
  const g = {
    mode: o.mode, table: o.table == null ? -1 : o.table, seed: o.seed,
    rs: o.seed, rg: o.seed ^ 0x9e3779b9, rb: o.seed ^ 0x85ebca6b,
    isBot: !!o.isBot, botLevel: o.botLevel || null, rivalLevel: o.rivalLevel || null,
    round: 1, score: 0, balls: 1 + (o.isBot ? 0 : (S.up.balls || 0)),
    cells: Array.from({ length: ROWS + 1 }, emptyRow),
    lx: COLS / 2, nextLx: null, gain: 0, destroyed: 0, rescues: o.isBot ? 0 : (S.up.rescue || 0),
    queue: 0, fireT: 0, flying: [], turnT: 0, flash: 0, bot: null,
  };
  const prev = G; G = g;
  for (let i = 0; i < 2; i++) { shiftDown(); spawnRow(true); }
  G = prev;
  return g;
}

function spawnRow(first) {
  const row = G.cells[1];   // fila 0 siempre libre: hueco para que reboten las bolas
  const base = hpBase(G.round);
  let nb = 0;
  for (let c = 0; c < COLS; c++) {
    if (rand('rs') < 0.45) { row[c] = { t: 'b', hp: Math.max(1, Math.round(base * (0.75 + rand('rs') * 0.75))), a: first ? 1 : 0 }; nb++; }
  }
  if (nb === 0) row[Math.floor(rand('rs') * COLS)] = { t: 'b', hp: Math.max(1, Math.round(base)), a: first ? 1 : 0 };
  if (row.every(c => c)) row[Math.floor(rand('rs') * COLS)] = null;   // nunca una fila llena
}

function shiftDown() { G.cells.unshift(emptyRow()); G.cells.pop(); }
const overflowed = () => G.cells[ROWS].some(c => c && c.t === 'b');

// ===== Turno =====
function fire(ang) {
  G.queue = G.balls; G.fireT = 0; G.flying = []; G.nextLx = null; G.gain = 0; G.turnT = 0;
  G.dir = { x: Math.cos(ang), y: -Math.sin(ang) };
  state = 'shoot'; ff = false;
  if (!SIM) $('ffhint').classList.add('on');
}

function endTurn() {
  if (!SIM) $('ffhint').classList.remove('on');
  G.round++;
  const two = rand('rg') < 0.5, extra = rand('rg') < 0.1 * lvl('pickup');
  G.balls += 1 + ((G.isBot && G.botLevel === 'easy') ? 0 : (two ? 1 : 0)) + (extra ? 1 : 0);   // 1 o 2 bolas por ronda
  G.gain = 0;
  if (G.nextLx != null) G.lx = G.nextLx;
  shiftDown(); spawnRow();
  if (!SIM) slide = 1;   // animación: las filas bajan deslizándose
  if (overflowed()) {
    if (G.rescues > 0) {
      G.rescues--;
      for (let r = ROWS - 2; r <= ROWS; r++) for (let c = 0; c < COLS; c++) if (G.cells[r][c] && G.cells[r][c].t === 'b') { G.cells[r][c] = null; G.destroyed++; }
      G.flash = 1; sfx.break();
    }
    if (overflowed()) return endGame();
  }
  state = 'aim';
  if (!SIM) { $('score').textContent = fmtN(G.score); snap(); }
}
function snap() { S.run = JSON.parse(JSON.stringify(G)); S.run.flying = []; S.run.queue = 0; save(); }

function endGame() {
  state = 'over';
  if (SIM) { G.dead = true; return; }
  sfx.over(); $('ffhint').classList.remove('on');
  S.best = Math.max(S.best, G.score);
  if (G.mode === 'match') {
    G.finished = true; snap();
    if (G.bot && G.bot.done) resolveMatch();
    else { state = 'waiting'; $('wScore').textContent = fmtN(G.score); show('waiting'); }
  } else { S.run = null; save(); showResult('practice', 0); }
}

function resolveMatch(forfeit) {
  if (!G || G.resolved) return;
  G.resolved = true;
  $('ffhint').classList.remove('on');
  const t = TABLES[G.table], me = G.score, bot = G.bot ? G.bot.score : 0;
  const res = forfeit ? 'lose' : me > bot ? 'win' : me === bot ? 'tie' : 'lose';
  let gain = 0;
  if (res === 'win') { gain = Math.round(t.prize * (1 + 0.05 * lvl('coins'))); S.cents += gain; sfx.win(); }
  else if (res === 'tie') { gain = t.entry; S.cents += gain; }
  else sfx.over();
  S.best = Math.max(S.best, me); S.run = null; save();
  if (botJob && botJob.seed === G.seed) botJob = null;
  state = 'over'; showResult(res, gain);
}

function hit(cell, r, c) {
  const d = Math.min(cell.hp, 1 + lvl('power'));
  G.score += d; cell.hp -= d;
  if (!SIM) $('score').textContent = fmtN(G.score);
  if (cell.hp <= 0) { G.cells[r][c] = null; G.destroyed++; sfx.break(); } else sfx.hit();
}

function stepBall(b, dt) {
  b.x += b.vx * dt; b.y += b.vy * dt;
  if (b.x < R) { b.x = R; b.vx = Math.abs(b.vx); } else if (b.x > COLS - R) { b.x = COLS - R; b.vx = -Math.abs(b.vx); }
  if (b.y < R) { b.y = R; b.vy = Math.abs(b.vy); }
  const c0 = Math.max(0, Math.floor(b.x - R)), c1 = Math.min(COLS - 1, Math.floor(b.x + R));
  const r0 = Math.max(0, Math.floor(b.y - R)), r1 = Math.min(ROWS, Math.floor(b.y + R));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const cell = G.cells[r][c]; if (!cell || cell.t !== 'b') continue;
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

// ===== Bot rival =====
// Juega el mismo tablero (misma semilla) en segundo plano. Fácil: apunta al azar y gana 1 bola por ronda.
// Normal: al azar, 1 o 2 bolas como tú. Difícil: prueba 6 tiros y se queda con el mejor.
let botJob = null;
function startBot(seed, level) { botJob = { seed, g: makeGame({ mode: 'bot', seed, isBot: true, botLevel: level }) }; }
function withGame(g, fn) {
  const pG = G, pS = state, pF = ff, pSim = SIM;
  G = g; state = 'aim'; SIM = true;
  try { return fn(); } finally { G = pG; state = pS; ff = pF; SIM = pSim; }
}
function runTurn(g, ang, dt) {
  withGame(g, () => { fire(ang); let n = 0; while (state === 'shoot' && n++ < 40000) simulate(dt); if (state === 'over') g.dead = true; });
}
function chooseAngle(g) {
  const lo = 0.3, hi = Math.PI - 0.3;
  if (g.botLevel !== 'hard') return lo + rndOf(g, 'rb') * (hi - lo);
  let best = lo, bestV = -1e12;
  for (let i = 0; i < 6; i++) {
    const a = lo + rndOf(g, 'rb') * (hi - lo), cl = JSON.parse(JSON.stringify(g));
    runTurn(cl, a, 1 / 20);
    let low = 0; for (let r = ROWS; r >= 0; r--) if (cl.cells[r].some(c => c && c.t === 'b')) { low = r; break; }
    const v = (cl.score - g.score) - (cl.dead ? 1e9 : 0) - low * low * 2;
    if (v > bestV) { bestV = v; best = a; }
  }
  return best;
}
function botTick(ms) {
  if (!botJob) return;
  const t0 = performance.now(), g = botJob.g;
  while (performance.now() - t0 < ms) {
    if (g.dead || g.round > 500) return finishBot();
    runTurn(g, chooseAngle(g), 1 / 30);
  }
}
function finishBot() {
  const res = { score: botJob.g.score, done: true }, seed = botJob.seed;
  botJob = null;
  if (S.run && S.run.seed === seed) { S.run.bot = res; save(); }
  if (G && G.mode === 'match' && G.seed === seed) {
    G.bot = res; updateRival();
    if (state === 'waiting') resolveMatch();
  }
}
function updateRival() {
  $('rival').textContent = !G || G.mode !== 'match' ? '' :
    (G.bot && G.bot.done ? 'Rival ' + fmtN(G.bot.score) : 'Rival jugando…');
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
  cell = Math.min(W / COLS, availH / (ROWS + BELOW));
  ox = (W - COLS * cell) / 2; oy = hud;   // campo pegado arriba; lo que sobra queda abajo para el dedo
}

function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = S.set.bg; ctx.fillRect(0, 0, W, H);
  if (!G) return;
  ctx.save(); ctx.translate(ox, oy); ctx.scale(cell, cell);
  ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.lineWidth = 1 / cell;
  ctx.beginPath(); ctx.moveTo(-ox / cell, 0); ctx.lineTo((W - ox) / cell, 0);
  ctx.moveTo(-ox / cell, ROWS); ctx.lineTo((W - ox) / cell, ROWS); ctx.stroke();
  // bloques (bajan deslizándose: easeOut cúbico)
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  const off = slide * slide * slide;
  ctx.save(); ctx.translate(0, -off);
  for (let r = 0; r <= ROWS; r++) for (let c = 0; c < COLS; c++) {
    const k = G.cells[r][c]; if (!k || k.t !== 'b') continue;
    if (k.a < 1) k.a = Math.min(1, k.a + frameDt * 2.5);
    ctx.globalAlpha = 0.25 + 0.75 * k.a;
    ctx.strokeStyle = S.set.block; ctx.lineWidth = 0.085;
    const m = 0.085; ctx.strokeRect(c + m, r + m, 1 - 2 * m, 1 - 2 * m);
    ctx.fillStyle = '#d6d6d6'; drawNum(k.hp, c + .5, r + .5);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  // apuntado
  if (state === 'aim' && aim) {
    let x = G.lx, y = ROWS - R, vx = Math.cos(aim.ang), vy = -Math.sin(aim.ang), len = 0;
    const maxLen = (0.9 + aim.pull * 1.4) * S.set.guide;   // más tirón = flecha más larga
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
  ctx.fillStyle = S.set.ball;
  if (state === 'shoot') for (const b of G.flying) { ctx.beginPath(); ctx.arc(b.x, b.y, R, 0, 7); ctx.fill(); }
  const showLauncher = state !== 'shoot' || G.queue > 0 || G.nextLx != null;
  const lx = state === 'shoot' && G.nextLx != null ? G.nextLx : G.lx;
  if (showLauncher) { ctx.beginPath(); ctx.arc(lx, ROWS - R, R, 0, 7); ctx.fill(); }
  // contador de bolas
  const cnt = state === 'shoot' ? G.queue : G.balls;
  ctx.font = '400 0.3px ' + FONT; ctx.fillStyle = '#d0d0d0';
  const left = lx > 0.9; ctx.textAlign = left ? 'right' : 'left';
  if (cnt > 0) ctx.fillText(cnt, lx + (left ? -0.26 : 0.26), ROWS - R - 0.02);
  if (G.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${G.flash * 0.25})`; ctx.fillRect(-1, -1, COLS + 2, ROWS + 2); }
  ctx.restore();
  if (state === 'aim' && !sling && G.round <= 4) {
    ctx.fillStyle = '#555'; ctx.font = '400 14px ' + FONT; ctx.textAlign = 'center';
    ctx.fillText('Arrastra hacia abajo y suelta', W / 2, oy + (ROWS + 1.1) * cell);
  }
}

// ===== Bucle =====
let last = performance.now(), acc = 0, frameDt = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; frameDt = dt;
  if (G && G.flash > 0) G.flash = Math.max(0, G.flash - dt * 2);
  if (slide > 0) slide = Math.max(0, slide - dt / 0.3);
  if (state === 'shoot') {
    acc += dt * S.set.speed;
    const step = 1 / 60, n = ff ? 3 : 1;
    while (acc >= step && state === 'shoot') { for (let i = 0; i < n && state === 'shoot'; i++) simulate(step); acc -= step; }
  } else acc = 0;
  // el bot calcula mientras no hay bolas en vuelo (así no da tirones)
  if (botJob && state !== 'shoot') botTick(state === 'waiting' ? 30 : 8);
  // victoria anticipada: ya superas la puntuación final del rival
  if (G && G.mode === 'match' && !G.finished && G.bot && G.bot.done && (state === 'aim' || state === 'shoot') && G.score > G.bot.score) resolveMatch();
  draw();
  requestAnimationFrame(frame);
}

// ===== Entrada (tirachinas) =====
let dragging = false, sling = null;
function angFrom(sx, sy, cx, cy) {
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
document.addEventListener('touchmove', e => { if (!e.target.closest('.scroll')) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault());

// ===== Pantallas =====
const SCREENS = ['menu', 'tables', 'over', 'shop', 'pause', 'settings', 'waiting'];
function show(name) {
  for (const id of SCREENS) $(id).hidden = id !== name;
  if (name === 'menu') refreshMenu();
  if (name === 'tables') renderTables();
  if (name === 'shop') renderShop();
  if (name === 'settings') renderSettings();
}
function hideAll() { show(null); }
function refreshMenu() {
  $('menuMoney').textContent = fmt(S.cents);
  $('menuBest').textContent = 'Récord: ' + fmtN(S.best);
  $('btnContinue').hidden = !S.run;
  if (S.run) $('btnContinue').textContent = S.run.mode === 'match'
    ? 'Continuar · ' + (TABLES[S.run.table].entry ? 'mesa ' + fmt(TABLES[S.run.table].entry) : 'mesa gratis')
    : 'Continuar práctica';
}
function renderTables() {
  $('tablesMoney').innerHTML = '<span>Dinero</span><b>' + fmt(S.cents) + '</b>';
  $('tablesRival').textContent = 'Rival: ' + BOT_LEVELS[S.set.bot] + ' · se cambia en Ajustes';
  const L = $('tablesList'); L.innerHTML = '';
  let lastTier = '';
  for (const t of TABLES) {
    const tr = tier(t.entry);
    if (tr !== lastTier) { const h = document.createElement('div'); h.className = 'tier'; h.textContent = tr; L.appendChild(h); lastTier = tr; }
    const el = document.createElement('div'); el.className = 'up';
    el.innerHTML = '<div class="info"><div class="name">' + (t.entry ? 'Entrada ' + fmt(t.entry) : 'Entrada gratis') +
      '</div><div class="desc">Premio ' + fmt(t.prize) + '</div></div>';
    const b = document.createElement('button');
    b.textContent = 'Jugar'; b.disabled = S.cents < t.entry;
    b.onclick = () => startMatch(t.i);
    el.appendChild(b); L.appendChild(el);
  }
}
function renderShop() {
  $('shopCoins').innerHTML = '<span>Dinero</span><b>' + fmt(S.cents) + '</b>';
  const list = $('shopList'); list.innerHTML = '';
  for (const u of UPGRADES) {
    const l = lvl(u.id), maxed = l >= u.max, cost = u.cost(l);
    const el = document.createElement('div'); el.className = 'up';
    el.innerHTML = '<div class="info"><div class="name">' + u.name + '</div><div class="desc">' + u.desc + '</div><div class="lvl">Nivel ' + l + ' / ' + u.max + '</div></div>';
    const b = document.createElement('button');
    b.textContent = maxed ? 'MAX' : fmt(cost); b.disabled = maxed || S.cents < cost;
    b.onclick = () => { if (S.cents >= cost && !maxed) { S.cents -= cost; S.up[u.id] = l + 1; save(); renderShop(); beep(660, 0.1, 'triangle', 0.06); } };
    el.appendChild(b); list.appendChild(el);
  }
}

// Ajustes
function setRow(label, inner) {
  const d = document.createElement('div'); d.className = 'set';
  d.innerHTML = '<div class="lab">' + label + '</div>'; d.appendChild(inner); return d;
}
function seg(label, opts, cur, pick) {
  const box = document.createElement('div'); box.className = 'segs';
  for (const [v, txt] of opts) {
    const b = document.createElement('button'); b.textContent = txt; if (v === cur) b.className = 'on';
    b.onclick = () => { pick(v); save(); renderSettings(); };
    box.appendChild(b);
  }
  return setRow(label, box);
}
function swatches(label, list, cur, pick) {
  const box = document.createElement('div'); box.className = 'sw';
  for (const col of list) {
    const b = document.createElement('button'); b.style.background = col; b.setAttribute('aria-label', col);
    if (col === cur) b.className = 'on';
    b.onclick = () => { pick(col); save(); renderSettings(); };
    box.appendChild(b);
  }
  return setRow(label, box);
}
function renderSettings() {
  const L = $('setList'); L.innerHTML = '';
  L.appendChild(seg('Dificultad del rival', Object.entries(BOT_LEVELS), S.set.bot, v => S.set.bot = v));
  L.appendChild(swatches('Color de los bloques', COLORS_BLOCK, S.set.block, v => S.set.block = v));
  L.appendChild(swatches('Color de las bolas', COLORS_BALL, S.set.ball, v => S.set.ball = v));
  L.appendChild(swatches('Fondo', COLORS_BG, S.set.bg, v => { S.set.bg = v; applyBg(); }));
  L.appendChild(seg('Velocidad del juego', [[1, 'Normal'], [1.5, 'Rápida'], [2, 'Muy rápida']], S.set.speed, v => S.set.speed = v));
  L.appendChild(seg('Línea de apuntado', [[1, 'Normal'], [1.8, 'Larga']], S.set.guide, v => S.set.guide = v));
  L.appendChild(seg('Sonido', [[true, 'Sí'], [false, 'No']], S.sound, v => { S.sound = v; updateSoundIcon(); }));
}
function applyBg() { document.body.style.background = S.set.bg; }

function showResult(kind, gain) {
  const isMatch = kind !== 'practice';
  lastTable = isMatch ? G.table : null;
  $('oTitle').textContent = { win: '¡Has ganado!', lose: 'Has perdido', tie: 'Empate', practice: 'Fin de la práctica' }[kind];
  $('oTitle').className = kind;
  $('oScore').textContent = fmtN(G.score);
  $('oRivalRow').hidden = !isMatch;
  $('oRival').textContent = G.bot && G.bot.done ? fmtN(G.bot.score) : '—';
  $('oBest').textContent = fmtN(S.best);
  $('oPrizeRow').hidden = !isMatch;
  $('oPrizeLab').textContent = kind === 'tie' ? 'Te devuelven' : 'Premio';
  $('oPrize').textContent = gain ? '+' + fmt(gain) : fmt(0);
  $('oMoney').textContent = fmt(S.cents);
  const again = $('btnAgain');
  if (lastTable != null) {
    const t = TABLES[lastTable];
    again.textContent = 'Otra vez · ' + (t.entry ? fmt(t.entry) : 'gratis');
    again.disabled = S.cents < t.entry;
  } else { again.textContent = 'Otra vez'; again.disabled = false; }
  show('over');
}
let lastTable = null;

function beginPlay() { snap(); $('score').textContent = '0'; updateRival(); state = 'aim'; hideAll(); }
function startMatch(i) {
  const t = TABLES[i]; if (S.cents < t.entry) return;
  unlockAudio();
  S.cents -= t.entry;
  const seed = newSeed();
  G = makeGame({ mode: 'match', table: i, seed, rivalLevel: S.set.bot });
  startBot(seed, S.set.bot);
  beginPlay();
}
function startPractice() { unlockAudio(); G = makeGame({ mode: 'practice', seed: newSeed() }); beginPlay(); }

$('btnPlay').onclick = () => { state = 'tables'; show('tables'); };
$('btnPractice').onclick = startPractice;
$('btnTablesBack').onclick = () => { state = 'menu'; show('menu'); };
$('btnAgain').onclick = () => lastTable != null ? startMatch(lastTable) : startPractice();
$('btnOverTables').onclick = () => { state = 'tables'; show('tables'); };
$('btnOverMenu').onclick = () => { state = 'menu'; G = null; show('menu'); };
$('btnContinue').onclick = () => {
  unlockAudio();
  G = JSON.parse(JSON.stringify(S.run)); G.flying = []; G.queue = 0;
  if (G.mode === 'match' && !(G.bot && G.bot.done) && !(botJob && botJob.seed === G.seed)) startBot(G.seed, G.rivalLevel || 'easy');
  if (G.finished) {
    if (G.bot && G.bot.done) return resolveMatch();
    state = 'waiting'; $('wScore').textContent = fmtN(G.score); return show('waiting');
  }
  $('score').textContent = fmtN(G.score); updateRival(); state = 'aim'; hideAll();
};
$('btnShopMenu').onclick = () => { shopFrom = 'menu'; state = 'shop'; show('shop'); };
$('btnShopOver').onclick = () => { shopFrom = 'over'; state = 'shop'; show('shop'); };
$('btnShopBack').onclick = () => { state = shopFrom; show(shopFrom); };
$('btnSettings').onclick = () => { state = 'settings'; show('settings'); };
$('btnSetBack').onclick = () => { state = 'menu'; show('menu'); };
let prevState = 'aim';
$('btnPause').onclick = () => {
  if (state !== 'aim' && state !== 'shoot') return;
  prevState = state; state = 'pause';
  $('btnEnd').textContent = G.mode === 'match' ? 'Rendirse' : 'Terminar partida';
  show('pause');
};
$('btnResume').onclick = () => { state = prevState; hideAll(); };
$('btnQuit').onclick = () => {
  // se conserva la partida guardada al inicio del turno (S.run); el rival sigue calculando
  state = 'menu'; $('ffhint').classList.remove('on'); G = null; show('menu');
};
$('btnEnd').onclick = () => armed($('btnEnd'), G && G.mode === 'match' ? 'Rendirse' : 'Terminar partida', () => {
  if (G.mode === 'match') { G.finished = true; resolveMatch(true); } else endGame();
});
function updateSoundIcon() {
  $('btnSoundP').textContent = 'Sonido: ' + (S.sound ? 'sí' : 'no');
  $('btnSound').innerHTML = S.sound
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="#8a8a8a" stroke-width="2" stroke-linecap="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="#8a8a8a"/><path d="M16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="#8a8a8a" stroke-width="2" stroke-linecap="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="#8a8a8a"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
}
function toggleSound() { S.sound = !S.sound; save(); updateSoundIcon(); unlockAudio(); }
$('btnSound').onclick = toggleSound;
$('btnSoundP').onclick = toggleSound;
$('btnReset').onclick = () => armed($('btnReset'), 'Reiniciar mejoras', () => {
  S.up = {}; S.cents = 0; save(); renderShop(); beep(200, 0.3, 'sawtooth', 0.05);
});
$('btnResetAll').onclick = () => armed($('btnResetAll'), 'Reiniciar todo', () => {
  S.up = {}; S.cents = 0; S.best = 0; S.run = null; botJob = null; save(); beep(200, 0.3, 'sawtooth', 0.05);
});
// botón de dos toques: el primero pide confirmar
function armed(btn, label, fn) {
  if (btn.dataset.arm) { clearTimeout(+btn.dataset.arm); delete btn.dataset.arm; btn.classList.remove('arm'); btn.textContent = label; return fn(); }
  btn.classList.add('arm'); btn.textContent = '¿Seguro? Toca otra vez';
  btn.dataset.arm = setTimeout(() => { delete btn.dataset.arm; btn.classList.remove('arm'); btn.textContent = label; }, 4000);
}

// ===== Arranque =====
window.addEventListener('resize', resize);
resize(); applyBg(); updateSoundIcon(); show('menu');
// si quedó una partida con apuesta a medias y sin rival calculado, se calcula en segundo plano
if (S.run && S.run.mode === 'match' && !(S.run.bot && S.run.bot.done)) startBot(S.run.seed, S.run.rivalLevel || 'easy');
if (document.fonts) document.fonts.load('400 20px Outfit').then(() => { for (const k in numCache) delete numCache[k]; });
requestAnimationFrame(frame);
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const had = !!navigator.serviceWorker.controller; let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded && state === 'menu') { reloaded = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
