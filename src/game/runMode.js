// Bite, Mutate, Escape: the run-mode slice.
// Act 1 (6 rooms + boss, runRooms.js), overlapping waves, elites, 1-of-3 mutation picks with rarity,
// strain synergies and a reroll, a 2-door reward choice after every room, a combo chain, Gnaw & Gorge /
// Frenzy, the tighter move / dodge / cancel feel, a run summary and cheese banked between runs (runMeta.js).
import { $, rand } from '../core/util.js';
import { G, P, W, run, st } from '../core/state.js';
import { TUNE } from '../tuning.js';
import { mutationById, synergyFor, SYNERGY, evolutionOf } from '../data/mutations.js';
import { genArena, arenaRoom } from '../world/arenaGen.js';
import { toW, DRY, tAt, M, gi, floorY } from '../world/grid.js';
import { spawnEnemy } from '../entities/mobs.js';
import { CLASSES } from '../data/classes.js';
import { sfx } from '../audio/audio.js';
import { setRunMusic, runSting, runMusicState } from '../audio/runMusic.js';
import { puff, spark, dnum, boom, blood } from '../fx/fx.js';
import { goreOn } from '../fx/gore.js';
import { settings } from '../core/state.js';
import { aoe, kill } from '../combat/combat.js';
import { puddle } from '../combat/hazards.js';
import { applyHitStop } from './hitstop.js';
import { has } from '../render/atlas.js';
import { setRunEventLog } from './feel.js';
import { ROOMS, roomDef, rollDoors, ELITE_KEYS, ELITE_EXTRA, ELITE_MODS, REWARDS } from './runRooms.js';
import { loadMeta, poolIds, shopItems, buy, bankRun, hasPerk, resetMeta } from './runMeta.js';
import { setupHazards, tickHazards, hazState, waterAt } from './runHazards.js';
import { pickHtml, doorsHtml, summaryHtml, hudHtml, eliteLabel } from '../ui/runUi.js';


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
function banner(title, sub, ms = 2200) {
  const el = document.getElementById('banner');
  if (!el) return;
  el.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ''}`;
  el.classList.add('on');
  clearTimeout(banner._t);
  banner._t = setTimeout(() => el.classList.remove('on'), ms);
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
const logCap = 120;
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
const evo = () => run.evo || {};
const syn = () => (run.syn && run.syn.on) || {};

export function initSlice() {
  evLog.length = 0;
  run.mode = 'run';
  run.layer = 'sewer';
  run.realm = 'sewer';
  run.sewerIdx = 0;
  run.tier = 0;
  run.district = 0;
  run.slice = {
    room: 0,          // 0–5 Act 1 rooms, 6 boss
    wave: 0,
    waves: 0,
    waveAt: 0,
    phase: 'combat',  // combat | clearing | picking | doors | boss | won | dead
    pickT: 0,
    picks: [],
    choices: [],
    rerolls: RM().rerolls,
    reward: 'mutation', // what clearing the current room pays (chosen at the last door)
    eliteRoom: false,
    doors: [],
    combo: 0, comboT: 0, comboTier: 0, hitN: 0, permaN: 0,
    frenzyLv: 0,
    stats: { kills: 0, elites: 0, bestCombo: 0, cheese: 0, rooms: 0, t0: run.time || 0 },
    banked: false,
    roomClearedAt: 0,
  };
  run.frenzy = 0;
  run.frenzyT = 0;
  run.frenzyDur = RM().frenzy.duration;
  run.dodgeMax = 1;
  run.dodgeCharges = 1;
  run.mut = {};
  run.evo = {};
  run.gluttonHp = 0;
  run.syn = synergyFor([]);
  run.mutDmg = 1;
  run.mutSpd = 1;
  run.mutBiteHeal = 1;
  run.mutGoreHeal = 1;
  run.mutFrenzyGain = 1;
  run.bossHpM = RM().boss.hpMul;
  P.rollCharges = 1;
  P.gnaw = null;
  P.flinch = 0;
  P.dodgeInv = false;
  P.dodgeInvStart = 0;
  P.dodgeInvEnd = 0;
  P.dodgeT0 = 0;
  applyPerks();
  resetBuffers();
}

/** Starting perks bought with cheese between runs (runMeta.js). */
function applyPerks() {
  const Mt = RM().meta;
  loadMeta();
  if (hasPerk('thickHide')) { st.maxHp += Mt.thickHp; run.hp = st.maxHp; }
  if (hasPerk('hungry')) run.frenzy = Mt.hungry;
  if (hasPerk('twinDodge')) { run.dodgeMax = 2; P.rollCharges = 2; }
  if (hasPerk('mutantBlood')) {
    const ids = poolIds().filter(id => mutationById(id).rarity === 'common');
    const m = mutationById(ids[Math.floor(Math.random() * ids.length)]);
    if (m) takeMutation(m, true);
  }
}

export function setupSliceWorld() {
  const info = genArena(run.slice.room);
  return info;
}

export function afterSliceWorld() {
  const s = run.slice;
  const boss = s.room >= RM().rooms;
  s.wave = 0;
  s.waves = 0;
  s.waveAt = simT();
  run.bossHpM = RM().boss.hpMul; // after zoneScaling(), which resets it
  s.phase = boss ? 'boss' : 'combat';
  s.pickT = 0;
  P.vx = P.vy = P.vz = 0;
  P.gnaw = null;
  P.flinch = 0;
  P.roll = 0;
  refillDodge(true);
  hideOverlay();
  if (G.state !== 'play') G.state = 'play';
  const R = roomDef(s.room);
  $('zoneName').textContent = R.name;
  const tag = boss ? 'Final room' : `Room ${s.room + 1} of ${RM().rooms}`;
  banner(R.name, `${tag} · ${s.eliteRoom && !boss ? 'Elite lair · ' : ''}${R.sub}`);
  setupHazards(boss ? null : R.haz);
  logEv('room-start', { room: s.room, reward: s.reward, elite: !!s.eliteRoom, haz: (!boss && R.haz) || null });
  if (boss) runSting('bossIntro');
  else spawnWave(0);
  hudShow(true);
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
    // Floor tiles only: never on a pillar top or in water.
    if (DRY(tAt(gx, gz)) && !(M.hgt[gi(gx, gz)] > 0.01) && Math.hypot(x - cx, z - cz) > 4) out.push([x, z]);
  }
  // Furthest from the rat first, so a fresh wave never lands on top of you.
  out.sort((a, b) => Math.hypot(b[0] - P.x, b[1] - P.z) - Math.hypot(a[0] - P.x, a[1] - P.z));
  return out.length ? out : [[cx + 6, cz], [cx - 6, cz], [cx, cz + 6], [cx, cz - 6]];
}

/** Room ramp: HP and damage grow per room so the act builds to the boss. */
function rampEnemy(e, room) {
  const R = RM().ramp;
  const hm = (1 + R.hp * room) * RM().enemyHp, dm = (1 + R.dmg * room) * RM().enemyDmg;
  e.maxHp = Math.round(e.maxHp * hm);
  e.hp = e.maxHp;
  e.dmg *= dm;
}

function spawnWave(i) {
  const s = run.slice;
  const R = roomDef(s.room);
  const wave = R.waves && R.waves[i];
  if (!wave) return;
  s.wave = i;
  s.waves = R.waves.length;
  s.waveAt = simT();
  const spots = spawnPts();
  let n = (i * 3) % spots.length;
  for (const pack of wave) {
    for (let k = 0; k < pack.n; k++) {
      const [x, z] = spots[n++ % spots.length];
      const e = spawnEnemy(pack.type, x + rand(-0.8, 0.8), z + rand(-0.8, 0.8), { pack: 1, plain: true });
      if (e) { e.sliceWave = i; rampEnemy(e, s.room); }
    }
  }
  for (const el of R.elites || []) if (el.wave === i) spawnElite(el.type, null, spots[n++ % spots.length]);
  if (s.eliteRoom && i === s.waves - 1) spawnElite(ELITE_EXTRA[Math.floor(Math.random() * ELITE_EXTRA.length)], null, spots[n++ % spots.length]);
  logEv('wave', { room: s.room, wave: i });
}

/** An elite: tougher, bigger, one modifier, PAL.bone status ring (e.champion). */
export function spawnElite(type, mod, at) {
  const E = RM().elite;
  mod = mod || ELITE_KEYS[Math.floor(Math.random() * ELITE_KEYS.length)];
  const [x, z] = at || spawnPts()[0];
  const e = spawnEnemy(type, x, z, { pack: 1, plain: true, force: true });
  if (!e) return null;
  rampEnemy(e, run.slice ? run.slice.room : 0);
  e.champion = true;
  e.runElite = mod;
  e.bar = true;
  e.maxHp = Math.round(e.maxHp * E.hp);
  e.hp = e.maxHp;
  e.dmg *= E.dmg;
  e.sc = (e.sc || 1) * E.sc;
  e.mass = (e.mass || 1) * 1.5;
  if (mod === 'shielded') e.shieldHp = Math.round(e.maxHp * E.shield);
  if (mod === 'swift') e.spd *= E.swiftSpd;
  if (run.slice) e.sliceWave = run.slice.wave;
  dnum(e.x, e.y + e.h + 1.2, e.z, eliteLabel(mod, ELITE_MODS[mod] ? type : type), 'crit');
  logEv('elite-spawn', { type, mod });
  return e;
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
  tickDodgeMuts();
  tickFrenzy(dt);
  tickGnaw(dt);
  consumeBuffers(dt);
  tickInvOverlay();
  const s = run.slice;
  if (!s) return;
  tickCombo(dt);
  tickMusic();
  tickHud();
  tickHazards(dt, s.phase === 'combat', logEv);
  if (G.state !== 'play') return;
  if (s.phase === 'combat') {
    const live = liveWave().length;
    if (s.wave + 1 < s.waves) {
      // The next wave lands while the last one is still mopping up: no dead air.
      if (live <= RM().waveCarry && simT() - s.waveAt >= RM().waveGap) spawnWave(s.wave + 1);
    } else if (!live) roomCleared();
    tickStragglers(dt);
  } else if (s.phase === 'clearing') {
    s.pickT -= dt;
    if (s.pickT <= 0) payReward();
  }
}

/**
 * Failsafe: an enemy that is stuck (on a pillar, in a wall, kiting forever) gets put back on the floor
 * near the rat once it has gone TUNE.runMode.straggle seconds without being hit and the room is down to a few.
 */
function tickStragglers(dt) {
  const s = run.slice;
  s.stragT = (s.stragT || 0) + dt;
  if (s.stragT < 1) return;
  s.stragT = 0;
  const live = liveWave();
  if (live.length > 3 || s.wave + 1 < s.waves) return;
  const r = arenaRoom();
  for (const e of live) {
    const quiet = simT() - Math.max(e.rHitT != null ? e.rHitT : -1e9, s.waveAt);
    const out = e.x < toW(r.x) - 2 || e.x > toW(r.x + r.w) + 2 || e.z < toW(r.y) - 2 || e.z > toW(r.y + r.h) + 2 || e.y > floorY(e.x, e.z) + 1.2;
    if (quiet < RM().straggle && !out) continue;
    const [x, z] = spawnPts()[0];
    e.x = x; e.z = z; e.y = floorY(x, z); e.vx = e.vy = e.vz = 0;
    e.rHitT = simT();
    puff(x, e.y + 0.3, z, 0x5a4e44, 8, 2);
    logEv('straggler', { type: e.type });
  }
}

function roomCleared() {
  const s = run.slice;
  if (s.phase !== 'combat') return;
  s.phase = 'clearing';
  s.roomClearedAt = simT();
  sfx('roomClear');
  s.pickT = RM().pickDelay;
  s.stats.rooms++;
  addCheese(RM().cheese.room);
  // A breather: clearing a room patches you up a little.
  run.hp = Math.min(st.maxHp, run.hp + st.maxHp * RM().clearHeal);
  logEv('room-clear', { room: s.room });
  banner('Room cleared', REWARDS[s.reward] ? REWARDS[s.reward].name : '', 1200);
  sfx('level');
  runSting('clear');
}

/** Pay what this room promised at the door, then move on to the next door. */
function payReward() {
  const s = run.slice;
  const D = RM().doors;
  const k = s.reward || 'mutation';
  logEv('reward', { reward: k });
  if (k === 'mutation') return openMutationPick(false);
  if (k === 'elite') { addCheese(D.eliteCheese); return openMutationPick(true); }
  if (k === 'heal') {
    st.maxHp += D.healMax;
    const h = Math.round(st.maxHp * D.heal);
    run.hp = Math.min(st.maxHp, run.hp + h);
    dnum(P.x, P.y + 1.6, P.z, '+' + h, 'heal');
    sfx('heal');
  } else if (k === 'frenzy') {
    s.frenzyLv++;
    run.frenzy = RM().frenzy.max * 0.5;
    dnum(P.x, P.y + 1.6, P.z, 'FRENZY +', 'crit');
    sfx('mutation');
  } else if (k === 'cheese') {
    const c = Math.round(D.cheese * (1 + 0.25 * s.room));
    addCheese(c);
    dnum(P.x, P.y + 1.6, P.z, '+' + c + ' CHEESE', 'info');
    sfx('buy');
  }
  openDoors();
}

function drawChoices(rareBias, exclude = []) {
  const s = run.slice;
  const W8 = rareBias ? RM().rarityElite : RM().rarity;
  const pool = poolIds().filter(id => !s.picks.includes(id) && !exclude.includes(id)).map(mutationById);
  // Never fall back to locked mutations: top up from the unlocked pool (shown or already taken).
  const unlocked = poolIds().map(mutationById);
  let bag = pool.slice();
  for (const m of unlocked) if (bag.length < 3 && !bag.includes(m) && !s.picks.includes(m.id)) bag.push(m);
  for (const m of unlocked) if (bag.length < 3 && !bag.includes(m)) bag.push(m);
  // Elite Lair spoils are rare or better: commons never enter the draw (P46-10), unless fewer than 3 others exist.
  if (rareBias) {
    const up = bag.filter(m => m.rarity !== 'common'), more = unlocked.filter(m => m.rarity !== 'common' && !up.includes(m));
    bag = up.length >= 3 ? up : up.concat(more);
  }
  const out = [];
  while (out.length < 3 && bag.length) {
    const tot = bag.reduce((a, m) => a + (W8[m.rarity] || 1), 0);
    let r = Math.random() * tot, i = 0;
    for (; i < bag.length - 1; i++) { r -= W8[bag[i].rarity] || 1; if (r <= 0) break; }
    out.push(bag.splice(i, 1)[0]);
  }
  while (out.length < 3) out.push(unlocked[out.length % unlocked.length]);
  // Evolutions: an owned mutation comes back as its evolution, never as a dead repeat.
  const evos = s.picks.map(evolutionOf).filter(ev => ev && !s.picks.includes(ev.id) && !exclude.includes(ev.id));
  for (let i = 0; i < out.length && evos.length; i++) if (s.picks.includes(out[i].id)) out[i] = evos.splice(Math.floor(Math.random() * evos.length), 1)[0];
  if (evos.length && !out.some(m => m.base) && (rareBias || Math.random() < RM().evo.offer)) {
    out[Math.floor(Math.random() * out.length)] = evos[Math.floor(Math.random() * evos.length)];
  }
  return out;
}

function renderPick() {
  const s = run.slice;
  const choices = s.choices.map(mutationById);
  show(pickHtml({ choices, picks: s.picks, rerolls: s.rerolls, title: s.pickElite ? 'Elite spoils' : 'Mutate', kick: s.pickElite ? 'Elite lair cleared · rare or better' : undefined }));
  document.querySelectorAll('[data-mut]').forEach(b => { b.onclick = () => pickMutation(+b.dataset.i); });
  const rr = $('rerollBtn');
  if (rr) rr.onclick = () => rerollPick();
}

function openMutationPick(rareBias) {
  const s = run.slice;
  if (s.phase === 'picking') return;
  s.phase = 'picking';
  s.pickElite = !!rareBias;
  s.choices = drawChoices(rareBias).map(m => m.id);
  G.attack = false;
  G.touchAttack = false;
  clearAllBuffers();
  G.state = 'mutate';
  sfx('mutation');
  runSting('pick');
  renderPick();
}

/** One reroll per pick screen: three fresh cards, none of the ones just shown. */
export function rerollPick() {
  if (!isRunMode() || run.slice.phase !== 'picking' || run.slice.rerolls <= 0) return false;
  const s = run.slice;
  s.rerolls--;
  s.choices = drawChoices(s.pickElite, s.choices).map(m => m.id);
  logEv('reroll', { left: s.rerolls });
  sfx('zap');
  renderPick();
  return true;
}

function takeMutation(m, silent) {
  const s = run.slice;
  const before = syn();
  m.apply(st, run);
  s.picks.push(m.id);
  if (m.base) {
    if (m.base === 'iceSkid') refillDodge(true);
    logEv('evolve', { id: m.id, base: m.base });
    if (!silent) { banner(`Evolved: ${m.name}`, m.desc, 2600); sfx('level'); }
  }
  run.syn = synergyFor(s.picks);
  const now = syn();
  for (const k of Object.keys(SYNERGY)) for (const y of SYNERGY[k]) {
    if (now[y.id] && !before[y.id]) {
      logEv('synergy', { id: y.id });
      if (!silent) { banner(`Synergy: ${y.name}`, y.desc, 2600); sfx('level'); }
    }
  }
}

export function pickMutation(i) {
  if (!isRunMode() || run.slice.phase !== 'picking') return false;
  const s = run.slice;
  const m = mutationById(s.choices[i]);
  if (!m) return false;
  takeMutation(m, false);
  sfx('pickCard');
  logEv('pick', { id: m.id, rarity: m.rarity, strain: m.strain });
  hideOverlay();
  openDoors();
  return true;
}

function openDoors() {
  const s = run.slice;
  s.phase = 'doors';
  G.state = 'mutate';
  clearAllBuffers();
  const boss = s.room + 1 >= RM().rooms;
  s.doors = boss ? [{ reward: 'boss' }] : rollDoors(s.room, run.hp / (st.maxHp || 1));
  const next = roomDef(s.room + 1).name;
  show(doorsHtml({ doors: s.doors, next, room: s.room + 1, total: RM().rooms, boss }));
  document.querySelectorAll('[data-door]').forEach(b => { b.onclick = () => chooseDoor(+b.dataset.door); });
  logEv('doors', { doors: s.doors.map(d => d.reward) });
}

export function chooseDoor(i) {
  if (!isRunMode() || run.slice.phase !== 'doors') return false;
  const s = run.slice;
  const d = s.doors[i];
  if (!d) return false;
  s.reward = d.reward === 'boss' ? null : d.reward;
  s.eliteRoom = d.reward === 'elite';
  s.rerolls = RM().rerolls;
  logEv('door', { reward: d.reward });
  sfx('door');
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
  addCheese(RM().cheese.boss);
  runSting('bigKill');
  finishRun(true);
  return true;
}

export function onSlicePlayerDeath() {
  if (!isRunMode()) return false;
  finishRun(false);
  return true;
}

function addCheese(n) {
  const s = run.slice;
  if (!s || !(n > 0)) return;
  s.stats.cheese += n;
}

function runStats() {
  const s = run.slice;
  return { ...s.stats, time: simT() - (s.stats.t0 || 0), room: s.room };
}

function finishRun(won) {
  const s = run.slice;
  s.phase = won ? 'won' : 'dead';
  G.state = won ? 'done' : 'dead';
  if (!s.banked) {
    s.banked = true;
    // Best combo pays a bonus so a stylish failed run still moves you forward.
    addCheese(Math.round(s.stats.bestCombo * RM().cheese.comboPer));
    s.pay = bankRun({ cheese: s.stats.cheese, won, room: s.room + 1, bestCombo: s.stats.bestCombo });
    logEv('run-end', { won, pay: s.pay, room: s.room, kills: s.stats.kills });
  }
  hudShow(false);
  renderSummary(won);
}

function renderSummary(won) {
  const s = run.slice;
  show(summaryHtml({ won, stats: runStats(), picks: s.picks.map(mutationById), syn: run.syn || synergyFor([]), meta: loadMeta(), shop: shopItems(), pay: s.pay || 0, rooms: RM().rooms }));
  const b = $('sliceAgain');
  if (b) b.onclick = () => restartSlice();
  document.querySelectorAll('[data-buy]').forEach(el => {
    el.onclick = () => { const [k, id] = el.dataset.buy.split(':'); if (buy(k, id)) { sfx('buy'); logEv('meta-buy', { kind: k, id }); renderSummary(won); } };
  });
}

export function restartSlice() {
  if (!isRunMode()) return;
  const k = run.cls || 'tank';
  logEv('restart', {});
  import('./flow.js').then(({ startRun }) => startRun(k, { mode: 'run' }));
}

// ---------- combo, kills, mutation procs ----------
function comboMul() {
  const C = RM().combo, n = run.slice ? run.slice.combo : 0;
  return 1 + Math.min(C.cap, Math.floor(n / C.step) * C.per);
}

/** Damage multiplier the run adds to a hit (combo, Permafrost vulnerability). */
export function sliceDmgMul(e) {
  if (!isRunMode() || !run.slice) return 1;
  let m = comboMul();
  if (syn().permafrost && (e.freezeT || 0) > 0) m *= RM().syn.permaVuln;
  return m;
}

/** Shielded elites soak damage on their bone shield first. Returns the damage that gets through. */
export function sliceAbsorb(e, d) {
  if (!isRunMode() || !(e.shieldHp > 0)) return d;
  const soak = Math.min(d, e.shieldHp);
  e.shieldHp -= soak;
  if (e.shieldHp <= 0) {
    e.shieldHp = 0;
    dnum(e.x, e.y + e.h + 0.8, e.z, 'SHIELD BROKEN', 'crit');
    spark(e.x, e.y + e.h * 0.6, e.z, 1.6, 0xe8e4da);
    puff(e.x, e.y + e.h * 0.5, e.z, 0xe8e4da, 10, 3);
    sfx('clank');
    logEv('shield-break', {});
  }
  return d - soak;
}

/** Freeze for t seconds (Deep Chill stretches it); bosses only shiver. */
export function sliceFreeze(e, t) {
  if (!e || e.dead) return;
  if (syn().deepChill) t *= RM().syn.chillMul;
  if (e.boss) t *= 0.25;
  e.freezeT = Math.max(e.freezeT || 0, t);
  e.stun = Math.max(e.stun || 0, t);
}

function feedFrenzy(n) {
  if (run.frenzyT > 0) return;
  const before = run.frenzy || 0;
  run.frenzy = Math.min(RM().frenzy.max, before + n);
  if (before < RM().frenzy.max && run.frenzy >= RM().frenzy.max) triggerFrenzy();
}

/** After a landed hit (combat.hit): combo keep-alive and on-hit mutations. */
export function onSliceHit(e, d, src) {
  if (!isRunMode() || !run.slice) return;
  const s = run.slice, Mu = RM().mut, Sy = RM().syn;
  e.rHitT = simT();
  if (src === 'dot' || src === 'swarm') return;
  hitReact(e, d);
  if (s.combo > 0) s.comboT = Math.max(s.comboT, RM().combo.hitKeep);
  if (src === 'primary') {
    s.hitN++;
    const exs = evo().hemorrhage; // Exsanguinate: every 3rd hit, double heal
    if (run.mut.hemorrhage && s.hitN % (exs ? RM().evo.hemoEvery : Mu.hemoEvery) === 0 && !e.dead) {
      e.pT = Math.max(e.pT || 0, Mu.hemoBleedT);
      e.pD = Math.max(e.pD || 0, Mu.hemoBleedDps);
      run.hp = Math.min(st.maxHp, run.hp + Mu.hemoHeal * (exs ? RM().evo.hemoHeal : 1));
      dnum(e.x, e.y + e.h + 0.5, e.z, 'WOUND', 'crit');
      puff(e.x, e.y + e.h * 0.6, e.z, 0xa01010, 8, 2.5);
    }
    if (syn().permafrost && ++s.permaN % Sy.permaEvery === 0) sliceFreeze(e, Sy.permaT);
  }
  if (syn().bloodbath) feedFrenzy(Sy.bathFrenzy);
}

/**
 * Hit reactions on top of the shared white flash and knockback: a squash on the body spring
 * (rig.js e.sq), and on a heavy hit a longer flash, an extra shove and a short stagger.
 */
function hitReact(e, d) {
  const R = RM().react;
  const heavy = !e.boss && (d >= e.maxHp * R.heavyFrac || d >= TUNE.feel.hitStopDmg);
  e.sqv = (e.sqv || 0) - R.squash * (heavy ? 1.8 : 1);
  if (!heavy || e.dead) return;
  e.flash = Math.max(e.flash || 0, R.flashHeavy);
  e.stun = Math.max(e.stun || 0, e.runElite ? R.stagger * 0.5 : R.stagger);
  if (e.hitA != null && !e.heavy) { e.kx = (e.kx || 0) + Math.sin(e.hitA) * R.heavyKb; e.kz = (e.kz || 0) + Math.cos(e.hitA) * R.heavyKb; }
  spark(e.x, e.y + (e.h || 1) * 0.6, e.z, 1.2, 0xe8e4da);
  s_stag();
}
function s_stag() { if (run.slice) run.slice.stats.staggers = (run.slice.stats.staggers || 0) + 1; }

/** Death burst on top of combat.kill's pop: a dust puff, plus a gore spray only with gore on. */
function deathBurst(e) {
  const R = RM().react, y = e.y + (e.h || 1) * 0.5;
  puff(e.x, y, e.z, 0x5a4e44, R.deathPuff, 3);
  if (goreOn(settings) && e.blood != null) blood(e.x, y, e.z, e.blood, e.hitA ?? null, Math.round(R.deathBlood * (e.runElite ? 2 : 1)));
}

/** On every kill (combat.kill): combo, cheese, kill mutations, elite moments. */
export function onSliceKill(e) {
  if (!isRunMode() || !run.slice) return;
  const s = run.slice, C = RM().combo, Mu = RM().mut, Sy = RM().syn;
  s.stats.kills++;
  deathBurst(e);
  s.combo++;
  s.comboT = C.window;
  s.stats.bestCombo = Math.max(s.stats.bestCombo, s.combo);
  sfx('combo', s.combo);
  const tier = C.tiers.filter(t => s.combo >= t).length;
  if (tier > s.comboTier) {
    s.comboTier = tier;
    sfx('comboTier', tier * 3);
    dnum(P.x, P.y + 2, P.z, ['', 'SAVAGE!', 'RABID!', 'PLAGUE!'][tier] || 'PLAGUE!', 'crit');
    logEv('combo-tier', { tier, combo: s.combo });
  }
  addCheese(RM().cheese.kill * comboMul());
  if (syn().bloodScent) run.hp = Math.min(st.maxHp, run.hp + Sy.scentHeal);
  if (syn().plague) puddle('acid', e.x, e.z, Mu.acidR * (syn().virulent ? Sy.virulent : 1), Mu.acidT, 'p');
  if (run.mut.frenziedFangs && run.frenzyT > 0) { run.frenzyT = Math.min(run.frenzyDur, run.frenzyT + (evo().frenziedFangs ? RM().evo.fangsKill : Mu.fangsKill)); }
  if (run.mut.shatter && (e.freezeT || 0) > 0 && !G._bursting) {
    G._bursting = true;
    const storm = evo().shatter, Ev = RM().evo, R = Mu.shatterR * (storm ? Ev.shatterR : 1); // Shatterstorm
    spark(e.x, e.y + e.h * 0.5, e.z, storm ? 2.4 : 1.6, 0x3bf2ff);
    puff(e.x, e.y + e.h * 0.5, e.z, 0x3bf2ff, storm ? 20 : 12, 4);
    aoe(e.x, e.y, e.z, R, Mu.shatterDmg * (storm ? Ev.shatterDmg : 1), 6, 'special');
    if (storm) for (const o of W.enemies) if (!o.dead && Math.hypot(o.x - e.x, o.z - e.z) < R + (o.r || 0.4)) sliceFreeze(o, Ev.shatterFreeze);
    G._bursting = false;
  }
  if (e.runElite) eliteDown(e);
}

/** The big one: render freeze, shake, burst, banner, sting, and Splitting elites burst into two. */
function eliteDown(e) {
  const s = run.slice, E = RM().elite, J = RM().juice;
  s.stats.elites++;
  addCheese(RM().cheese.elite);
  applyHitStop(G, J.eliteStop);
  G.shake = Math.max(G.shake, J.eliteShake);
  boom(e.x, e.y + e.h * 0.5, e.z, 5, 0xe8e4da);
  puff(e.x, e.y + e.h * 0.5, e.z, 0xe8e4da, 18, 5);
  banner(`${eliteLabel(e.runElite, e.type)} down`, `+${RM().cheese.elite} cheese`, 1400);
  sfx('bigKill');
  runSting('bigKill');
  logEv('elite-kill', { type: e.type, mod: e.runElite });
  if (e.runElite === 'splitting' && !e.splitChild) {
    for (let i = 0; i < 2; i++) {
      const a = rand(0, 6.28);
      const c = spawnEnemy(e.type, e.x + Math.sin(a) * 1.2, e.z + Math.cos(a) * 1.2, { pack: 1, plain: true, force: true });
      if (!c) continue;
      c.splitChild = true;
      c.maxHp = Math.max(1, Math.round(e.maxHp * E.splitHp));
      c.hp = c.maxHp;
      c.sc = (c.sc || 1) * E.splitSc;
      c.dmg = e.dmg * 0.6;
      c.sliceWave = e.sliceWave;
    }
    logEv('elite-split', { type: e.type });
  }
}

export function onSliceHurt() {
  if (!isRunMode() || !run.slice) return;
  const s = run.slice;
  if (s.combo >= 3) {
    sfx('comboBreak');
    dnum(P.x, P.y + 2, P.z, 'COMBO LOST', 'info');
    logEv('combo-break', { combo: s.combo });
  }
  s.combo = 0;
  s.comboT = 0;
  s.comboTier = 0;
}

function tickCombo(dt) {
  const s = run.slice;
  if (s.comboT > 0) {
    s.comboT -= dt;
    if (s.comboT <= 0) { s.combo = 0; s.comboTier = 0; s.comboT = 0; }
  }
}

/** Boss phase change in run mode: a held beat, a banner, a shockwave (the R38 warn in phaseUp) and a sting. */
export function onSliceBossPhase(e, n) {
  if (!isRunMode()) return;
  const J = RM().juice;
  applyHitStop(G, J.bossPhaseStop);
  G.shake = Math.max(G.shake, J.phaseShake);
  boom(e.x, e.y + e.h * 0.5, e.z, 6, 0xe8e4da);
  banner(n === 2 ? 'Phase II' : 'Phase III', n === 2 ? `${e.name} is enraged` : `${e.name}: last stand`, 2000);
  runSting('bigKill');
  logEv('boss-phase', { phase: n });
}

function tickMusic() {
  const s = run.slice;
  const live = s.phase === 'combat' || s.phase === 'boss' ? liveWave().length : 0;
  const mode = s.phase === 'boss' ? 'boss' : s.phase === 'combat' ? 'combat' : 'calm';
  setRunMusic(mode, Math.min(1, live / 8 + s.combo / 30), run.frenzyT > 0);
}

// ---------- run strip HUD ----------
let hudEl = null, hudLast = '';
function hudShow(on) {
  if (typeof document === 'undefined') return;
  if (!hudEl) {
    hudEl = document.getElementById('runHud');
    if (!hudEl) { hudEl = document.createElement('div'); hudEl.id = 'runHud'; document.body.appendChild(hudEl); }
  }
  hudEl.classList.toggle('hide', !on);
  if (!on) hudLast = '';
}
function tickHud() {
  if (!hudEl || hudEl.classList.contains('hide')) return;
  const s = run.slice, boss = s.room >= RM().rooms;
  const h = hudHtml({ room: s.room, total: RM().rooms, name: roomDef(s.room).name, wave: s.wave, waves: s.waves, combo: s.combo, comboMul: comboMul(), tier: s.comboTier, cheese: Math.floor(s.stats.cheese), picks: s.picks.map(mutationById), boss });
  if (h !== hudLast) { hudEl.innerHTML = h; hudLast = h; }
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
  if (run.mut && run.mut.frozenFeast) {
    // Frozen Feast: everything close is iced for a moment, so the meal is safe.
    const Mu = RM().mut, cg = evo().frozenFeast, Ev = RM().evo; // Cryo Gorge: wider, longer
    for (const e of W.enemies) if (!e.dead && Math.hypot(e.x - P.x, e.z - P.z) < Mu.feastFreezeR * (cg ? Ev.feastFreezeR : 1)) sliceFreeze(e, Mu.feastFreezeT * (cg ? Ev.feastFreezeT : 1));
    puff(P.x, P.y + 0.3, P.z, 0x3bf2ff, 14, 4);
    logEv('frozen-feast', {});
  }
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
  if (evo().bloodthirst && (run.gluttonHp || 0) < RM().evo.gluttonCap) { // Blood Glutton: max HP grows as you eat
    const g = Math.min(RM().evo.gluttonHp, RM().evo.gluttonCap - (run.gluttonHp || 0));
    run.gluttonHp = (run.gluttonHp || 0) + g;
    st.maxHp += g;
    run.hp = Math.min(st.maxHp, run.hp + g);
  }
  if (run.mut && run.mut.rottenFeast) {
    // Rotten Feast: each chomp vents a poison cloud.
    const Mu = RM().mut, pf = evo().rottenFeast, R = Mu.rotCloudR * (pf ? RM().evo.feastR : 1) * (syn().virulent ? RM().syn.virulent : 1); // Plague Feast
    puff(c.x, (c.y || 0) + 0.6, c.z, 0xb6ff3b, 12, 3);
    for (const e of W.enemies) {
      if (e.dead || Math.hypot(e.x - c.x, e.z - c.z) > R + (e.r || 0.4)) continue;
      e.pT = Math.max(e.pT || 0, Mu.rotPoisonT);
      e.pD = Math.max(e.pD || 0, Mu.rotPoisonDps);
    }
    aoe(c.x, c.y || 0, c.z, R, Mu.rotCloudDmg * (pf ? RM().evo.feastDmg : 1), 0, 'dot');
  }
  puff(c.x, (c.y || 0) + 0.4, c.z, c.blood || 0xa01010, 6, 2);
  sfx('chew');
  if (c.bites >= T.maxBites) {
    c.eaten = true;
    sfx('gorge');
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
  const F = RM().frenzy, D = RM().doors, s = run.slice || {};
  const dur = F.duration + (s.frenzyLv || 0) * D.frenzyDur + (run.mut && run.mut.frenziedFangs ? RM().mut.fangsDur : 0);
  run.frenzy = F.max;
  run.frenzyT = dur;
  run.frenzyDur = dur;
  logEv('frenzy-trigger', { duration: dur });
  banner('Frenzy', 'Faster, harder, for a few seconds');
  puff(P.x, P.y + 0.6, P.z, 0xff3a20, 12, 3);
  sfx('frenzyIn');
}

function tickFrenzy(dt) {
  if (run.frenzyT > 0) {
    const was = run.frenzyT;
    run.frenzyT = Math.max(0, run.frenzyT - dt);
    run.frenzy = RM().frenzy.max * Math.min(1, run.frenzyT / (run.frenzyDur || RM().frenzy.duration));
    if (was > 0 && run.frenzyT <= 0) {
      run.frenzy = 0;
      sfx('frenzyOut');
      logEv('frenzy-drain', {});
    }
  }
}

export function frenzyMul() {
  if (!isRunMode() || !(run.frenzyT > 0)) return { dmg: 1, spd: 1 };
  const F = RM().frenzy, lv = (run.slice && run.slice.frenzyLv) || 0;
  return { dmg: F.dmg + lv * RM().doors.frenzyDmg + (evo().frenziedFangs ? RM().evo.fangsDmg : 0), spd: F.spd };
}

// ---------- Dodge / movement feel ----------
export function dodgeTune() {
  const D = RM().dodge;
  // Distance is in world units over the whole dodge, same for every hero.
  const dist = D.dist * (run.mut && run.mut.iceSkid ? (evo().iceSkid ? RM().evo.skidDist : RM().mut.skidDist) : 1); // Ice Skid / Glacier Slide: a longer slide
  return { ...D, dist, speed: dist / D.time };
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

/**
 * Dodge mutations, once per enemy per dodge: Red Rush (bleed), Ice Skid (chill);
 * Corrosive Blink drops acid along the path.
 */
function tickDodgeMuts() {
  const m = run.mut;
  if (!m || !(P.roll > 0)) return;
  const Mu = RM().mut;
  if (m.corrosiveBlink) {
    const last = P._blinkAt;
    if (!last || last.t0 !== P.dodgeT0 || Math.hypot(P.x - last.x, P.z - last.z) >= Mu.blinkStep) {
      const fresh = !last || last.t0 !== P.dodgeT0, wake = evo().corrosiveBlink, Ev = RM().evo;
      P._blinkAt = { t0: P.dodgeT0, x: P.x, z: P.z };
      puddle('acid', P.x, P.z, Mu.blinkR * (wake ? Ev.blinkR : 1) * (syn().virulent ? RM().syn.virulent : 1), Mu.blinkT, 'p');
      if (fresh && wake) { // Acid Wake: a blast where the dodge began
        boom(P.x, P.y + 0.4, P.z, Ev.wakeR * 0.8, 0xb6ff3b);
        aoe(P.x, P.y, P.z, Ev.wakeR, Ev.wakeDmg, 3, 'special');
        logEv('acid-wake', {});
      }
    }
  }
  if (!m.redRush && !m.iceSkid) return;
  const crim = m.redRush && evo().redRush, Ev = RM().evo; // Crimson Rush: wider, harder, heals
  const r = Math.max(m.iceSkid ? 0.9 : 0.45, crim ? Ev.rushR : 0);
  for (const e of W.enemies) {
    if (e.dead || e.redRushHit === P.dodgeT0) continue;
    if (Math.hypot(e.x - P.x, e.z - P.z) > r + (e.r || 0.4)) continue;
    e.redRushHit = P.dodgeT0;
    if (m.redRush) {
      e.pT = Math.max(e.pT || 0, Mu.bleedT);
      e.pD = Math.max(e.pD || 0, Mu.bleedDps * (crim ? Ev.rushDps : 1));
      if (crim) run.hp = Math.min(st.maxHp, run.hp + Ev.rushHeal);
    }
    if (m.iceSkid) sliceFreeze(e, Mu.skidFreezeT);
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
    pickMutation, rerollPick, chooseDoor,
    doors: () => (run.slice ? run.slice.doors.slice() : []),
    restartSlice,
    spawnElite,
    combo: () => (run.slice ? { combo: run.slice.combo, tier: run.slice.comboTier, mul: comboMul(), best: run.slice.stats.bestCombo, t: run.slice.comboT } : null),
    synergy: () => run.syn || synergyFor([]),
    runStats: () => (run.slice ? runStats() : null),
    runMeta: { load: loadMeta, reset: resetMeta, buy, shop: shopItems, pool: poolIds },
    runMusic: runMusicState,
    rooms: () => ROOMS.map(r => ({ name: r.name, waves: r.waves.length, elites: r.elites.length, types: [...new Set(r.waves.flat().map(p => p.type))] })),
    tryStartGnaw, cancelGnaw, freshCorpseNear,
    frenzyMul, triggerFrenzy: () => { if (isRunMode()) triggerFrenzy(); },
    tryStartDodge, dodgeTune, dodgeAllowsAttack, cancelWindows, invState,
    inputLatency: () => ({ ...latencies }),
    events: () => evLog.slice(),
    hasClip: (name, cls) => !clipBlocked(name) && has(`${cls || run.cls || 'tank'}_${name}`, 'heroes'),
    noteInput, bufferInput, clearAllBuffers, attackBuffered, setDodgeDirHook,
    // Test helpers: wipe a room's wave and force the pick / boss.
    skipToPick() { if (!isRunMode()) return; const s = run.slice; if (s.phase === 'combat') roomCleared(); s.phase = 'clearing'; openMutationPick(false); },
    skipToBoss() { if (!isRunMode()) return; run.slice.room = RM().rooms; loadSliceRoom(); },
    /** QA: rarity of the 3 cards an Elite Lair pick (or a normal pick) would show, n draws. */
    draftRarities(elite, n = 1) { if (!isRunMode()) return []; const out = []; for (let i = 0; i < n; i++) out.push(drawChoices(!!elite).map(m => m.rarity)); return out; },
    skipToRoom(n) { if (!isRunMode()) return; run.slice.room = Math.max(0, Math.min(RM().rooms, n | 0)); loadSliceRoom(); },
    /** Kill every wave of the current room (waves spawn as the last one empties). */
    clearRoom() {
      if (!isRunMode()) return;
      const s = run.slice;
      for (let i = 0; i < 8 && s.phase === 'combat'; i++) {
        for (const e of liveWave()) if (!e.boss) kill(e);
        s.waveAt = -99;
        tickRunMode(0);
      }
    },
    setReward(k) { if (isRunMode()) run.slice.reward = k; },
    hazState, waterAt,
  };
}

/** Handle 1–3 / R / Enter on run-mode overlay screens. Returns true if consumed. */
export function handleSliceKey(code) {
  if (!isRunMode()) return false;
  const s = run.slice;
  if (G.state === 'mutate' && s && s.phase === 'picking') {
    const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(code);
    if (i >= 0) { pickMutation(i); return true; }
    if (code === 'KeyR') { rerollPick(); return true; }
  }
  if (G.state === 'mutate' && s && s.phase === 'doors') {
    const i = ['Digit1', 'Digit2'].indexOf(code);
    if (i >= 0) { chooseDoor(i); return true; }
  }
  if ((G.state === 'dead' || G.state === 'done') && (code === 'KeyR' || code === 'Enter')) {
    restartSlice();
    return true;
  }
  return false;
}
