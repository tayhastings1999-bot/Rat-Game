// Bite, Mutate, Escape: the clean-slate run-mode slice.
// Short arena rooms, wave clears, a 1-of-3 mutation pick, Gnaw & Gorge / Frenzy
// (replacing turbo), and the tighter feel-pass on move / dodge / cancels.
import { $ } from '../core/util.js';
import { G, P, W, run, st } from '../core/state.js';
import { TUNE } from '../tuning.js';
import { MUTATIONS, mutationById } from '../data/mutations.js';
import { genArena, arenaRoom } from '../world/arenaGen.js';
import { toW, DRY, tAt } from '../world/grid.js';
import { spawnEnemy } from '../entities/mobs.js';
import { CLASSES } from '../data/classes.js';
import { sfx } from '../audio/audio.js';
import { puff, spark, dnum } from '../fx/fx.js';
import { has } from '../render/atlas.js';
import { setRunEventLog } from './feel.js';


function show(h) {
  const ov = document.getElementById('overlay');
  if (!ov) return;
  ov.innerHTML = h;
  ov.classList.remove('hide');
  ov.scrollTop = 0;
}
function hideOverlay() {
  const ov = document.getElementById('overlay');
  if (!ov) return;
  ov.classList.add('hide');
  document.activeElement?.blur();
}
function banner(title, sub) {
  const el = document.getElementById('banner');
  if (!el) return;
  el.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ''}`;
  el.classList.add('on');
  clearTimeout(banner._t);
  banner._t = setTimeout(() => el.classList.remove('on'), 2200);
}

const wantQ = () => typeof location !== 'undefined' && /[?&]mode=run(?:&|$)/.test(location.search);
const debugQ = () => typeof location !== 'undefined' && /[?&]debug(?:&|=|$)/.test(location.search);

/** True when the page was opened with ?mode=run (menu uses this to start a slice). */
export const wantRunMode = wantQ;
/** True once this run is a Bite, Mutate, Escape slice. */
export const isRunMode = () => run.mode === 'run';

const clipBlocked = name => (RM().blockedClips || []).includes(name);
const hasGnawClip = (name) => !clipBlocked(name) && has(`${run.cls || 'tank'}_${name}`, 'heroes');

const RM = () => TUNE.runMode;
const logCap = 80;
const evLog = [];
const latencies = { move: 0, attack: 0, dodge: 0, gnaw: 0 };
const pending = { move: 0, attack: 0, dodge: 0, gnaw: 0 }; // performance.now() of the input, or 0
const buffers = { attack: 0, dodge: 0, gnaw: 0 };

function nowT() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
function simT() { return run.time || 0; }

export function logEv(type, extra = {}) {
  evLog.push({ t: simT(), type, ...extra });
  if (evLog.length > logCap) evLog.shift();
}
setRunEventLog(logEv);

function markInput(kind) {
  pending[kind] = nowT();
}
function markStart(kind) {
  if (pending[kind]) {
    latencies[kind] = (nowT() - pending[kind]) / 1000;
    pending[kind] = 0;
  } else {
    latencies[kind] = 0;
  }
}

export function noteInput(kind) {
  if (!isRunMode()) return;
  markInput(kind);
}

// ---------- slice bootstrap ----------
// Room 1 is the week-1 gate (Roach, Mawling, Brute). Later rooms follow Rat 3's mix,
// using existing mob types as the roster equivalents. spawnEnemy gets { pack: 1 } so
// a listed roach count is exact (the campaign otherwise spills a pack of three more).
const ROOM_NAMES = ['Drain Mouth', 'Pipe Junction', 'Gnaw Den', 'Overflow', "Rat King's Court"];
const WAVES = [
  // Drain Mouth — week-1 feel gate
  [[{ type: 'roach', n: 4 }], [{ type: 'mawling', n: 3 }], [{ type: 'brute', n: 1 }, { type: 'roach', n: 2 }]],
  // Pipe Junction
  [[{ type: 'roach', n: 3 }, { type: 'mawling', n: 2 }], [{ type: 'spitter', n: 2 }, { type: 'mawling', n: 2 }]],
  // Gnaw Den — roach swarm, Brute as the elite
  [[{ type: 'roach', n: 6 }], [{ type: 'brute', n: 1 }, { type: 'roach', n: 4 }]],
  // Overflow — mixed peak before the boss
  [[{ type: 'mawling', n: 3 }, { type: 'spitter', n: 1 }], [{ type: 'roach', n: 3 }, { type: 'mawling', n: 2 }, { type: 'brute', n: 1 }]],
];

export function initSlice() {
  evLog.length = 0;
  run.mode = 'run';
  run.layer = 'sewer';
  run.realm = 'sewer';
  run.sewerIdx = 0;
  run.tier = 0;
  run.district = 0;
  run.slice = {
    room: 0,          // 0–3 arenas, 4 boss
    wave: 0,
    waves: 0,
    phase: 'combat',  // combat | picking | boss | won | dead
    pickT: 0,
    picks: [],
    choices: [],
    frenzy: 0,
    frenzyT: 0,
    roomClearedAt: 0,
  };
  run.frenzy = 0;
  run.frenzyT = 0;
  run.dodgeMax = 1;
  run.dodgeCharges = 1;
  run.mut = {};
  run.mutDmg = 1;
  run.mutSpd = 1;
  run.mutBiteHeal = 1;
  run.mutGoreHeal = 1;
  run.mutFrenzyGain = 1;
  P.rollCharges = 1;
  P.gnaw = null;
  P.flinch = 0;
  P.dodgeInv = false;
  P.dodgeInvStart = 0;
  P.dodgeInvEnd = 0;
  P.dodgeT0 = 0;
  resetBuffers();
}

export function setupSliceWorld() {
  const info = genArena(run.slice.room);
  return info;
}

export function afterSliceWorld() {
  const s = run.slice;
  s.wave = 0;
  s.phase = s.room >= RM().rooms ? 'boss' : 'combat';
  s.pickT = 0;
  P.vx = P.vy = P.vz = 0;
  P.gnaw = null;
  P.flinch = 0;
  P.roll = 0;
  refillDodge(true);
  hideOverlay();
  if (G.state !== 'play') G.state = 'play';
  const name = ROOM_NAMES[s.room] || 'Arena';
  $('zoneName').textContent = name;
  banner(name, s.room >= RM().rooms ? 'The boss is in this room' : 'Kill every wave');
  if (s.room < RM().rooms) spawnWave(0);
}

/** True when the slice just loaded the boss room and still needs spawnBoss(). */
export function sliceWantsBoss() {
  return isRunMode() && run.slice && run.slice.phase === 'boss' && !G.boss;
}

function spawnPts() {
  const r = arenaRoom(), out = [];
  const cx = toW(r.cx), cz = toW(r.cy);
  // Edge spots, away from the rat at the centre.
  const pads = [
    [r.x + 2, r.y + 2], [r.x + r.w - 3, r.y + 2],
    [r.x + 2, r.y + r.h - 3], [r.x + r.w - 3, r.y + r.h - 3],
    [r.cx, r.y + 2], [r.cx, r.y + r.h - 3],
    [r.x + 2, r.cy], [r.x + r.w - 3, r.cy],
  ];
  for (const [gx, gz] of pads) {
    const x = toW(gx), z = toW(gz);
    if (DRY(tAt(gx, gz)) && Math.hypot(x - cx, z - cz) > 4) out.push([x, z]);
  }
  return out.length ? out : [[cx + 6, cz], [cx - 6, cz], [cx, cz + 6], [cx, cz - 6]];
}

function spawnWave(i) {
  const s = run.slice;
  const roomWaves = WAVES[Math.min(WAVES.length - 1, s.room)] || WAVES[0];
  const wave = roomWaves[i];
  if (!wave) return;
  s.wave = i;
  s.waves = roomWaves.length;
  const spots = spawnPts();
  let n = 0;
  for (const pack of wave) {
    for (let k = 0; k < pack.n; k++) {
      const [x, z] = spots[n++ % spots.length];
      const e = spawnEnemy(pack.type, x, z, { pack: 1, plain: pack.type !== 'brute', elite: pack.type === 'brute' });
      if (e) e.sliceWave = i;
    }
  }
}

function liveWave() {
  return W.enemies.filter(e => !e.dead && e.type !== 'nest' && !e.reaper);
}

function resetBuffers() {
  buffers.attack = buffers.dodge = buffers.gnaw = 0;
  pending.move = pending.attack = pending.dodge = pending.gnaw = 0;
}

// ---------- frame tick ----------
export function tickRunMode(dt) {
  if (!isRunMode()) return;
  P.flinch = Math.max(0, (P.flinch || 0) - dt);
  tickDodgeInv();
  tickDodgeCharges(dt);
  tickRedRush();
  tickFrenzy(dt);
  tickGnaw(dt);
  consumeBuffers(dt);
  tickInvOverlay();
  const s = run.slice;
  if (!s || G.state !== 'play') return;
  if (s.phase === 'combat') {
    if (!liveWave().length) {
      if (s.wave + 1 < s.waves) spawnWave(s.wave + 1);
      else beginPickCountdown();
    }
  } else if (s.phase === 'clearing') {
    s.pickT -= dt;
    if (s.pickT <= 0) openMutationPick();
  }
}

function beginPickCountdown() {
  const s = run.slice;
  if (s.phase !== 'combat') return;
  s.phase = 'clearing';
  s.roomClearedAt = simT();
  s.pickT = RM().pickDelay;
}

function openMutationPick() {
  const s = run.slice;
  if (s.phase === 'picking') return;
  s.phase = 'picking';
  // Appear within 1 s of the room clear (pickDelay is the only wait).
  const pool = MUTATIONS.filter(m => !s.picks.includes(m.id));
  const src = pool.length >= 3 ? pool : MUTATIONS;
  const choices = [];
  const bag = src.slice();
  while (choices.length < 3 && bag.length) {
    const i = Math.floor(Math.random() * bag.length);
    choices.push(bag.splice(i, 1)[0]);
  }
  // If we had fewer than 3 unseen, fill from the full list without duping in the row.
  while (choices.length < 3) {
    const m = MUTATIONS[choices.length % MUTATIONS.length];
    if (!choices.some(c => c.id === m.id)) choices.push(m);
    else break;
  }
  s.choices = choices.map(m => m.id);
  G.attack = false;
  G.touchAttack = false;
  clearAllBuffers();
  G.state = 'mutate';
  show(`<div class="panel frame mutate-panel"><div class="kick px">Room cleared · pick 1 of 3</div>
    <h2>Mutate</h2>
    <p>Choose a mutation. It lasts the rest of this run.</p>
    <div class="cards mutate-cards">${choices.map((m, i) => `<button class="card" data-mut="${m.id}" data-i="${i}">
      <div class="row"><span class="key px">${i + 1}</span><span class="role">Mutation</span></div>
      <b>${m.name}</b><span class="d">${m.desc}</span></button>`).join('')}</div>
    <p class="px" style="font-size:12px">Press 1–3</p></div>`);
  document.querySelectorAll('[data-mut]').forEach(b => {
    b.onclick = () => pickMutation(+b.dataset.i);
  });
}

export function pickMutation(i) {
  if (!isRunMode() || run.slice.phase !== 'picking') return false;
  const s = run.slice;
  const id = s.choices[i];
  const m = mutationById(id);
  if (!m) return false;
  m.apply(st, run);
  s.picks.push(m.id);
  hideOverlay();
  advanceRoom();
  return true;
}

function advanceRoom() {
  const s = run.slice;
  s.room++;
  // Next arena (or the boss room) loads immediately: no 450 ms fade, so a
  // restart and a room change both stay snappy.
  loadSliceRoom();
}

function loadSliceRoom() {
  // Imported lazily to avoid a cycle at module init (flow.js imports runMode).
  return import('./flow.js').then(({ reloadSliceRoom }) => reloadSliceRoom());
}

export function onSliceBossDeath() {
  if (!isRunMode()) return false;
  run.slice.phase = 'won';
  G.state = 'done';
  showWin();
  return true;
}

export function onSlicePlayerDeath() {
  if (!isRunMode()) return false;
  run.slice.phase = 'dead';
  G.state = 'dead';
  show(`<div class="panel narrow frame"><div class="kick px">Bite, Mutate, Escape</div>
    <h1 style="font-size:clamp(48px,8vw,96px)">You died</h1>
    <p>Room ${(run.slice.room || 0) + 1} · ${run.kills || 0} kills · ${(run.slice.picks || []).length} mutations</p>
    <div class="btns"><button class="btn" id="sliceAgain">Restart</button>
    <span class="px" style="font-size:12px;color:var(--dim)">R or Enter · under 2 seconds</span></div></div>`);
  const b = $('sliceAgain');
  if (b) b.onclick = () => restartSlice();
  return true;
}

function showWin() {
  show(`<div class="panel narrow frame"><div class="kick px">Bite, Mutate, Escape</div>
    <h1 style="font-size:clamp(48px,8vw,96px)">You escaped</h1>
    <p>The boss is down. ${run.kills || 0} kills · ${(run.slice.picks || []).length} mutations.</p>
    <div class="btns"><button class="btn" id="sliceAgain">Restart</button>
    <span class="px" style="font-size:12px;color:var(--dim)">R or Enter</span></div></div>`);
  const b = $('sliceAgain');
  if (b) b.onclick = () => restartSlice();
}

export function restartSlice() {
  if (!isRunMode()) return;
  const k = run.cls || 'tank';
  import('./flow.js').then(({ startRun }) => startRun(k, { mode: 'run' }));
}

// ---------- Gnaw & Gorge ----------
export function freshCorpseNear(range) {
  if (!isRunMode()) return null;
  const R = range ?? RM().gnaw.reach;
  let best = null, bd = R;
  for (const c of W.corpses) {
    if (c.eaten || (c.bites || 0) >= RM().gnaw.maxBites) continue;
    if ((c.freshT ?? 0) <= 0 && (c.fresh ?? 0) <= 0) continue;
    const d = Math.hypot(c.x - P.x, c.z - P.z);
    if (d < bd) { bd = d; best = c; }
  }
  return best;
}

export function tryStartGnaw() {
  if (!isRunMode() || P.flinch > 0) return false;
  if (P.roll > 0) return false;
  const c = freshCorpseNear();
  if (!c) return false;
  if (P.gnaw && P.gnaw.corpse === c) return true;
  startGnawSession(c);
  return true;
}

function startBite(c, phase = 'lunge') {
  P.gnaw = { corpse: c, t: 0, phase, chomped: false };
  P.chewing = true;
  P.chewT = 0;
  markStart('gnaw');
  buffers.gnaw = 0;
  logEv('gnaw-start', { bites: c.bites || 0, phase });
  puff(c.x, c.y + 0.3, c.z, c.blood || 0xa01010, 4, 1.6);
  sfx('chew');
}

function startGnawSession(c) {
  // gnawIn plays only when the atlas has that clip; otherwise the bite starts on the lunge.
  startBite(c, hasGnawClip('gnawIn') ? 'in' : 'lunge');
}

export function cancelGnaw(reason) {
  if (!isRunMode() || !P.gnaw) return;
  const g = P.gnaw;
  if (!g.chomped) logEv('gnaw-interrupted', { reason, phase: g.phase });
  P.gnaw = null;
  P.chewing = false;
  P.chewT = 0;
  if (reason === 'hit') P.flinch = RM().gnaw.flinch;
}

export function tickGnaw(dt) {
  if (!isRunMode()) return;
  const g = P.gnaw;
  if (!g) return;
  const T = RM().gnaw;
  const c = g.corpse;
  if (g.phase !== 'out' && (!c || c.eaten || !W.corpses.includes(c) || Math.hypot(c.x - P.x, c.z - P.z) > T.reach + 0.6)) {
    if (c && c.eaten && g.chomped && hasGnawClip('gorgeOut')) { g.phase = 'out'; g.t = 0; }
    else { cancelGnaw('lost'); return; }
  }
  const inT = T.in ?? 0.18, outT = T.out ?? 0.14;
  // Holding E continues the gorge; releasing during a bite interrupts it
  // (no heal / Frenzy if the chomp hasn't landed). A finished bite can still play gorgeOut.
  if (gnawHeld === false && g.phase !== 'out' && g.phase !== 'recover') { cancelGnaw('release'); return; }
  g.t += dt;
  if (g.phase === 'in') {
    if (g.t >= inT) { g.phase = 'lunge'; g.t -= inT; }
  }
  const lunge = T.lunge, chomp = T.chomp, recover = T.recover;
  if (g.phase === 'lunge') {
    if (g.t >= lunge) { g.phase = 'chomp'; g.t -= lunge; }
  }
  if (g.phase === 'chomp') {
    if (!g.chomped) {
      g.chomped = true;
      applyChomp(c);
    }
    if (g.t >= chomp) { g.phase = 'recover'; g.t -= chomp; }
  }
  if (g.phase === 'recover' && g.t >= recover) {
    // Gorge loops while held, until the corpse is used up.
    if ((c.bites || 0) >= T.maxBites || c.eaten || gnawHeld === false) {
      if (hasGnawClip('gorgeOut')) { g.phase = 'out'; g.t = 0; }
      else { P.gnaw = null; P.chewing = false; P.chewT = 0; }
    } else {
      startBite(c); // later bites skip gnawIn
    }
  }
  if (g.phase === 'out' && g.t >= outT) {
    P.gnaw = null;
    P.chewing = false;
    P.chewT = 0;
  }
  // Face the corpse while biting.
  if (c) P.facing = Math.atan2(c.x - P.x, c.z - P.z);
}

let gnawHeld = null;
export function setGnawHeld(on) { gnawHeld = on; }

function applyChomp(c) {
  const T = RM().gnaw;
  c.bites = (c.bites || 0) + 1;
  const heal = T.heal * (run.mutGoreHeal || 1) * (run.mutBiteHeal || 1) * (st.healMul || 1);
  run.hp = Math.min(st.maxHp, run.hp + heal);
  const gain = T.frenzyPerBite * (run.mutFrenzyGain || 1);
  const before = run.frenzy || 0;
  run.frenzy = Math.min(TUNE.runMode.frenzy.max, before + gain);
  logEv('gnaw-chomp', { heal, frenzy: run.frenzy, bites: c.bites });
  logEv('frenzy-fill', { from: before, to: run.frenzy, amount: run.frenzy - before });
  dnum(P.x, P.y + 1.4, P.z, '+' + Math.round(heal), 'heal');
  puff(c.x, (c.y || 0) + 0.4, c.z, c.blood || 0xa01010, 6, 2);
  sfx('chew');
  if (c.bites >= T.maxBites) {
    c.eaten = true;
    c.freshT = 0;
    c.fresh = 0;
    spark(c.x, c.y + 0.3, c.z, 1.1, c.blood || 0xa01010);
  }
  if (before < TUNE.runMode.frenzy.max && run.frenzy >= TUNE.runMode.frenzy.max && !(run.frenzyT > 0)) {
    triggerFrenzy();
  }
}

// ---------- Frenzy (replaces turbo in this mode) ----------
function triggerFrenzy() {
  const F = RM().frenzy;
  run.frenzy = F.max;
  run.frenzyT = F.duration;
  logEv('frenzy-trigger', { duration: F.duration });
  banner('Frenzy', 'Faster, harder, for a few seconds');
  puff(P.x, P.y + 0.6, P.z, 0xff3a20, 12, 3);
  sfx('kill');
}

function tickFrenzy(dt) {
  if (run.frenzyT > 0) {
    const was = run.frenzyT;
    run.frenzyT = Math.max(0, run.frenzyT - dt);
    run.frenzy = RM().frenzy.max * (run.frenzyT / RM().frenzy.duration);
    if (was > 0 && run.frenzyT <= 0) {
      run.frenzy = 0;
      logEv('frenzy-drain', {});
    }
  }
}

export function frenzyMul() {
  if (!isRunMode() || !(run.frenzyT > 0)) return { dmg: 1, spd: 1 };
  const F = RM().frenzy;
  return { dmg: F.dmg, spd: F.spd };
}

// ---------- Dodge / movement feel ----------
export function dodgeTune() {
  const D = RM().dodge;
  // Distance is in world units over the whole dodge, same for every hero.
  return { ...D, speed: D.dist / D.time };
}

export function refillDodge(full) {
  const max = run.dodgeMax || 1;
  if (full) { P.rollCharges = max; P.rollCd = 0; return; }
}

function tickDodgeCharges(dt) {
  const max = run.dodgeMax || 1;
  P.rollCharges = P.rollCharges ?? 1;
  if (P.rollCharges >= max) { P.rollCd = Math.max(0, P.rollCd); return; }
  P.rollCd -= dt;
  if (P.rollCd <= 0) {
    P.rollCharges = Math.min(max, P.rollCharges + 1);
    if (P.rollCharges < max) P.rollCd = RM().dodge.cooldown;
    else P.rollCd = 0;
  }
}

export function tryStartDodge() {
  if (!isRunMode()) return false;
  if (P.flinch > 0 && P.roll <= 0) { /* a hit-flinch still lets you dodge once it ends, via the buffer */ }
  if (P.roll > 0) return false; // leave a press in the 100–150 ms buffer
  if ((P.rollCharges || 0) < 1) return false;
  if (P.gnaw) cancelGnaw('dodge');
  const D = dodgeTune();
  // Face / direction: stick or facing, same as the classic roll.
  const dir = dodgeDir();
  P.rdx = dir.x; P.rdz = dir.z;
  P.roll = D.time;
  P.rollMax = D.time;
  P.dodgeT0 = simT();
  P.dodgeInv = false;
  P.dodgeInvStart = P.dodgeT0 + D.invStart;
  P.dodgeInvEnd = P.dodgeT0 + D.invEnd;
  P.rollCharges = Math.max(0, (P.rollCharges || 1) - 1);
  P.rollCd = D.cooldown;
  P.facing = Math.atan2(dir.x, dir.z);
  P.atk = 0;
  P.swing = 0;
  markStart('dodge');
  buffers.dodge = 0;
  puff(P.x, P.y + 0.1, P.z, 0x9a8a7a, 6, 2);
  sfx('roll');
  return true;
}

function dodgeDir() {
  // Filled in from player.js via setDodgeDir so we don't import keys here
  // (player already owns the camera-relative stick).
  if (dodgeDirHook) return dodgeDirHook();
  return { x: Math.sin(P.facing), z: Math.cos(P.facing) };
}
let dodgeDirHook = null;
export function setDodgeDirHook(fn) { dodgeDirHook = fn; }

function tickDodgeInv() {
  if (!isRunMode()) { P.dodgeInv = false; return; }
  if (!(P.roll > 0) || !P.dodgeT0) { P.dodgeInv = false; return; }
  const t = simT();
  const on = t >= P.dodgeInvStart && t < P.dodgeInvEnd;
  P.dodgeInv = on;
  // Drive the shared inv flag so hurtP's existing i-frame check works.
  if (on) P.inv = Math.max(P.inv, P.dodgeInvEnd - t);
}

/** Red Rush: one bleed application per enemy you pass through during a dodge. */
function tickRedRush() {
  if (!(run.mut && run.mut.redRush) || !(P.roll > 0)) return;
  const r = 0.45;
  for (const e of W.enemies) {
    if (e.dead || e.redRushHit === P.dodgeT0) continue;
    if (Math.hypot(e.x - P.x, e.z - P.z) > r + (e.r || 0.4)) continue;
    e.redRushHit = P.dodgeT0;
    e.pT = Math.max(e.pT || 0, RM().mut.bleedT);
    e.pD = Math.max(e.pD || 0, RM().mut.bleedDps);
  }
}

/** True when an attack may cancel the current dodge (recovery, after inv ends). */
export function dodgeAllowsAttack() {
  if (!isRunMode()) return true;
  if (!(P.roll > 0)) return true;
  return simT() >= (P.dodgeInvEnd || 0);
}

/** True when a dodge may cancel the current attack (always, in this mode). */
export function attackAllowsDodge() {
  return true;
}

export function moveAccel(on) {
  // Exponential rates so we reach ~99% of the target in the listed times.
  const M = RM().move;
  const t = on ? M.accelTime : M.stopTime;
  return -Math.log(0.01) / Math.max(0.001, t);
}

export function bufferInput(kind) {
  if (!isRunMode()) return;
  noteInput(kind);
  buffers[kind] = RM().buffer;
}

function consumeBuffers(dt) {
  for (const k of ['attack', 'dodge', 'gnaw']) {
    if (buffers[k] > 0) buffers[k] = Math.max(0, buffers[k] - dt);
  }
  if (buffers.dodge > 0) tryStartDodge();
  if (buffers.gnaw > 0 && !P.gnaw) tryStartGnaw();
}

export function attackBuffered() {
  return isRunMode() && buffers.attack > 0;
}
export function clearAttackBuffer() { buffers.attack = 0; markStart('attack'); }
export function clearAllBuffers() { buffers.attack = buffers.dodge = buffers.gnaw = 0; }

export function markMoveStart() { if (isRunMode()) markStart('move'); }

// ---------- HUD / debug ----------
function tickInvOverlay() {
  if (!debugQ() && !import.meta.env?.DEV) return;
  let el = $('invDebug');
  if (!el) {
    el = document.createElement('div');
    el.id = 'invDebug';
    el.className = 'px';
    document.body.appendChild(el);
  }
  if (!isRunMode()) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  const on = !!P.dodgeInv;
  const left = on ? Math.max(0, P.dodgeInvEnd - simT()) : 0;
  const span = Math.max(0.001, (P.dodgeInvEnd || 0) - (P.dodgeInvStart || 0));
  const u = on ? Math.max(0, Math.min(1, left / span)) : 0;
  el.innerHTML = `<span>${on ? 'INV' : '—'} ${left.toFixed(2)}s</span><i style="width:${(u * 100).toFixed(0)}%"></i>`;
  el.classList.toggle('on', on);
}

export function cancelWindows() {
  const D = RM().dodge, Gnw = RM().gnaw, B = RM().buffer;
  const win = {
    dodge: { total: D.time, invStart: D.invStart, invEnd: D.invEnd, recover: D.recover, attackCancelAfter: D.invEnd, cooldown: D.cooldown, dist: D.dist },
    attack: { buffered: B, cancelsIntoDodge: true, cannotCancelDodgeBeforeInvEnd: true },
    gnaw: { lunge: Gnw.lunge, chomp: Gnw.chomp, recover: Gnw.recover, cancelOn: ['dodge', 'attack', 'hit', 'release'] },
    move: { accelTime: RM().move.accelTime, stopTime: RM().move.stopTime, buffer: B },
  };
  const out = {};
  for (const k of Object.keys(CLASSES)) out[k] = win;
  return out;
}

export function invState() {
  return {
    invincible: !!P.dodgeInv,
    start: P.dodgeInvStart || 0,
    end: P.dodgeInvEnd || 0,
  };
}

export function sliceApi() {
  return {
    isRunMode, wantRunMode,
    slice: () => run.slice,
    pickMutation,
    restartSlice,
    tryStartGnaw, cancelGnaw, freshCorpseNear,
    frenzyMul, triggerFrenzy: () => { if (isRunMode()) triggerFrenzy(); },
    tryStartDodge, dodgeTune, dodgeAllowsAttack, cancelWindows, invState,
    inputLatency: () => ({ ...latencies }),
    events: () => evLog.slice(),
    hasClip: (name, cls) => !clipBlocked(name) && has(`${cls || run.cls || 'tank'}_${name}`, 'heroes'),
    noteInput, bufferInput, clearAllBuffers, attackBuffered, setDodgeDirHook,
    // Test helpers: wipe a room's wave and force the pick / boss.
    skipToPick() { if (!isRunMode()) return; beginPickCountdown(); run.slice.pickT = 0; openMutationPick(); },
    skipToBoss() { if (!isRunMode()) return; run.slice.room = RM().rooms; loadSliceRoom(); },
  };
}

/** Handle 1–3 / R / Enter on run-mode overlay screens. Returns true if consumed. */
export function handleSliceKey(code) {
  if (!isRunMode()) return false;
  const s = run.slice;
  if (G.state === 'mutate' && s && s.phase === 'picking') {
    const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(code);
    if (i >= 0) { pickMutation(i); return true; }
  }
  if ((G.state === 'dead' || G.state === 'done') && (code === 'KeyR' || code === 'Enter')) {
    restartSlice();
    return true;
  }
  return false;
}
