// The horde: spawning (threat-scaled, corrupted elites, mutated sewer mobs),
// movement helpers, telegraphed attack patterns per mob type, and the
// per-frame enemy update.

import { rand, randi, clamp, angD, pick, keep, TAU, PI2 } from '../core/util.js';
import { G, P, W, run, st } from '../core/state.js';
import { scene } from '../render/renderer.js';
import { fx, puff, spark, blood, dnum, swipeFx, floorMarker, floorPathMarker, activeMarkers } from '../fx/fx.js';
import { sfx } from '../audio/audio.js';
import { banner } from '../ui/hud.js';
import { M, G as GRAV, toW, tileAt, floorY, solidFor, flowDir, collideBody, DRY, freeSpot, nearFree } from '../world/grid.js';
import { EN, isSewer } from '../data/world.js';
import { CORRUPT } from '../data/items.js';
import { glob } from '../combat/arsenal.js';
import { hit, hurtP, kill, } from '../combat/combat.js';
import { addXP } from '../game/progress.js';
import { warn, puddle } from '../combat/hazards.js';
import { logAttack, logPathAttack } from '../qa/atkLog.js';
import { bossAI } from './bosses.js';
import { TUNE } from '../tuning.js';
import { enemyTotal } from '../game/coop.js';
import { thiefAI } from '../game/objectives.js';
import { ROLE_AI, tickFlee, catHunt } from './roles.js';
import { creatureMesh } from '../render/pools.js';
import { tickNest, ambientType, wakePack } from '../game/nests.js';
import { reaperAI } from '../game/reaper.js';
import { robberAI } from '../game/thieves.js';
import { puOn } from '../game/powerups.js';

const CORRUPT_KEYS = Object.keys(CORRUPT);

// ---------- spawning ----------
/**
 * Staggered roster: each mob type joins the horde at a set point in the run
 * (seconds of run time, plus 45s per cleared district), announced with a
 * banner, and fades in over a minute instead of arriving at full strength.
 */
export const ROSTER = {
  surface: [['mawling', 0], ['roach', 30], ['bat', 70], ['crow', 120], ['tick', 180], ['shieldrat', 220], ['spitter', 250], ['cat', 280], ['priest', 330], ['wasp', 360], ['ghoul', 450], ['moth', 540], ['brute', 640], ['shade', 750]],
  sewer: [['mawling', 0], ['tick', 0], ['roach', 30], ['bat', 70], ['spitter', 90], ['ghoul', 120], ['shieldrat', 150], ['bloat', 180], ['priest', 220], ['moth', 250], ['shade', 330], ['brute', 420], ['wasp', 500]],
};
const WEIGHT = { shieldrat: 1, spitter: 1.1, priest: 0.45, mawling: 4, roach: 2, bat: 1.6, crow: 2, tick: 2, cat: 1.3, wasp: 1.3, ghoul: 1.4, bloat: 1.3, moth: 1, brute: 0.8, shade: 1 };
export const INTRO = {
  mawling: ['Mawlings', 'They bite up close and pounce from mid range'],
  roach: ['Roaches', 'They swarm in packs and scale walls'],
  bat: ['Infected bats', 'They screech, then dive: roll through the dive'],
  crow: ['Crows', 'They circle overhead, swoop and throw feathers'],
  tick: ['Ticks', 'They dart in bursts and spit blood'],
  cat: ['Feral cats', 'They pounce harder when you are hurt: dodge the red ring'],
  wasp: ['Wasps', 'Jittery darts, and every third one comes straight at you'],
  ghoul: ['Ghouls', 'Slow, but their slam and poison spit hurt'],
  bloat: ['Bloats', 'They keep their distance and lob poison'],
  moth: ['Moths', 'They blink around and drop poison clouds'],
  brute: ['Brutes', 'They charge in straight lines: sidestep'],
  shade: ['Shades', 'They blink behind you: keep moving'],
  shieldrat: ['Lidbearers', 'Their lids block hits from the front: get behind them, or hit them as they bash'],
  spitter: ['Gob Spitters', 'They hang back and spit acid: close in, they hop away slowly'],
  priest: ['Rot Priests', 'They heal the horde around them: kill them first'],
};
const rosterClock = () => (run.time || 0) + (run.tier || 0) * 45;
const roster = () => ROSTER[isSewer() ? 'sewer' : 'surface'];

export function pickType() {
  const t = rosterClock(), TL = run.T || 0, mix = {};
  for (const [k, at] of roster()) {
    if (t < at) continue;
    const ramp = clamp((t - at) / 60, 0.15, 1), heavy = k === 'brute' || k === 'ghoul' || k === 'shade' ? 1 + Math.min(1, TL * 0.05) : 1;
    mix[k] = WEIGHT[k] * ramp * heavy;
  }
  let tot = 0;
  for (const k in mix) tot += mix[k];
  let r = Math.random() * tot;
  for (const k in mix) { r -= mix[k]; if (r <= 0) return k; }
  return 'mawling';
}

/**
 * o.elite forces a corrupted elite, o.plain forbids one, o.sc scales the body,
 * o.corrupt picks a specific corruption.
 */
export function spawnEnemy(type, x, z, o = {}) {
  // The ghoul and the bat are cut from the run's roster: nothing (waves, splitters, summons, ambient) spawns them in run mode.
  if (run.mode === 'run' && (type === 'ghoul' || type === 'bat' || type === 'tick')) return null;
  if (enemyTotal() >= 220 && !o.force) return null; // story-critical spawns (thief, champion, bounty) ignore the cap
  const D = EN[type], r0 = Math.min(1.2, (D.r || 0.5) * (o.sc || 1));
  // A walker that would appear inside a car, crate or bin on the street steps out to the nearest clear floor.
  // Dry floor only: freeSpot rejects every wet tile and hole, so checking those moved water and pit spawns onto dry floor (P30-4).
  if (!D.fly && !o.roof && DRY(tileAt(x, z)) && !freeSpot(x, z, r0)) { const f = nearFree(x, z, r0, o.force ? 8 : 4); if (f) [x, z] = f; else if (!o.force) return null; }
  const gy = floorY(x, z);
  if (gy > 1.2 && !D.fly && !o.roof) return null;
  const sewer = isSewer();
  const Z = TUNE.zone, eliteP = run.time - (run.dStart || 0) < 60 ? 0 : Math.min(Z.eliteMax * (run.eliteM || 1), (Z.eliteBase + (run.T || 0) * Z.elitePerThreat + (sewer ? 0.05 : 0)) * (run.eliteM || 1));
  const el = !o.plain && (!!o.elite || Math.random() < eliteP);
  const mut = sewer;
  const hpm = (run.hpM || 1) * (run.powHp || 1) * (el ? 2 : 1) * (mut ? 1.5 : 1), sc = (D.sc || 1) * (el ? 1.3 : 1) * (o.sc || 1);
  const e = {
    type, x, y: D.fly ? gy + 2.2 : gy, z, vx: 0, vy: 0, vz: 0, kx: 0, kz: 0,
    hp: D.hp * hpm * (o.sc ? o.sc : 1) * (o.hpMul || 1), maxHp: D.hp * hpm * (o.sc ? o.sc : 1) * (o.hpMul || 1), mini: !!o.mini, name: o.name,
    spd: D.spd * rand(0.9, 1.1) * (run.spdM || 1) * (mut ? 1.1 : 1), dmg: D.dmg * (run.dmgM || 1) * 1.25 * (mut ? 1.25 : 1),
    r: D.r * (el ? 1.3 : 1) * (o.sc || 1), h: D.h * (el ? 1.3 : 1) * (o.sc || 1), sc, xp: D.xp * (el ? 4 : 1),
    fly: D.fly, col: D.col, blood: D.blood, flash: 0, slow: 0, atk: rand(1, 2.5), ph: rand(0, 6), ang: rand(0, TAU),
    born: run.time || 0, elite: el, mut, corrupt: el ? o.corrupt || pick(CORRUPT_KEYS) : null, bar: D.bar || el,
    pT: 0, pD: 0, bT: 0, bD: 0, dT: 0, tT: 0, lunge: 0, acid: 0, wind: 0, atkCd: 0, ward: 0, trailT: 0, wardT: 0,
    st: 'move', tt: 0, cd: rand(0.6, 1.6), jk: 0, lat: 0, oa: rand(0, TAU), ow: (Math.random() < 0.5 ? -1 : 1) * rand(0.6, 1.2),
    ax: x, az: z, hv: rand(0.3, 0.9), darts: 0, bl: rand(1.5, 3), tel: 0, mass: (D.mass || 1) * (el ? 1.5 : 1), ai: !!(MOBAI[type] || ROLE_AI[type]), flank: type === 'mawling' && Math.random() < 0.3 ? (Math.random() < 0.5 ? -1 : 1) : 0,
  };
  W.enemies.push(e);
  spark(e.x, e.y + 0.5, e.z, 1.2, el ? CORRUPT[e.corrupt].col : 0xff3a20);
  if (!o.force || o.emerge) { e.emT = 0.5; puff(e.x, e.y + 0.1, e.z, 0x5a4e44, D.fly ? 2 : 6, 2); }
  if (type === 'roach' && !o.pack) for (let i = 0; i < 3; i++) spawnEnemy('roach', x + rand(-1.5, 1.5), z + rand(-1.5, 1.5), { pack: 1, plain: true });
  return e;
}

// ---------- movement ----------
function fallChk(e, g) {
  if (!g) { e.peak = Math.max(e.peak ?? e.y, e.y); return; }
  const f = (e.peak ?? e.y) - e.y;
  e.peak = e.y;
  if (f > 2.6 && !e.dead) {
    hit(e, f * 11, null, 0, 'bonk');
    dnum(e.x, e.y + e.h + 0.4, e.z, 'SPLAT', 'crit');
    puff(e.x, e.y + 0.2, e.z, 0x9a8a7a, 8, 3);
    sfx('splat');
  }
}
export function moveBody(e, dt, vx, vz) {
  e.x += (vx + e.kx) * dt;
  e.z += (vz + e.kz) * dt;
  const py = e.y;
  e.vy -= GRAV * dt;
  e.y += e.vy * dt;
  const g = collideBody(e, py, e.r, e.h, false);
  fallChk(e, g);
  return g;
}
const slowMul = e => st.foeSpd * (e.slow > 0 ? 0.5 : 1) * (e.y < G.tideY - 0.2 ? 0.55 : 1) * ((tileAt(e.x, e.z) === 2 && e.y < -0.15) ? 0.65 : 1);

// Turn rate (rad/s) and acceleration (1/s) per body type.
const TURN = { mawling: 7, roach: 16, tick: 12, ghoul: 3.2, bloat: 2.6, brute: 2.8, cat: 8, shade: 6, ratling: 11, shieldrat: 2.1, priest: 4, lurker: 9, mimic: 6, spitter: 5 };
const ACCEL = { mawling: 7, roach: 14, tick: 14, ghoul: 3, bloat: 2.5, brute: 2.2, cat: 6, shade: 5, ratling: 10, shieldrat: 3, priest: 4, lurker: 10, mimic: 9, spitter: 6 };
/**
 * Steering: heading turns at a capped rate and speed eases in and out, so
 * heavy mobs commit to their line and skitterers whip around. (mx, mz) is a
 * unit direction. Returns whether the mob is on the ground.
 */
export function steer(e, dt, mx, mz, sp) {
  let vx = mx * sp, vz = mz * sp;
  if (sp > 0) {
    const want = Math.atan2(mx, mz);
    if (e.hd == null) { e.hd = want; e.cs = 0; }
    const tr = (TURN[e.type] || 8) * (e.elite ? 0.85 : 1), da = angD(want, e.hd);
    e.hd += clamp(da, -tr * dt, tr * dt);
    const align = Math.max(0.3, Math.cos(da));
    e.cs += (sp * align - e.cs) * Math.min(1, (ACCEL[e.type] || 8) * dt);
    vx = Math.sin(e.hd) * e.cs; vz = Math.cos(e.hd) * e.cs;
    e.ang = e.hd;
  } else e.cs = 0;
  return moveBody(e, dt, vx, vz);
}
/** Head for a point (flanking spots, cover behind the pack) instead of the rat. */
export function seekPoint(e, dt, tx, tz, sp) {
  const dx = tx - e.x, dz = tz - e.z, l = Math.hypot(dx, dz);
  if (l < 0.4) return moveBody(e, dt, 0, 0);
  return steer(e, dt, dx / l, dz / l, sp * slowMul(e) * Math.min(1, l / 1.5 + 0.3));
}
/** Scent Veil: mobs that aren't right on top of you lose the trail and mill about. */
const veiled = (e, d) => d > TUNE.powerups.veilR && !e.boss && !e.reaper && !e.pred && puOn('veil');
const wander = (e, dt) => { e.oa = (e.oa || 0) + (e.ow || 1) * dt * 0.9; return [Math.sin(e.oa), Math.cos(e.oa)]; };
export function groundChase(e, dt, sp, lat = 0) {
  const dx = P.x - e.x, dz = P.z - e.z, d = Math.hypot(dx, dz) || 1;
  const dir = flowDir(e);
  let mx, mz;
  if (veiled(e, d)) { [mx, mz] = wander(e, dt); sp *= TUNE.powerups.veilSlow; lat = 0; }
  else if (dir && d > 3) { mx = dir[0]; mz = dir[1]; } else { mx = dx / d; mz = dz / d; }
  if (lat) {
    const ox = mx;
    mx += lat * mz;
    mz -= lat * ox;
    const l = Math.hypot(mx, mz) || 1;
    mx /= l; mz /= l;
  }
  sp *= slowMul(e);
  const g = steer(e, dt, mx, mz, sp);
  if (e.hw && P.y > e.y + 0.6 && d < 8) {
    if (e.type === 'roach') e.vy = 7; // roaches scale walls like the rat does
    else if (g) e.vy = Math.sqrt(2 * GRAV * (Math.min(P.y - e.y, 6) + 1));
  }
  return g;
}
export function flyTo(e, dt, tx, ty, tz, sp) {
  const vx = tx - e.x, vz = tz - e.z, l = Math.hypot(vx, vz) || 1, s = Math.min(sp * st.foeSpd * (e.slow > 0 ? 0.5 : 1), l / Math.max(dt, 0.001));
  e.x += (vx / l * s + e.kx) * dt;
  e.z += (vz / l * s + e.kz) * dt;
  const fy = Math.max(ty, floorY(e.x, e.z) + 0.8);
  e.y += (fy - e.y) * Math.min(1, 3 * dt);
  e.vy = 0;
  collideBody(e, e.y, e.r, e.h, false);
  if (l > 0.3) e.ang = Math.atan2(vx, vz);
}

// ---------- attack building blocks (shared with bosses) ----------
/** Wind up for t seconds (flashing red), then run fn. */
/** Run mode wind-up floor by attack class: 0.4 light, 0.5 heavy, 0.8 boss (TUNE.runMode.tel). */
export function runWind(e, t) {
  if (run.mode !== 'run') return t;
  const Tel = TUNE.runMode.tel;
  return Math.max(t, e.boss ? Tel.boss : (e.heavy || e.type === 'brute' ? Tel.heavy : Tel.light));
}
/**
 * mkR = the melee damage radius, so the R38 marker under the attacker is exactly as big as the hit.
 * mkX = extra marker life for follow-up hits that land after the wind-up (a multi-hit swipe).
 */
export function wait(e, t, fn, up = 0, tk, mkR, mkX = 0) {
  tk = tk || e.tkNext || 'melee';
  e.atkLock = null;
  if (run.mode === 'run') {
    t = runWind(e, t);
    // P46-12: the damage origin and facing are locked where the attacker stands when its wind-up starts.
    // Knockback or drift during the wind-up moves the body, never the hit or its marker.
    if (tk !== 'leap' && tk !== 'shot' && tk !== 'charge' && tk !== 'area' && tk !== 'heal') e.atkLock = { x: e.x, z: e.z, y: e.y, ang: e.ang };
    // Leap, shot, charge, area, swoop and heal tells are drawn at the path / landing / damage
    // radius by the attack itself (or not at all). Melee marks under the body.
    if (tk !== 'leap' && tk !== 'shot' && tk !== 'charge' && tk !== 'area' && tk !== 'heal') {
      const R = mkR ?? (e.r || 0.5) + 1.3;
      floorMarker(e.x, floorY(e.x, e.z), e.z, R, t + mkX, { own: e });
    }
  }
  e.st = 'wind'; e.tt = t; e.tel = t; e.tel0 = t; e.act = fn; e.up = up; e.tk = tk;
}
/** Telegraph colours: red = melee, purple = projectile, yellow = area. */
export const TK_COL = { melee: 0xff2a1a, shot: 0xb050ff, area: 0xffc020 };
/** Run mode: the hit reaches exactly the marker radius (TUNE.runMode.hitSlop); campaign keeps its old slop. */
const atkInfo = e => ({ who: e.type, boss: !!e.boss, wind: e.tel0, min: runWind(e, 0) }); // QA log fields (src/qa/atkLog.js)
const hitReach = (e, R, campaign) => run.mode === 'run' ? R + TUNE.runMode.hitSlop : R + campaign;
export function bite(e, R, dmg) {
  e.lunge = 0.2;
  const hr = hitReach(e, R, e.r * 0.5), L = run.mode === 'run' && e.atkLock ? e.atkLock : e;
  logAttack('bite', L.x, L.z, hr, atkInfo(e));
  if (Math.hypot(P.x - L.x, P.z - L.z) < hr && P.y < L.y + e.h + 0.4 && P.y + 0.9 > L.y - 0.4) hurtP(dmg, e);
}
export function cone(e, R, arc, dmg) {
  const L = run.mode === 'run' && e.atkLock ? e.atkLock : e;
  swipeFx(L.ang, R, 0xff5040, R > 3, e);
  const dx = P.x - L.x, dz = P.z - L.z, hr = hitReach(e, R, 0.3);
  logAttack('cone', L.x, L.z, hr, atkInfo(e));
  if (Math.hypot(dx, dz) < hr && Math.abs(angD(Math.atan2(dx, dz), L.ang)) < arc && Math.abs(P.y - L.y) < 1.8) hurtP(dmg, e);
}
export function aimShot(e, spd, dmg, col, life = 1.2, off = 0, size = 1, at = null) {
  // Mini-bosses and champions lead you fully; the horde only partly.
  const y0 = e.y + e.h * 0.6, dd = Math.hypot(P.x - e.x, P.z - e.z), lt = Math.max(dd / spd, 0.2), k = e.mini || e.champion ? 1 : 0.6;
  const tx = at ? at.x : P.x + P.vx * lt * k, tz = at ? at.z : P.z + P.vz * lt * k, a = Math.atan2(tx - e.x, tz - e.z) + off;
  const p = glob(e.x, y0, e.z, Math.sin(a) * spd, (P.y + 0.5 - y0) / lt, Math.cos(a) * spd, dmg, col);
  p.life = life * 2;
  p.size = size;
  return p;
}
/** Actual player-hit radius of a lob (matches update.js eproj). */
export function lobHitR(size = 1.4) {
  return 0.45 + (size > 1 ? (size - 1) * 0.3 : 0);
}

export function lobFlight(e, tx, tz, spd) {
  const D = Math.hypot(tx - e.x, tz - e.z);
  return clamp(D / spd, 0.45, 1.5);
}

/** True if a live R38 ring marker of radius R is centred on (x, z). */
function markedAt(x, z, R) {
  return activeMarkers().some(m => m.kind === 'markerRing' && m.life > 0 && Math.abs(m.R - R) < 1e-6 && Math.hypot(m.x - x, m.z - z) < 0.05);
}
export function lobAt(e, tx, ty, tz, spd, dmg, col, pud, size = 1.4, ftLock = 0) {
  // ftLock: run mode, the flight time the landing marker was sized for (the attacker may have been knocked about during the wind-up).
  const y0 = e.y + e.h * 0.7, ft = ftLock || lobFlight(e, tx, tz, spd), g = GRAV * 0.55;
  const p = glob(e.x, y0, e.z, (tx - e.x) / ft, (ty + 0.3 - y0) / ft + 0.5 * g * ft, (tz - e.z) / ft, dmg, col);
  p.g = g;
  p.pud = pud;
  p.size = size;
  p.r = 0.5 + size * 0.3;
  p.life = 4;
  if (run.mode !== 'run') { fx('ring', tx, ty, tz, 1.4, TK_COL.shot, ft, 0, 0.7); return p; }
  // Run mode (R38): the lob lands, and only then hurts, at the locked target inside an lobHitR marker (update.js eproj).
  // Lobs marked at wind-up (startLob / lobVolley) already have that marker; any other lob gets one for its flight.
  const R = lobHitR(size);
  p.lobAt = { x: tx, z: tz, y: floorY(tx, tz), R };
  p.landT = ft;
  p.who = e.type; p.boss = !!e.boss;
  if (!markedAt(tx, tz, R)) floorMarker(tx, floorY(tx, tz), tz, R, ft);
  return p;
}

/**
 * Wind up, then lob one glob at each target. Run mode: every landing gets its R38 marker (lobHitR) from the start of the
 * wind-up through impact, and a glob that leaves a puddle drops it on that marked spot (P46-15).
 */
export function lobVolley(e, wind, targets, spd, dmg, col, pud, size = 1.4, stagger = 0, onLand = null) {
  const runMode = run.mode === 'run';
  if (runMode) {
    wind = runWind(e, wind);
    // Marker from the start of the wind-up through the last staggered launch and its flight, held past the landing frame.
    targets.forEach((t, i) => floorMarker(t.x, floorY(t.x, t.z), t.z, lobHitR(size), wind + i * stagger + lobFlight(e, t.x, t.z, spd), { own: e }));
  }
  const fts = targets.map(t => lobFlight(e, t.x, t.z, spd)), wind0 = wind;
  wait(e, wind, e => {
    targets.forEach((t, i) => {
      const launch = () => {
        if (e.dead) return;
        const p = lobAt(e, t.x, P.y, t.z, spd, dmg, col, pud, size, runMode ? fts[i] : 0);
        if (runMode) { p.wind = wind0; p.min = e.boss ? TUNE.runMode.tel.boss : e.heavy || e.type === 'brute' ? TUNE.runMode.tel.heavy : TUNE.runMode.tel.light; }
        if (onLand) p.onLand = onLand;
      };
      if (stagger && i && e.seq) e.seq.push({ t: i * stagger, fn: launch }); else launch();
    });
  }, 0, 'shot');
}

/** Wind up, mark the locked landing with an R38 marker through impact, then lob. */
export function startLob(e, wind, tx, ty, tz, spd, dmg, col, pud, size = 1.4) {
  const ft = lobFlight(e, tx, tz, spd);
  if (run.mode === 'run') {
    wind = runWind(e, wind);
    floorMarker(tx, floorY(tx, tz), tz, lobHitR(size), wind + ft, { own: e });
  }
  wait(e, wind, e => lobAt(e, tx, ty, tz, spd, dmg, col, pud, size, run.mode === 'run' ? ft : 0), 0, 'shot');
}
export function pounceAt(e, wind, dur, hgt, dmg, R, after, target, roof) {
  let tx = target ? target.x : P.x + P.vx * wind * 0.5, tz = target ? target.z : P.z + P.vz * wind * 0.5;
  if (!roof && solidFor(tileAt(tx, tz), false) && floorY(tx, tz) > P.y + 0.5) { tx = P.x; tz = P.z; }
  const ty = floorY(tx, tz);
  if (run.mode === 'run') {
    wind = runWind(e, wind);
    floorMarker(tx, ty, tz, R, wind + dur, { own: e }); // the shared marker code holds it through the landing frame, when damage resolves
  } else {
    fx('warn', tx, ty, tz, R, 0xff7a1a, wind + dur, 0, 0.45);
    fx('ring', tx, ty, tz, R, 0xff4a2a, wind + dur, 0, 0.9);
  }
  wait(e, wind, e => {
    Object.assign(e, {
      st: 'leap', tt: dur, lt: dur, sx: e.x, sy: e.y, sz: e.z, tx, ty, tz, lh: hgt,
      land: e => {
        puff(e.x, e.y + 0.2, e.z, 0x9a8a7a, 6, 2);
        const hr = hitReach(e, R, 0.3), lx = run.mode === 'run' ? e.tx : e.x, lz = run.mode === 'run' ? e.tz : e.z; // locked landing = marker centre
        if (dmg) logAttack('pounce', lx, lz, hr, atkInfo(e));
        if (dmg && Math.hypot(P.x - lx, P.z - lz) < hr && Math.abs(P.y - e.y) < 1.6) hurtP(dmg, e);
        if (after && !e.dead) after(e);
      },
    });
  }, 0, 'leap');
}
/** `aim(e)` may return a heading (bosses lead you); `bounces` ricochets off walls, re-aiming each time. */
/** True if (x, z) is inside a locked charge lane (the R38 path marker's rectangle). */
function inLane(c, x, z) {
  if (!c) return false;
  const rx = x - c.sx, rz = z - c.sz, u = rx * c.dx + rz * c.dz, v = Math.abs(-rx * c.dz + rz * c.dx);
  return u >= 0 && u <= c.len && v <= c.half;
}
export function chargeStart(e, wind, spd, dur, aim, bounces = 0) {
  if (run.mode === 'run') {
    const Tel = TUNE.runMode.tel;
    wind = Math.max(wind, e.boss ? Tel.boss : Tel.heavy);
    const a = aim ? aim(e) : Math.atan2(P.x - e.x, P.z - e.z);
    e.chargeA = a;
    const dist = spd * dur;
    const half = (e.r || 1) + 0.6; // hit check is e.r + 0.6; outline = damage radius
    floorPathMarker(e.x, floorY(e.x, e.z), e.z, Math.sin(a), Math.cos(a), dist, half * 2, wind + dur, { own: e });
    e.chargePath = { sx: e.x, sz: e.z, dx: Math.sin(a), dz: Math.cos(a), len: dist, half }; // P46-12: the hit only lands inside this marked lane
  } else {
    fx('ring', e.x, e.y, e.z, e.r + 1.2, 0xff3a20, wind, 0, 0.9);
  }
  wait(e, wind, e => {
    const a = (run.mode === 'run' && e.chargeA != null) ? e.chargeA : (aim ? aim(e) : Math.atan2(P.x - e.x, P.z - e.z));
    Object.assign(e, { st: 'charge', tt: dur, ct: dur, cx: Math.sin(a), cz: Math.cos(a), cs: spd, hitP: 0, bounces, reaim: aim });
  }, 0, 'charge');
}
export function swoop(e, dur, lock = null) {
  // Run mode: the pass is aimed at the point locked when the wind-up began and hits there (marker = damage circle, P46-2).
  const px = lock ? lock.x : P.x, py = (lock ? lock.y : P.y) + 0.5, pz = lock ? lock.z : P.z, p0 = [e.x, e.y, e.z], p2 = [px + (px - e.x), py + 4, pz + (pz - e.z)];
  Object.assign(e, { st: 'swoop', tt: dur, lt: dur, hitP: 0, lock, p0, p2, c: [2 * px - (p0[0] + p2[0]) / 2, Math.max(2 * py - (p0[1] + p2[1]) / 2, floorY(px, pz) + 0.3), 2 * pz - (p0[2] + p2[2]) / 2] });
}

/** Shared state machine for wind-ups, leaps, charges, dives, swoops and darts. Returns true if it moved the mob. */
export function mobState(e, dt, dx, dz, depth = 0) {
  if (e.stun > 0) { e.stun -= dt; if (!e.fly) moveBody(e, dt, 0, 0); return true; }
  if (e.st === 'wind') {
    e.tt -= dt;
    e.tel = Math.max(0, e.tt);
    if (e.fly) { e.y += e.up * dt; collideBody(e, e.y, e.r, e.h, false); } else moveBody(e, dt, 0, 0);
    e.ang += angD(Math.atan2(dx, dz), e.ang) * Math.min(1, 8 * dt);
    if (e.tt <= 0) {
      const over = -e.tt; // P46-13: time past the end of the wind-up carries into the next phase
      e.st = 'move'; e.tel = 0; const f = e.act; e.act = null; if (f && !e.dead) f(e);
      if (run.mode === 'run' && over > 1e-9 && depth < 4 && !e.dead && !(e.stun > 0) && e.st !== 'move' && e.st !== 'wind') mobState(e, over, dx, dz, depth + 1);
      else if (run.mode === 'run' && over > 1e-9) e.carryT = over; // boss gulp / burrow pick it up (bosses.js)
    }
    return true;
  }
  if (e.st === 'leap') {
    e.tt -= dt;
    const u = clamp(1 - e.tt / e.lt, 0, 1);
    e.x = e.sx + (e.tx - e.sx) * u;
    e.z = e.sz + (e.tz - e.sz) * u;
    e.y = e.sy + (e.ty - e.sy) * u + Math.sin(Math.PI * u) * e.lh;
    e.ang = Math.atan2(e.tx - e.sx, e.tz - e.sz);
    if (e.tt <= 0) { const over = -e.tt; e.y = e.ty; e.vy = 0; e.peak = e.y; e.st = 'move'; const f = e.land; e.land = null; if (f) f(e); if (run.mode === 'run' && over > 1e-9 && depth < 4 && !e.dead && e.st !== 'move' && e.st !== 'leap') mobState(e, over, dx, dz, depth + 1); }
    return true;
  }
  if (e.st === 'charge') {
    e.tt -= dt;
    moveBody(e, dt, e.cx * e.cs, e.cz * e.cs);
    e.ang = Math.atan2(e.cx, e.cz);
    if (Math.random() < 0.4) puff(e.x, e.y + 0.2, e.z, 0x8a7a6a, 1, 2);
    if (!e.hitP && Math.hypot(P.x - e.x, P.z - e.z) < e.r + 0.6 && Math.abs(P.y - e.y) < 1.6 && (run.mode !== 'run' || inLane(e.chargePath, P.x, P.z))) { e.hitP = 1; logPathAttack('charge', (e.r + 0.6) * 2, atkInfo(e)); hurtP(e.dmg * 1.3, e); }
    if (e.hw && e.bounces > 0) {
      // Ricochet: bounce off the wall and come again at where the rat is heading.
      e.bounces--;
      const a = e.reaim ? e.reaim(e) : Math.atan2(P.x - e.x, P.z - e.z);
      e.cx = Math.sin(a); e.cz = Math.cos(a); e.tt = e.ct; e.hitP = 0;
      e.x += e.cx * 0.6; e.z += e.cz * 0.6;
      G.shake = Math.max(G.shake, 0.25);
      puff(e.x, e.y + 1, e.z, 0x9a8a7a, 8, 3);
      return true;
    }
    if (e.tt <= 0 || e.hw) {
      if (e.hw) { e.stun = e.boss ? 0.9 : 0.7; G.shake = Math.max(G.shake, 0.2); puff(e.x, e.y + 1, e.z, 0x9a8a7a, 8, 3); }
      e.st = 'move';
      if (e.onChargeEnd) { const f = e.onChargeEnd; e.onChargeEnd = null; f(e); }
    }
    return true;
  }
  if (e.st === 'dive') {
    e.tt -= dt;
    const vx = e.tx - e.x, vy = e.ty - e.y, vz = e.tz - e.z, l = Math.hypot(vx, vy, vz) || 1, sp = e.diveSp || 24;
    e.x += vx / l * sp * dt; e.y += vy / l * sp * dt; e.z += vz / l * sp * dt;
    e.pitch = 0.9;
    e.ang = Math.atan2(vx, vz);
    if (!e.hitP && Math.hypot(P.x - e.x, P.z - e.z) < e.r + 0.7 && Math.abs(P.y + 0.5 - e.y) < 1.2 + (e.boss ? 1 : 0)) { e.hitP = 1; hurtP(e.dmg * 1.3, e); }
    if (l < 0.7 || e.tt <= 0 || e.y <= floorY(e.x, e.z) + 0.2) {
      e.st = 'rise'; e.tt = 0.8; e.pitch = 0;
      puff(e.x, e.y, e.z, 0x9a8a7a, 5, 2);
      if (e.onDiveEnd) { const f = e.onDiveEnd; e.onDiveEnd = null; f(e); }
    }
    return true;
  }
  if (e.st === 'rise') {
    e.tt -= dt;
    e.pitch = -0.4;
    flyTo(e, dt, e.x - dx * 0.3, P.y + 4.5, e.z - dz * 0.3, e.spd * 1.2);
    if (e.tt <= 0) { e.st = 'move'; e.pitch = 0; }
    return true;
  }
  if (e.st === 'swoop') {
    e.tt -= dt;
    const u = clamp(1 - e.tt / e.lt, 0, 1), a = (1 - u) * (1 - u), b = 2 * (1 - u) * u, c = u * u, q = i => a * e.p0[i] + b * e.c[i] + c * e.p2[i], ox = e.x, oz = e.z;
    e.x = q(0); e.y = q(1); e.z = q(2);
    e.ang = Math.atan2(e.x - ox, e.z - oz);
    e.roll = Math.sin(u * Math.PI) * 0.9;
    if (e.lock) {
      // Run mode: the strike resolves once, as the crow crosses the locked point, inside exactly the marker circle.
      if (!e.hitP && u >= 0.5) {
        e.hitP = 1;
        const L = e.lock, hr = TUNE.runMode.swoop.r;
        logAttack('swoop', L.x, L.z, hr, atkInfo(e));
        if (Math.hypot(P.x - L.x, P.z - L.z) < hr && Math.abs(P.y - L.y) < 1.6) hurtP(e.dmg, e);
      }
    } else if (!e.hitP && Math.hypot(P.x - e.x, P.z - e.z) < e.r + 0.8 && Math.abs(P.y + 0.5 - e.y) < 1.3 + (e.boss ? 1 : 0)) { e.hitP = 1; hurtP(e.dmg, e); }
    if (e.tt <= 0) { e.st = 'move'; e.roll = 0; e.lock = null; }
    return true;
  }
  if (e.st === 'dart') {
    e.tt -= dt;
    e.x += e.cx * dt;
    e.z += e.cz * dt;
    e.y += (e.dy - e.y) * Math.min(1, 8 * dt);
    collideBody(e, e.y, e.r, e.h, false);
    if (!e.hitP && Math.hypot(P.x - e.x, P.z - e.z) < e.r + 0.5 && Math.abs(P.y + 0.5 - e.y) < 1) { e.hitP = 1; hurtP(e.dmg, e); }
    if (e.tt <= 0) { e.st = 'move'; e.hv = rand(0.35, 0.9); }
    return true;
  }
  return false;
}

/** Scattered by the shriek: flee up and away for a few seconds. */
function scattered(e, dt, dx, dz, d) {
  if (!(e.scatterT > 0)) return false;
  e.scatterT -= dt;
  flyTo(e, dt, e.x - dx / d * 10, Math.max(P.y, 0) + 9, e.z - dz / d * 10, e.spd * 1.8);
  return true;
}

/** Per-type AI: movement style plus a set of attacks chosen by distance (and sometimes the rat's HP). */
export const MOBAI = {
  mawling(e, dt, dx, dz, d, sp) {
    e.jk -= dt;
    if (e.jk <= 0) { e.jk = rand(0.3, 0.8); e.lat = rand(-1.2, 1.2); }
    // Flankers circle round behind you before they commit.
    if (e.flank && d < 12 && d > 2.6) { const a = P.facing + Math.PI + e.flank * 0.9; seekPoint(e, dt, P.x + Math.sin(a) * 3.2, P.z + Math.cos(a) * 3.2, sp * 1.15); }
    else groundChase(e, dt, sp, d < 7 ? e.lat : e.lat * 0.3);
    if (e.cd <= 0) {
      if (d < 1.7) { e.cd = 1; wait(e, 0.26, e => bite(e, 1.5, e.dmg), 0, undefined, 1.5); }
      else if (d > 2.5 && d < 5.5 && Math.random() < 0.45) { e.cd = 2.2; pounceAt(e, 0.4, 0.42, 1.8, e.dmg * 1.2, 1.4); }
      else e.cd = 0.3;
    }
  },
  roach(e, dt, dx, dz, d, sp) {
    e.jk -= dt;
    if (e.jk <= 0) { e.jk = rand(0.07, 0.2); e.lat = rand(-2.4, 2.4); }
    groundChase(e, dt, sp, d < 3 ? e.lat * 0.4 : e.lat);
    if (e.cd <= 0 && d < e.r + 0.8) {
      e.cd = 0.8;
      if (run.mode === 'run') wait(e, TUNE.runMode.tel.light, e => bite(e, 0.9, e.dmg), 0, undefined, 0.9);
      else bite(e, 0.9, e.dmg);
    }
  },
  tick(e, dt, dx, dz, d, sp) {
    e.jk -= dt;
    if (e.jk <= 0) { e.dash = !e.dash; e.jk = e.dash ? rand(0.18, 0.34) : rand(0.08, 0.22); e.lat = rand(-1.8, 1.8); }
    if (e.dash) groundChase(e, dt, sp * 2.1, e.lat); else moveBody(e, dt, 0, 0);
    if (e.cd <= 0) {
      if (d < 3.6) { e.cd = 1.5; pounceAt(e, 0.22, 0.34, 1.3, e.dmg, 1.2); }
      else if (d < 9 && Math.random() < 0.35) { e.cd = 2; wait(e, 0.25, e => aimShot(e, 14, e.dmg * 0.7, 0xc01818), 0, 'shot'); }
      else e.cd = 0.4;
    }
  },
  ghoul(e, dt, dx, dz, d, sp) {
    groundChase(e, dt, sp, Math.sin(G.time * 1.3 + e.ph) * 0.7);
    if (e.cd <= 0) {
      if (d < 2.3) { e.cd = 1.5; wait(e, 0.38, e => cone(e, 2.8, 1, e.dmg), 0, undefined, 2.8); }
      else if (d < 3.6 && Math.random() < 0.4) { e.cd = 3.2; warn(e.x, e.z, 3.4, runWind(e, 0.75), e.dmg * 1.2, { y: e.y, kb: 1, own: e }); wait(e, 0.75, null, 0, 'area'); }
      else if (d < 8 && Math.random() < 0.5) { e.cd = 3; wait(e, 0.5, e => { for (let k = -2; k <= 2; k++) { const p = aimShot(e, 8, e.dmg * 0.6, 0x9ad040, 1, k * 0.2); p.pud = 'poison'; } }, 0, 'shot'); }
      else e.cd = 0.5;
    }
  },
  bloat(e, dt, dx, dz, d, sp) {
    if (d < 6) groundChase(e, dt, -sp * 0.8, 0.5);
    else if (d > 11) groundChase(e, dt, sp, 0);
    else { const a = Math.atan2(dx, dz) + PI2 * (e.ph > 3 ? 1 : -1); moveBody(e, dt, Math.sin(a) * sp * 0.7, Math.cos(a) * sp * 0.7); }
    e.ang = Math.atan2(dx, dz);
    if (e.cd <= 0) {
      if (d < 4.2 && Math.random() < 0.45) { e.cd = 3; chargeStart(e, 0.5, 13, 0.6); }
      else if (d < 17) { e.cd = 2.3; startLob(e, 0.35, P.x + P.vx * 0.6, P.y, P.z + P.vz * 0.6, 11, e.dmg, 0x9be06a, 'poison'); }
      else e.cd = 0.5;
    }
  },
  brute(e, dt, dx, dz, d, sp) {
    groundChase(e, dt, sp, 0);
    if (e.cd <= 0) {
      if (d < 3.4) { e.cd = 2.6; warn(e.x, e.z, 3.9, runWind(e, 0.75), e.dmg * 1.2, { y: e.y, kb: 1, own: e }); wait(e, 0.75, null, 0, 'area'); }
      else if (d > 4 && d < 13 && Math.random() < 0.55) { e.cd = 3.4; chargeStart(e, 0.65, 17, 0.85); }
      else if (d > 6 && Math.random() < 0.5) { e.cd = 3; startLob(e, 0.55, P.x, P.y, P.z, 13, e.dmg, 0x7a6a5a, null, 2.4); }
      else e.cd = 0.5;
    }
  },
  // Feral cat: telegraphed pounce, a two-hit swipe up close, hairballs at range — more pounces when the rat is hurt.
  cat(e, dt, dx, dz, d, sp) {
    const low = run.hp < st.maxHp * 0.4;
    if (catHunt(e, dt, d)) return;
    groundChase(e, dt, sp * (d > 6 ? 1.15 : 0.75), d < 6 ? Math.sin(G.time * 2.2 + e.ph) * 1.1 : 0);
    if (e.cd <= 0) {
      if (d < 2) { e.cd = 1.2; wait(e, 0.24, e => { cone(e, 2.2, 1.1, e.dmg); wait(e, 0.16, e => cone(e, 2.2, 1.1, e.dmg * 0.8), 0, undefined, 2.2); }, 0, undefined, 2.2); }
      else if (d < 9 && (low || Math.random() < 0.55)) { e.cd = low ? 1.6 : 2.3; pounceAt(e, 0.48, 0.5, 2.4, e.dmg * 1.4, 1.8); }
      else if (d > 4) {
        e.cd = 2.4;
        const n = low ? 3 : 1, shots = [];
        for (let i = 0; i < n; i++) shots.push([P.x + P.vx * 0.5 + rand(-1.5, 1.5) * i, P.y, P.z + P.vz * 0.5 + rand(-1.5, 1.5) * i]);
        lobVolley(e, 0.4, shots.map(s => ({ x: s[0], z: s[2] })), 10, e.dmg * 0.8, 0xa08060, null, 1.6);
      }
      else e.cd = 0.3;
    }
  },
  // Infected bat: sine-wave weave, screech then dive-bomb, or a sonic screech ring that slows.
  bat(e, dt, dx, dz, d, sp) {
    if (scattered(e, dt, dx, dz, d)) return;
    const a = Math.atan2(dx, dz), w = Math.cos(G.time * 5 + e.ph) * 1.7, f = d > 2.5 ? 1 : -0.6;
    const vx = (Math.sin(a) * f + Math.cos(a) * w) * sp, vz = (Math.cos(a) * f - Math.sin(a) * w) * sp;
    e.x += (vx * st.foeSpd + e.kx) * dt;
    e.z += (vz * st.foeSpd + e.kz) * dt;
    const ty = Math.max(P.y, floorY(e.x, e.z)) + 1.6 + Math.sin(G.time * 4.3 + e.ph) * 1.1;
    e.y += (ty - e.y) * Math.min(1, 3 * dt);
    collideBody(e, e.y, e.r, e.h, false);
    e.ang = Math.atan2(vx, vz);
    if (e.cd <= 0) {
      if (d < 10 && Math.random() < 0.55) {
        e.cd = 2.6; sfx('screech');
        const tx = P.x, ty = P.y + 0.5, tz = P.z;
        let wind = 0.5;
        if (run.mode === 'run') {
          wind = runWind(e, wind);
          floorMarker(tx, floorY(tx, tz), tz, (e.r || 0.5) + 0.7, wind + 0.9, { own: e });
        }
        wait(e, wind, e => {
          if (run.mode !== 'run') fx('ring', tx, floorY(tx, tz), tz, 1.4, 0xff3a20, 0.45, 0, 0.9);
          Object.assign(e, { st: 'dive', tt: 0.9, tx, ty, tz, hitP: 0 });
        }, 3.5);
      } else if (d < 6) { e.cd = 4; sfx('screech'); warn(e.x, e.z, 4.4, runWind(e, 0.85), e.dmg * 0.9, { y: Math.min(e.y - 1, P.y), slow: 1, col: 0xffb040, own: e }); wait(e, 0.85, null, 0, 'area'); }
      else e.cd = 0.4;
    }
  },
  // Territorial crow: erratic orbit that flips direction, swoops through you, or a three-feather volley.
  crow(e, dt, dx, dz, d, sp) {
    if (scattered(e, dt, dx, dz, d)) return;
    e.oa += dt * e.ow * (1 + 0.5 * Math.sin(G.time * 0.9 + e.ph));
    if (Math.random() < dt * 0.35) e.ow *= -1;
    const r = 6.5 + Math.sin(G.time * 0.7 + e.ph) * 2.5;
    flyTo(e, dt, P.x + Math.sin(e.oa) * r, Math.max(P.y, 0) + 3.4 + Math.sin(G.time * 2.6 + e.ph) * 1.2, P.z + Math.cos(e.oa) * r, sp * 1.7);
    if (e.cd <= 0) {
      if (d < 13 && Math.random() < 0.6) {
        e.cd = 2.4; sfx('caw');
        if (run.mode === 'run') {
          const w = runWind(e, 0.35), lock = { x: P.x, y: P.y, z: P.z }, R = TUNE.runMode.swoop.r, dur = 1;
          floorMarker(lock.x, floorY(lock.x, lock.z), lock.z, R, w + dur * 0.5, { own: e }); // lasts until the crow crosses the locked point
          wait(e, w, e => swoop(e, dur, lock), 0, 'leap');
        } else wait(e, 0.35, e => swoop(e, 1));
      }
      else if (d < 16) { e.cd = 2.8; wait(e, 0.3, e => { for (let k = -1; k <= 1; k++) aimShot(e, 19, e.dmg * 0.6, 0x3a3040, 0.9, k * 0.18, 0.7); }, 0, 'shot'); }
      else e.cd = 0.4;
    }
  },
  // Moth: lissajous drift around a lagging anchor, poison dust clouds, blink-teleports.
  moth(e, dt, dx, dz, d, sp) {
    e.ax += (P.x - e.ax) * Math.min(1, 0.5 * dt);
    e.az += (P.z - e.az) * Math.min(1, 0.5 * dt);
    const q = G.time * 1.4 + e.ph;
    flyTo(e, dt, e.ax + Math.sin(q) * 4.5, Math.max(P.y, 0) + 2.2 + Math.sin(q * 2.3) * 1.2, e.az + Math.sin(q * 2) * 3, sp * 2.2);
    e.roll = Math.sin(q * 3) * 0.5;
    if (e.cd <= 0) {
      if (d < 11 && Math.random() < 0.55) { e.cd = 3.2; const tx = P.x + P.vx * 0.4, tz = P.z + P.vz * 0.4; warn(tx, tz, 2.3, 0.75, e.dmg * 0.6, { col: 0x9ad040, fn: () => puddle('poison', tx, tz, 2.3, 5, 'e') }); }
      else { e.cd = 2; puff(e.x, e.y, e.z, 0xd8d0b0, 8, 2); const a = rand(0, TAU); e.x += Math.sin(a) * 5; e.z += Math.cos(a) * 5; e.ax = e.x; e.az = e.z; puff(e.x, e.y, e.z, 0xd8d0b0, 8, 2); }
    }
  },
  // Wasp: jittery hover with instant darts — every third dart goes straight for you.
  wasp(e, dt, dx, dz, d) {
    e.hv -= dt;
    const ty = Math.max(P.y, 0) + 1.6 + Math.sin(G.time * 9 + e.ph) * 0.15;
    e.x += (rand(-2, 2) + e.kx) * dt;
    e.z += (rand(-2, 2) + e.kz) * dt;
    e.y += (ty - e.y) * Math.min(1, 4 * dt);
    collideBody(e, e.y, e.r, e.h, false);
    e.ang += angD(Math.atan2(dx, dz), e.ang) * Math.min(1, 6 * dt);
    if (e.hv <= 0) {
      e.darts++;
      let tx, tz;
      if (e.darts % 3 === 0) { tx = P.x + dx / d * 3; tz = P.z + dz / d * 3; }
      else { const a = rand(0, TAU), r = rand(2, 5); tx = P.x + Math.sin(a) * r; tz = P.z + Math.cos(a) * r; }
      let vx = (tx - e.x) / 0.22, vz = (tz - e.z) / 0.22;
      const l = Math.hypot(vx, vz);
      if (l > 45) { vx *= 45 / l; vz *= 45 / l; }
      Object.assign(e, { st: 'dart', tt: 0.22, cx: vx, cz: vz, dy: ty, hitP: 0 });
      return;
    }
    if (e.cd <= 0 && d < 14) { e.cd = 1.9; wait(e, 0.28, e => aimShot(e, 20, e.dmg * 0.7, 0xf0d040, 0.8, 0, 0.7), 0, 'shot'); }
  },
  // Shade: weaving approach, blinks behind you and slashes, or fires a slow homing hex.
  shade(e, dt, dx, dz, d, sp) {
    groundChase(e, dt, sp * 0.8, Math.sin(G.time * 3 + e.ph) * 1.6);
    e.bl -= dt;
    if (e.bl <= 0 && d < 22) {
      e.bl = rand(2.2, 3.6) / (run.atkM || 1);
      puff(e.x, e.y + 0.5, e.z, 0x2a1a3a, 10, 2.5);
      for (let i = 0; i < 6; i++) {
        const a = P.facing + Math.PI + rand(-0.9, 0.9), r = rand(1.8, 3), x = P.x + Math.sin(a) * r, z = P.z + Math.cos(a) * r, fy = floorY(x, z);
        if (Math.abs(fy - P.y) < 1.2) { e.x = x; e.z = z; e.y = fy; e.vy = 0; break; }
      }
      puff(e.x, e.y + 0.5, e.z, 0x6a3a9a, 10, 2.5);
      spark(e.x, e.y + 0.6, e.z, 1.2, 0xb080ff);
      wait(e, 0.4, e => cone(e, 2.2, 1.2, e.dmg), 0, undefined, 2.2);
    } else if (e.cd <= 0 && d > 5 && d < 16) {
      e.cd = 3;
      wait(e, 0.45, e => { const p = aimShot(e, 7, e.dmg * 0.8, 0x8040c0, 3); p.home = 1; }, 0, 'shot');
    }
  },
};

/** Knocked-back mobs smash into each other for collateral damage (the bonk). */
function bonkPair(a, b) {
  if (!(a.bonk > 0) || b.heavy || b.boss || b.type === 'nest') return;
  const sp = Math.hypot(a.kx, a.kz);
  if (sp < 5) return;
  const ang = Math.atan2(b.x - a.x, b.z - a.z);
  a.bonk = 0;
  a.kx *= 0.5;
  a.kz *= 0.5;
  hit(b, sp * 2.2, ang, sp * 0.35, 'bonk');
  b.bonk = 0.4;
  spark((a.x + b.x) / 2, a.y + 0.6, (a.z + b.z) / 2, 1.2);
  if (Math.random() < 0.5) dnum(b.x, b.y + b.h + 0.4, b.z, 'BONK', 'crit');
  G.shake = Math.max(G.shake, 0.12);
}

// ---------- predators (big patrol cats) ----------
export function addPred(path, o = {}) {
  const mesh = creatureMesh(o.geo || 'cat');
  mesh.scale.setScalar(o.sc || 1.6);
  mesh.castShadow = true;
  scene.add(mesh);
  const s = path[0], [x, z] = nearFree(toW(s % M.W), toW((s / M.W) | 0), 1, 6) || [toW(s % M.W), toW((s / M.W) | 0)], hp = (o.hp || 700) * (1 + run.tier * 0.6) * (run.hpM || 1);
  const e = { type: 'brute', pred: true, mesh, path, pi: 0, mode: 'patrol', lost: 0, x, y: 0, z, vx: 0, vy: 0, vz: 0, kx: 0, kz: 0, hp, maxHp: hp, spd: o.spd || 2.6, dmg: o.dmg || 26, r: o.r || 1.2, h: o.h || 3, sc: 1, col: 0x8a5a30, blood: 0x9a0c0c, heavy: true, bar: true, flash: 0, slow: 0, ang: 0, pT: 0, bT: 0, dT: 0, tT: 0, wind: 0, atkCd: 0, lunge: 0, mass: 4, dog: !!o.dog };
  W.enemies.push(e);
  return e;
}

// ---------- per-frame update ----------
/**
 * AI level of detail: mobs far off-screen think every third frame and catch up on
 * the time they skipped. Bosses, champions and patrolling predators always run at
 * full rate. (Late-game lag fix: mob AI was the biggest per-frame CPU cost.)
 */
const LOD_R2 = 34 * 34;
let lodTick = 0;
export function updateEnemies(dt0, cap) {
  lodTick = (lodTick + 1) % 3;
  for (const e of W.enemies) {
    if (e.dead) continue;
    if (e.reaper) { reaperAI(e, dt0); continue; }
    // A sleeping pack: still until you come close or hurt one of it, then they all wake.
    if (e.sleep) {
      if (e.hurt || (e.x - P.x) ** 2 + (e.z - P.z) ** 2 < TUNE.packs.wake ** 2) wakePack(e.sleep);
      else { if (!e.fly) moveBody(e, dt0, 0, 0); continue; }
    }
    let dt = dt0;
    if (!e.boss && !e.pred && !e.champion && e.type !== 'nest' && (e.x - P.x) ** 2 + (e.z - P.z) ** 2 > LOD_R2) {
      e._lod = (e._lod || 0) + dt0;
      if (((e._i || 0) + lodTick) % 3) continue;
      dt = Math.min(0.12, e._lod);
    }
    e._lod = 0;
    if (e.emT > 0) { e.emT -= dt; continue; } // still climbing out
    if (e.healT > 0) e.healT -= dt;
    e.flash -= dt; e.slow -= dt; e.tT -= dt; e.lunge -= dt; e.ward -= dt;
    if (e.invuln > 0) e.invuln -= dt;
    if (!e.fly && e.y < -3) {
      // Fell into a collapsed pit. Bosses climb back out; everything else is gone.
      if (e.boss) { e.x = P.x + rand(-6, 6); e.z = P.z + rand(-6, 6); e.y = floorY(e.x, e.z) + 6; e.vy = 0; continue; }
      e.dead = true; run.kills++; run.pitKills = (run.pitKills || 0) + 1; addXP(e.xp || 1); continue;
    }
    // Poison and burn ticks.
    if (e.freezeT > 0) e.freezeT = Math.max(0, e.freezeT - dt);
    if (e.pT > 0 || e.bT > 0) {
      e.dT -= dt;
      if (e.dT <= 0) {
        e.dT = 0.5;
        let d = (e.pT > 0 ? e.pD || 3 : 0) * 0.5 + (e.bT > 0 ? e.bD : 0) * 0.5;
        d = Math.max(1, Math.round(d * (e.ward > 0 ? 0.4 : 1)));
        e.hp -= d;
        run.dmgBy.dot = (run.dmgBy.dot || 0) + d;
        run.dmg += d;
        dnum(e.x, e.y + e.h + 0.2, e.z, d, e.bT > 0 ? 'burn' : 'poison');
        if (e.hp <= 0) { kill(e); continue; }
      }
      e.pT -= dt;
      e.bT -= dt;
    }
    if (e.type === 'nest') { tickNest(e, dt); continue; }
    if (e.demo && G.demo) { G.demo(e, dt); continue; } // debug animation gallery
    if (e.rival) continue; // rival nests (Squeeze Network) are static; ducts.js runs them
    if (e.thief) { thiefAI(e, dt); continue; }
    if (e.robber) { robberAI(e, dt); continue; }
    if (e.scab) continue; // personality.js runs Scab
    if (e.corrupt) tickCorrupt(e, dt);
    // Swarm prototype bait: lured mobs chase the thrown rats instead of you.
    if (e.lureT > 0) { e.lureT -= dt; if (!e.boss && !e.pred && Math.hypot(e.lureX - e.x, e.lureZ - e.z) > 0.6) { seekPoint(e, dt, e.lureX, e.lureZ, e.spd * 1.1); continue; } }
    const dx = P.x - e.x, dz = P.z - e.z, d = Math.hypot(dx, dz) || 1;
    let custom = false;
    if (e.boss) custom = bossAI(e, dt, dx, dz, d);
    else if (e.ai) {
      custom = true;
      const haste = e.corrupt === 'haste', rage = e.rage > 0 ? 1.3 : 1;
      e.cd -= dt * (run.atkM || 1) * (haste ? 1.6 : 1) * rage;
      if (!mobState(e, dt, dx, dz) && !tickFlee(e, dt, dx, dz, d)) (MOBAI[e.type] || ROLE_AI[e.type])(e, dt, dx, dz, d, e.spd * (haste ? 1.4 : 1) * rage);
    }
    if (e.pred && !custom) custom = predAI(e, dt, d);
    if (!custom) {
      // Generic chaser with a telegraphed contact bite (predators on the hunt).
      const vl = veiled(e, d), sp = e.spd * slowMul(e) * (e.pred ? 2 : 1) * (e.wind > 0 ? 0.12 : 1) * (vl ? TUNE.powerups.veilSlow : 1), dir = flowDir(e);
      let mx, mz;
      if (vl) [mx, mz] = wander(e, dt);
      else if (dir && d > 3) { mx = dir[0]; mz = dir[1]; } else { mx = dx / d; mz = dz / d; }
      e.x += (mx * sp + e.kx) * dt;
      e.z += (mz * sp + e.kz) * dt;
      e.ang = Math.atan2(mx, mz);
      const py = e.y;
      e.vy -= GRAV * dt;
      e.y += e.vy * dt;
      const g = collideBody(e, py, e.r, e.h, false);
      fallChk(e, g);
      if (e.hw && g && P.y > e.y + 0.5 && d < 7) e.vy = Math.sqrt(2 * GRAV * (Math.min(P.y - e.y, 8) + 0.8));
    }
    if (tileAt(e.x, e.z) === 4 && e.y < -0.15 && !e.fly) {
      e.acid -= dt;
      if (e.acid <= 0) { e.acid = 0.5; e.hp -= 6 + (e.bonk > 0 ? 30 : 0); blood(e.x, e.y + 0.3, e.z, 0xb8f040, null, 2); if (e.hp <= 0) { kill(e); continue; } }
    }
    const k = Math.exp(-(e.bonk > 0 ? 2 : 7) * dt);
    e.kx *= k;
    e.kz *= k;
    e.bonk = (e.bonk || 0) - dt;
    if (e.ai || e.boss) continue;
    if (run.mode === 'run' && e.stun > 0) { e.stun -= dt; continue; } // a staggered / frozen plain biter's wind-up and cooldown stand still with its marker
    const reach = e.r + 0.5, yok = P.y < e.y + e.h && P.y + 0.9 > e.y - 0.3;
    e.atkCd -= dt * (run.atkM || 1);
    if (e.wind > 0) {
      e.wind -= dt;
      if (e.wind <= 0) {
        e.lunge = 0.2;
        const L = run.mode === 'run' && e.atkLock ? e.atkLock : null;
        const dd = L ? Math.hypot(P.x - L.x, P.z - L.z) : d;
        if (L) logAttack('bite', L.x, L.z, reach + 0.6, atkInfo(e));
        if (dd < reach + 0.6 && yok) hurtP(e.dmg, e);
      }
    } else if (e.atkCd <= 0 && d < reach && yok) {
      const big = e.heavy || e.elite || e.type === 'brute';
      e.wind = e.fly ? 0.22 : big ? 0.55 : 0.36;
      if (run.mode === 'run') e.wind = runWind(e, e.wind); // R38 wind-up floors apply to the plain melee bite too
      e.tel0 = e.wind;
      e.tk = 'melee';
      e.atkCd = 1 + e.wind;
      e.atkLock = run.mode === 'run' ? { x: e.x, z: e.z, y: e.y, ang: e.ang } : null;
      // Run mode: every plain melee bite gets its R38 marker at the damage radius, not just the big ones.
      if (run.mode === 'run') floorMarker(e.x, floorY(e.x, e.z), e.z, reach + 0.6, e.wind, { own: e });
      else if (big) {
        fx('ring', e.x, e.y, e.z, reach + 0.6, 0xff3020, e.wind, 0, 0.9);
      }
    }
  }
  // Separation (and bonks) between bodies, using a coarse spatial grid instead of every pair.
  const cells = new Map(), CS = 2.5;
  let idx = 0;
  for (const e of W.enemies) {
    e._i = idx++;
    if (e.dead || e.type === 'nest') continue;
    const k = Math.floor(e.x / CS) * 4096 + Math.floor(e.z / CS);
    let l = cells.get(k);
    if (!l) cells.set(k, (l = []));
    l.push(e);
  }
  for (const a of W.enemies) {
    if (a.dead || a.type === 'nest') continue;
    const cx = Math.floor(a.x / CS), cz = Math.floor(a.z / CS);
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      const l = cells.get((cx + ox) * 4096 + cz + oz);
      if (!l) continue;
      for (const b of l) {
        if (b._i <= a._i || b.dead) continue; // each pair once
        const dx = b.x - a.x, dz = b.z - a.z, rr = a.r + b.r;
        if (dx > rr || dx < -rr || dz > rr || dz < -rr) continue;
        const d2 = dx * dx + dz * dz;
        if (d2 < rr * rr && d2 > 1e-4 && Math.abs(a.y - b.y) < 1.4) {
          bonkPair(a, b);
          bonkPair(b, a);
          const d = Math.sqrt(d2), p = (rr - d) * 0.5 / d, wa = a.heavy ? 0 : b.heavy ? 1 : 0.5;
          a.x -= dx * p * 2 * wa; a.z -= dz * p * 2 * wa;
          b.x += dx * p * 2 * (1 - wa); b.z += dz * p * 2 * (1 - wa);
        }
      }
    }
  }
  keep(W.enemies, e => !e.dead);
}

/** Guard dogs bark when they spot you: every mob within earshot comes running, enraged. */
function bark(e) {
  sfx('bark');
  dnum(e.x, e.y + 2.6, e.z, 'WOOF!', 'crit');
  fx('ring', e.x, e.y, e.z, 20, 0xffa020, 0.6);
  for (const o of W.enemies) if (!o.dead && !o.boss && o !== e && Math.hypot(o.x - e.x, o.z - e.z) < 22) o.rage = 6;
}
function predAI(e, dt, d) {
  // Shadows all but hide you; standing in light makes you easy to spot.
  const det = P.inDuct ? 0 : P.squeeze ? 3.5 : 8.5;
  e.det = e.mode === 'hunt' ? 18 : det;
  e.look = e.ang + Math.sin(G.time * 0.9 + (e.ph || 0)) * 0.45;
  if (e.mode === 'patrol') {
    // It sees you inside its view cone (±52°), or senses you when you're right on top of it.
    const inCone = Math.abs(angD(Math.atan2(P.x - e.x, P.z - e.z), e.look)) < 0.9;
    if ((d < det && (inCone || d < det * 0.3) && Math.abs(P.y - e.y) < 3) || e.hurt) { e.mode = 'hunt'; e.lost = 0; dnum(e.x, e.y + 3.4, e.z, '!', 'crit'); if (e.dog) bark(e); return false; }
    const k = e.path[e.pi], tx = toW(k % M.W), tz = toW((k / M.W) | 0), vx = tx - e.x, vz = tz - e.z, l = Math.hypot(vx, vz);
    // Blocked (a car parked in the way): sidestep around it for a moment, toward the clearer side;
    // still stuck after a few tries, skip the waypoint instead of pushing against it forever.
    e.chkT = (e.chkT || 0) + dt;
    if (e.chkT > 1.2) {
      const stuck = l > (e.chkL ?? 1e9) - 0.5;
      e.chkT = 0; e.chkL = l;
      if (stuck) {
        e.sideT = 1.1;
        // Step away from whatever is blocking (the nearest solid prop), else toward the clearer side.
        const px = -vz / l, pz = vx / l;
        let blk = null, bd = 9;
        for (const p of W.plats) { if (p.thin || p.y - p.th > 1.5) continue; const d = Math.max(Math.abs(p.x - e.x) - p.w / 2, Math.abs(p.z - e.z) - p.d / 2); if (d < bd) { bd = d; blk = p; } }
        e.side = blk ? ((e.x - blk.x) * px + (e.z - blk.z) * pz >= 0 ? 1 : -1) : freeSpot(e.x + px * 2.5, e.z + pz * 2.5, 0.9) ? 1 : -1;
        if ((e.stuckN = (e.stuckN || 0) + 1) > 2) { e.pi = (e.pi + 1) % e.path.length; e.stuckN = 0; }
      } else e.stuckN = 0;
    }
    if (l < 0.8) { e.pi = (e.pi + 1) % e.path.length; e.chkL = 1e9; }
    else {
      let mx = vx / l, mz = vz / l;
      if (e.sideT > 0) { e.sideT -= dt; const px = -mz * e.side, pz = mx * e.side, q = Math.hypot(mx * 0.35 + px, mz * 0.35 + pz); mx = (mx * 0.35 + px) / q; mz = (mz * 0.35 + pz) / q; }
      e.x += mx * e.spd * dt; e.z += mz * e.spd * dt; e.ang = Math.atan2(mx, mz);
    }
    const py = e.y;
    e.vy -= GRAV * dt;
    e.y += e.vy * dt;
    collideBody(e, py, e.r * 0.5, e.h, false); // slimmer on patrol, so it slides past props in an alley
    return true;
  }
  if (d > 18 || P.inDuct) {
    e.lost += dt;
    if (e.lost > 4) {
      e.mode = 'patrol';
      e.hurt = false;
      let bi = 0, bd = 1e9;
      e.path.forEach((k, i) => { const q = (toW(k % M.W) - e.x) ** 2 + (toW((k / M.W) | 0) - e.z) ** 2; if (q < bd) { bd = q; bi = i; } });
      e.pi = bi;
    }
  } else e.lost = 0;
  return false;
}

function tickCorrupt(e, dt) {
  if (e.corrupt === 'fire') {
    e.trailT -= dt;
    if (e.trailT <= 0) { e.trailT = 0.4; puddle('fire', e.x, e.z, 1.2, 3.5, 'e'); }
  } else if (e.corrupt === 'ward') {
    e.wardT -= dt;
    if (e.wardT <= 0) {
      e.wardT = 0.5;
      for (const o of W.enemies) if (o !== e && !o.dead && !o.boss && Math.hypot(o.x - e.x, o.z - e.z) < 7) o.ward = 0.7;
    }
  }
}

// ---------- spawning tick ----------
/**
 * Spawning ramps with run time and threat: a small cap and slow trickle at
 * first, growing steadily. Surges come every minute or so and are followed by
 * a short lull so there is room to breathe, loot and reposition.
 */
export function spawnTick(dt) {
  const TL = run.T || 0, mins = (run.time - (run.dStart || 0)) / 60;
  const amb = TUNE.nests.ambient;
  const cap = Math.min(TUNE.enemies.cap, (14 + mins * 9 + TL * 6 + run.tier * 10) * (run.moon ? 1.4 : 1));
  run.lullT = (run.lullT || 0) - dt;
  run.spawnT -= dt;
  // Nests are the horde's source (game/nests.js); street spawns only if TUNE.nests.ambient > 0.
  if (amb > 0 && run.spawnT <= 0 && M.spawnTiles.length) {
    const base = Math.max(0.18, 1.6 / (1 + TL * 0.12 + mins * 0.05)) / amb;
    run.spawnT = base * (run.moon ? 0.5 : 1) * (run.lullT > 0 ? 2.5 : 1);
    const n = 1 + Math.floor(TL * 0.25);
    for (let i = 0; i < n && W.enemies.length < cap; i++) {
      const k = M.spawnTiles[randi(0, M.spawnTiles.length - 1)];
      spawnEnemy(ambientType(), toW(k % M.W) + rand(-1.4, 1.4), toW((k / M.W) | 0) + rand(-1.4, 1.4));
    }
  }
  {
    run.surgeT -= dt;
    if (TUNE.nests.surges && run.surgeT <= 0 && M.spawnTiles.length) {
      run.surgeT = Math.max(40, 70 - TL * 1.5);
      run.lullT = 12;
      sfx('screech');
      banner('The horde surges', 'Hold on: it thins out after');
      const size = Math.min(40, Math.round(8 + mins * 2 + run.tier * 5));
      for (let i = 0; i < size; i++) {
        const k = M.spawnTiles[randi(0, M.spawnTiles.length - 1)];
        spawnEnemy(i % 3 ? 'mawling' : pickType(), toW(k % M.W) + rand(-1.4, 1.4), toW((k / M.W) | 0) + rand(-1.4, 1.4));
      }
    }
  }
  return cap;
}
