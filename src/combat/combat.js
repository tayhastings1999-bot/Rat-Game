// Damage in both directions, deaths, drops, and zone difficulty scaling.
import { colony, colonyShield, colonyKill } from '../game/colony.js';
import { logHit } from '../qa/atkLog.js';
import * as THREE from 'three';
import { rand } from '../core/util.js';
import { G, P, W, run, st, meta, settings } from '../core/state.js';
import { onLowHp } from '../game/shop.js';
import { world, bury, dropCreature } from '../render/renderer.js';
import { flameTex } from '../render/textures.js';
import { blood, spark, puff, boom, decal, gore, dnum, killPop } from '../fx/fx.js';
import { sfx } from '../audio/audio.js';
import { floorY } from '../world/grid.js';
import { warn, puddle } from './hazards.js';
import { spawnEnemy } from '../entities/mobs.js';
import { onBossDeath } from '../entities/bosses.js';
import { streakHit, streakBreak } from '../game/swarm.js';
import { TUNE } from '../tuning.js';
import { buffOn } from '../game/forage.js';
import { rivalDeath } from '../world/ducts.js';
import { guardMul, maybeFlee, packRage } from '../entities/roles.js';
import { addXP, dropLoot } from '../game/progress.js';
import { onBossHit } from '../entities/brain.js';
import { tryPerfectDodge, perfectCrit } from '../game/feel.js';
import { applyHitStop } from '../game/hitstop.js';
import { bloodCount } from '../fx/gore.js';
import { feelEvent } from '../fx/feelEvents.js';
import { bountyKill } from '../game/events.js';
import { thiefDown } from '../game/objectives.js';
import { scabDown } from '../game/personality.js';
import { die } from '../ui/screens.js';
import { tryParry } from '../game/signature.js';
import { turboGain } from '../game/turbo.js';
import { isRunMode, cancelGnaw, frenzyMul, sliceDmgMul, sliceAbsorb, sliceFreeze, onSliceHit, onSliceKill, onSliceHurt } from '../game/runMode.js';
import { dropVial, popVialsAt } from '../game/vials.js';
import { dropFood, breakFoodAt } from '../game/food.js';
import { lowHealth } from '../game/announcer.js';
import { reaperBlocks, reaperDown } from '../game/reaper.js';
import { robberDown } from '../game/thieves.js';
import { puOn } from '../game/powerups.js';
export { dropFood };

// ---------- queries ----------
/** Enemies within R of a point. `up`: how far above it still counts (melee swats reach flyers higher). */
export const near = (x, y, z, R, up = 2.6) => {
  const o = [];
  for (const e of W.enemies) {
    if (e.dead) continue;
    const dx = e.x - x, dz = e.z - z, rr = R + e.r;
    if (dx * dx + dz * dz < rr * rr && e.y < y + (e.fly ? up : 2.6) && e.y + e.h > y - 2) o.push(e);
  }
  return o;
};
/** Enemies within R of the player, nearest first (patrolling predators are ignored until provoked). */
export const sorted = R => {
  const o = [];
  for (const e of W.enemies) {
    if (e.dead || (e.pred && e.mode === 'patrol' && !e.hurt) || e.hidden || e.disguise) continue;
    const d = (e.x - P.x) ** 2 + (e.z - P.z) ** 2;
    if (d < R * R) o.push([d, e]);
  }
  return o.sort((a, b) => a[0] - b[0]).map(a => a[1]);
};
export const nearest = R => {
  let b = null, bd = R * R;
  for (const e of W.enemies) {
    if (e.dead || (e.pred && e.mode === 'patrol' && !e.hurt) || e.hidden) continue;
    const d = (e.x - P.x) ** 2 + (e.z - P.z) ** 2;
    if (d < bd) { bd = d; b = e; }
  }
  return b;
};

const MELEE = new Set(['claw', 'whip', 'bite']);
const MAGIC_SRC = new Set(['special', 'turbo', 'vial']);
/** The primary's stat multiplier: Strength, blended toward Magic by PRIM[..].mag (Sling Stone 0.5, Hex Bolt 1). */
export const primScale = () => (st.primMul || 1) * (1 - (st.primMag || 0)) + (st.magMul || 1) * (st.primMag || 0);
const isMelee = src => MELEE.has(src) || (src === 'primary' && st.meleePrim);

// ---------- player → enemy ----------
export function hit(e, base, ang, kb, src, quiet, itemFx) {
  if (e.dead) return;
  if (e.invuln > 0) { if (!quiet) spark(e.x, e.y + e.h * 0.6, e.z, 0.8, 0x9ad0ff); return; }
  if (e.reaper && reaperBlocks(e, src, ang)) return;
  const melee = isMelee(src);
  kb = ((kb || 0) * 1.7 * st.kb) / (e.mass || 1);
  if (kb > 6 && !e.heavy && !e.fly && !e.boss && ang != null && e.type !== 'nest') {
    e.vy = Math.max(e.vy || 0, kb * 0.45);
    e.bonk = 0.6;
    if (base >= 25) G.shake = Math.max(G.shake, 0.1 * settings.shake);
  }
  // Strength scales the primary (blended toward Magic by the weapon's `mag` share, st.primMag);
  // Magic scales specials, signatures, turbo and vials.
  let d = base * st.dmg * (src === 'primary' ? primScale() : MAGIC_SRC.has(src) ? st.magMul : 1);
  if (src === 'special' && P.turboT > 0) d *= TUNE.turbo.moveDmg;
  if (e.smokeT > 0) d *= TUNE.sneak.smokeVuln; // blinded inside a Smoke Bomb
  const crit = perfectCrit() || Math.random() < st.crit + (buffOn('glowcap') ? 0.25 : 0);
  e.lastSrc = src;
  if (crit) d *= st.critMul;
  if (src === 'primary' && melee && puOn('split')) d *= TUNE.powerups.splitMelee; // Splitclaw: every swipe lands twice
  { const B = TUNE.balance, m = d / (crit ? st.critMul : 1) / base; if (m > B.outAt) d *= (B.outAt + (m - B.outAt) / (1 + (m - B.outAt) / B.outR)) / m; } // soft cap on stacked player multipliers
  if ((src === 'primary' || src === 'mirror') && puOn('ember') && !e.boss) { e.bT = Math.max(e.bT || 0, TUNE.powerups.emberT); e.bD = Math.max(e.bD || 0, TUNE.powerups.emberDps); } // Ember Breath
  if (e.ward > 0) d *= 0.4;
  const gm = guardMul(e, ang, base);
  if (gm < 1) { d *= gm; kb *= 0.2; }
  if (e.recov > 0 && !e.boss) { d *= 1.25; if (!e.openShown) { e.openShown = true; dnum(e.x, e.y + e.h + 0.6, e.z, 'OPEN', 'crit'); } } // punish the overextension
  if (e.boss) d *= onBossHit(e, d) * (e.armored || 1); // exposed bosses take more; bursts break their poise; iron-hided variants less
  if (isRunMode()) {
    d *= frenzyMul().dmg * (run.mutDmg || 1) * sliceDmgMul(e);
    if (run.mut && run.mut.shatter && src === 'primary' && (e.freezeT || 0) > 0) d *= 2;
  }
  d = Math.max(1, Math.round(d));
  if (isRunMode()) d = sliceAbsorb(e, d); // Shielded elites: the bone shield soaks it first
  e.hp -= d;
  const F = TUNE.feel;
  e.flash = F.flashHit;
  e.hitT = G.time;
  if (ang != null) e.hitA = ang;
  e.hurt = true;
  P.lastHitT = G.time;
  if (src !== 'swarm' && src !== 'dot') streakHit(1);
  if (src !== 'turbo') turboGain(d);
  sfx('hit', crit || d >= F.hitStopDmg ? 1 : 0);
  if (crit || d >= F.hitStopDmg) applyHitStop(G, F.hitStopHit);
  run.dmgBy[src] = (run.dmgBy[src] || 0) + d;
  run.dmg += d;
  if (kb && ang != null && !e.heavy) { e.kx += Math.sin(ang) * kb; e.kz += Math.cos(ang) * kb; }
  if (!quiet || crit) {
    blood(e.x, e.y + e.h * 0.6, e.z, e.blood, ang, bloodCount(d, crit));
    spark(e.x, e.y + e.h * 0.6, e.z, crit ? 1.4 : 0.8);
  }
  feelEvent('hit', { dmg: d, crit });
  if (!quiet || crit || Math.random() < 0.3) dnum(e.x, e.y + e.h + 0.3, e.z, d, crit ? 'crit' : '');
  if (melee && st.meleeLeech) run.hp = Math.min(st.maxHp, run.hp + st.meleeLeech * st.healMul);
  if (isRunMode() && run.mut) {
    if (run.mut.acidBolt && src === 'primary' && !e.dead) {
      const A = TUNE.runMode.mut, Ev = TUNE.runMode.evo, ev = run.evo && run.evo.acidBolt; // Acid Torrent
      puddle('acid', e.x, e.z, A.acidR * (ev ? Ev.acidR : 1) * (run.syn && run.syn.on.virulent ? TUNE.runMode.syn.virulent : 1), A.acidT * (ev ? Ev.acidT : 1), 'p');
    }
    if (run.mut.coldSnap && src === 'special') {
      const Ev = TUNE.runMode.evo, ev = run.evo && run.evo.coldSnap; // Deep Freeze: longer, and it spreads
      sliceFreeze(e, TUNE.runMode.mut.freezeT * (ev ? Ev.snapT : 1));
      if (ev) for (const o of W.enemies) if (o !== e && !o.dead && Math.hypot(o.x - e.x, o.z - e.z) < Ev.snapSpreadR) sliceFreeze(o, Ev.snapSpreadT);
    }
  }
  if (isRunMode()) onSliceHit(e, d, src);
  if (e.hp <= 0) kill(e);
  else maybeFlee(e);
}

const FOOD_BREAKERS = new Set(['primary', 'special']);
export function aoe(x, y, z, R, dm, kb, src, slow, itemFx) {
  const m = 1 + 0.05 * (run.level - 1);
  if (FOOD_BREAKERS.has(src)) { breakFoodAt(x, z, R, y); if (src === 'special') popVialsAt(x, z, R, y, TUNE.vials.popGrace); } // attacks smash food; only specials (and shots) pop floor vials, so melee swings don't destroy vial pickups dropped mid-fight
  for (const e of near(x, y, z, R)) {
    hit(e, dm * m, Math.atan2(e.x - x, e.z - z), kb, src, false, itemFx);
    if (slow) e.slow = slow;
  }
}

// ---------- enemy → player ----------
export function hurtP(d, from, raw) {
  if (G.state !== 'play') return;
  if (!raw) logHit(d, from); // QA: run-mode damage must land inside a live marker (0 tolerance)
  if (!raw && tryParry(from)) return;
  if (!raw && P.inv > 0) { tryPerfectDodge(); return; }
  if (!raw && G.boss && G.boss.revealed) run.bossHit = true;
  if (G.god) return; // debug god mode (?debug): no damage at all (the 1-HP floor below used to chip through)
  if (!raw && colonyShield(d, from)) return; // the swarm prototype: rats near the king take the hit
  if (P.bulwark > 0) {
    d *= 0.3;
    if (from && from.hp != null && !from.dead) hit(from, 30, Math.atan2(from.x - P.x, from.z - P.z), 14, 'special');
  }
  const tk = Math.max(TUNE.balance.minTaken, st.taken * (buffOn('ironmold') ? 0.6 : 1) * (puOn('iron') ? 1 - TUNE.powerups.ironCut : 1)); // st.taken comes from Armor; stacked cuts floor at minTaken
  d = Math.max(1, Math.round(d * tk * (1 + 0.1 * run.tier) * (run.powDmg || 1)));
  if (isRunMode() && P.gnaw) cancelGnaw('hit');
  run.hp -= d;
  run.dHurt = (run.dHurt || 0) + d;
  if (G.qa) G.qa.hurt(d, from, raw);
  if (!raw) P.inv = 0.6;
  G.flash = Math.max(G.flash, raw ? 0.35 : 1);
  G.shake = Math.max(G.shake, raw ? 0.08 : 0.25);
  if (from && P.slam !== 'sinker') {
    const dx = P.x - from.x, dz = P.z - from.z, l = Math.hypot(dx, dz) || 1;
    P.vx += dx / l * 6;
    P.vz += dz / l * 6;
    if (from.corrupt === 'leech' && !from.dead) { from.hp = Math.min(from.maxHp, from.hp + from.maxHp * 0.12); puff(from.x, from.y + from.h * 0.6, from.z, 0xd02040, 6, 2); }
  }
  blood(P.x, P.y + 0.5, P.z, 0xa01010, null, raw ? 2 : 6);
  if (!raw) { dnum(P.x, P.y + 1.4, P.z, '-' + d, 'heal'); sfx('hurt'); applyHitStop(G, TUNE.feel.hitStopHurt); streakBreak(); if (isRunMode()) onSliceHurt(); }
  onLowHp();
  lowHealth();
  if (run.hp <= 0) die();
}

// ---------- deaths & drops ----------
export function kill(e) {
  if (e.dead) return;
  e.dead = true;
  colonyKill(e);
  if (G.qa) G.qa.kill(e);
  run.kills++;
  meta.kills++;
  if (e.mini) run.minis = (run.minis || 0) + 1;
  streakHit(TUNE.turbo.streak.killHits);
  sfx('kill');
  const F = TUNE.feel, GR = TUNE.gore;
  const big = e.boss || e.pred;
  const bigKill = !!(e.boss || e.pred || e.elite || e.type === 'brute' || e.type === 'nest');
  const stop = e.boss ? F.hitStopBoss : bigKill ? F.hitStopBig : F.hitStopKill;
  // Every kill: render-only freeze, sharing the hitStopKillCd cooldown.
  applyHitStop(G, stop);
  G.shake = Math.max(G.shake, e.boss ? F.bossShake : big ? F.bigKillShake : F.killShake);
  blood(e.x, e.y + e.h * 0.5, e.z, e.blood, null, big ? GR.killBloodBig : GR.killBlood, e.boss ? GR.killBloodBossSp : GR.killBloodSp);
  puff(e.x, e.y + e.h / 2, e.z, e.col, e.boss ? GR.bossPuff : GR.killPuff, 3.5);
  boom(e.x, e.y + e.h * 0.5, e.z, (e.boss ? GR.bossBoom : big ? GR.bossBoom * 0.7 : GR.killBoom) * (e.sc || 1), e.blood);
  decal(e.x, floorY(e.x, e.z) + 0.01, e.z, rand(GR.decalMin, GR.decalMax) * (big ? GR.decalBig : 1) * (e.sc || 1), e.blood);
  killPop(e.x, e.y + e.h * 0.5, e.z, e.blood, big);
  feelEvent(e.boss ? 'bossDeath' : 'kill', { boss: !!e.boss, elite: !!e.elite });
  if (isRunMode()) onSliceKill(e); // combo, cheese, kill mutations, elite moments
  const chainEvo = isRunMode() && run.evo && run.evo.bloatBurst; // Chain Bloat: outside Frenzy too, bigger, deeper
  if (isRunMode() && run.mut && run.mut.bloatBurst && (run.frenzyT > 0 || chainEvo) && !e.boss && (G._burstDepth || 0) < (chainEvo ? TUNE.runMode.evo.burstChain : TUNE.runMode.mut.burstChain)) {
    // Bloat Burst chains: a burst kill can burst again, a few links deep.
    const B = TUNE.runMode.mut, Ev = TUNE.runMode.evo, R = B.burstR * (chainEvo ? Ev.burstR : 1);
    G._burstDepth = (G._burstDepth || 0) + 1;
    puff(e.x, e.y + e.h * 0.4, e.z, 0x8e9a70, 10, 3);
    boom(e.x, e.y + e.h * 0.4, e.z, R * 0.8, 0x8e9a70);
    aoe(e.x, e.y, e.z, R, B.burstDmg * (run.frenzyT > 0 ? 1 : Ev.burstOutside), 4, 'special');
    G._burstDepth--;
  }
  // Small fry die with a short ragdoll tumble (sync.js) and lose a few chunks now.
  const rag = !e.boss && !e.pred && !e.mesh && !e.rival && e.type !== 'nest';
  gore(e, e.boss ? GR.gibBossMul : rag ? GR.gibRagMul : GR.gibMul);
  if (rag && W.corpses.length < GR.corpseCap) {
    const a = e.hitA ?? e.ang + Math.PI, v = e.fly ? 2 : 3.5 + Math.min(6, Math.hypot(e.kx || 0, e.kz || 0) * 0.4);
    const fresh = isRunMode() ? TUNE.runMode.gnaw.fresh : 0;
    W.corpses.push({ type: e.type, x: e.x, y: e.y, z: e.z, ang: e.ang, sc: e.sc || 1, ph: e.ph || 0, vx: Math.sin(a) * v, vy: e.fly ? 0 : rand(3, 5.5), vz: Math.cos(a) * v, rx: 0, rz: 0, sx: rand(-9, 9), sz: rand(-9, 9), t: 0, life: fresh ? fresh + 0.8 : (e.fly ? 0.9 : 0.6), fly: e.fly, blood: e.blood, col: e.col, h: e.h, gph: e.gph || 0, freshT: fresh, bites: 0, eaten: false });
  }
  if (e.bounty) bountyKill(e);
  if (e.thief) thiefDown(e);
  if (e.robber) robberDown(e);
  if (e.reaper) { reaperDown(e); return; }
  packRage(e);
  if (e.type === 'mimic') { dropLoot(e.x, floorY(e.x, e.z), e.z, 16); if (e.bin) e.bin.done = true; }
  if (e.scab) scabDown(e);
  if (st.meleePrim && !e.boss) { run.blood = Math.min(6, (run.blood || 0) + 1); run.bloodT = 2.5; }
  if (e.corrupt) corruptDeath(e);

  if (e.rival) { addXP(40); rivalDeath(e, scrapDrop); return; }
  if (e.type === 'nest') {
    bury(e.mesh);
    run.nests--;
    if (!(run.reaper && !run.reaper.dead)) run.reaperT = TUNE.reaper.delay; // progress resets the dawdle clock: the Reaper hunts lingering, not long levels
    addXP(e.xp || 20);
    for (let i = 0; i < 10; i++) scrapDrop(e.x, e.y, e.z);
    if (Math.random() < 0.6) dropFood(e.x, e.y, e.z, 'wedge');
    dnum(e.x, e.y + 2, e.z, 'Nest destroyed', 'info');
    G.shake = 0.35;
    return;
  }
  if (e.boss) { onBossDeath(e); return; }
  if (e.pred) {
    dropCreature(e.mesh);
    for (let i = 0; i < 15; i++) scrapDrop(e.x, e.y, e.z);
    dropFood(e.x, e.y, e.z, 'cache');
    dnum(e.x, e.y + 2, e.z, 'Predator slain', 'info');
    return;
  }
  if (e.xp) addXP(e.xp * (e.mut ? 1.5 : 1));
  if (Math.random() < (e.mut ? 0.55 : 0.3)) scrapDrop(e.x, e.y, e.z);
  // Food turns up more often when you're hurting.
  if (Math.random() < (run.hp < st.maxHp * 0.35 ? TUNE.food.killOddsLow : TUNE.food.killOdds)) dropFood(e.x, e.y, e.z);
}

function corruptDeath(e) {
  if (Math.random() < TUNE.vials.eliteOdds) dropVial(e.x, floorY(e.x, e.z), e.z);
  for (let i = 0; i < 5; i++) scrapDrop(e.x, e.y, e.z);
  for (let i = 0; i < 3; i++) scrapDrop(e.x, e.y, e.z);
  if (e.corrupt === 'split') {
    for (let i = 0; i < 3; i++) spawnEnemy(e.type, e.x + rand(-1, 1), e.z + rand(-1, 1), { plain: true, sc: 0.75 });
  }
  if (e.corrupt === 'volatile') warn(e.x, e.z, 3.4, 0.8, e.dmg * 1.4, { y: floorY(e.x, e.z), kb: 1, col: 0xff3a20 });
}

export function scrapDrop(x, y, z) {
  if (W.scraps.length < 590) W.scraps.push({ x: x + rand(-0.6, 0.6), y, z: z + rand(-0.6, 0.6), pull: false, s: 0, ph: rand(0, 6) });
}
const keyMat = new THREE.MeshBasicMaterial({ color: 0xffd040 });
export function dropKey(x, y, z) {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.08, 5, 10), keyMat);
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.7), keyMat);
  shaft.position.z = 0.55;
  const bit = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.25, 0.12), keyMat);
  bit.position.set(0, -0.12, 0.8);
  g.add(ring, shaft, bit);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, color: 0xffd040, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.scale.set(2, 2, 1);
  g.add(glow);
  const gy = Math.max(y, floorY(x, z));
  g.position.set(x, gy + 0.8, z);
  world.add(g);
  W.keys.push({ x, y: gy, z, g });
  dnum(x, gy + 2, z, 'A key!', 'info');
  sfx('key');
}

// ---------- zone difficulty ----------
/** Enemy strength comes from the zone (TUNE.zone), not from time or choices. */
export function zoneScaling() {
  const Z = TUNE.zone, T = (run.tier || 0) * Z.threatPerZone;
  run.T = T;
  run.hpM = 1 + T * Z.hpPerThreat;
  const SW = run.layer === 'sewer' && !run.secret && Z.sewer; // sewer levels: their own gentler damage / attack-rate curve
  run.dmgM = 1 + T * (SW ? SW.dmgPerThreat : Z.dmgPerThreat);
  run.spdM = 1 + Math.min(0.55, T * Z.spdPerThreat);
  run.atkM = 1 + Math.min(1.4, T * (SW ? SW.atkPerThreat : Z.atkPerThreat));
  // Difficulty mode (TUNE.difficulty), on top of the zone.
  const D = diffMods();
  // Local co-op: each rat beyond the first adds TUNE.coop.perPlayer (run.players is set by startRun).
  const xp = Math.max(0, (run.players || 1) - 1), PP = TUNE.coop.perPlayer;
  run.hpM *= D.hp * (1 + xp * PP.hp);
  run.dmgM *= D.dmg * (1 + xp * PP.dmg);
  run.spawnM = D.spawn * (1 + xp * PP.spawn); // nest spawn rate
  run.eliteM = D.elite * (1 + xp * PP.elite);
  run.bossHpM = D.bossHp * (1 + xp * PP.bossHp);
  run.bossDmgM = D.bossDmg || 1; // boss hits relative to the difficulty's dmg (Insane keeps bosses beatable)
  run.kidsM = 1 + xp * PP.nestKids; // children each nest keeps alive
  if (colony.on) { run.spawnM *= TUNE.colony.spawnMul; run.kidsM *= TUNE.colony.kidsMul; } // the swarm prototype: more to eat
  run.drainM = D.drain;
  run.foodM = D.food;
  run.atkM *= D.atk || 1;
  run.spdM *= D.spd || 1;
  powerScaling();
}
/**
 * Enemies follow the rat's real power (TUNE.balance): offense = mean of primary and magic multipliers,
 * effective HP = max HP / damage taken, both relative to the run's start. Called at run
 * start (records the baseline) and after every level-up / stat change.
 */
export function powerScaling(reset) {
  const B = TUNE.balance, off = (primScale() + (st.magMul || 1)) / 2, ehp = (st.maxHp || 1) / Math.max(0.05, st.taken || 1);
  if (reset || !run.pow0) run.pow0 = { off, ehp };
  run.powHp = Math.max(1, Math.pow(off / run.pow0.off, B.hpFollow));
  run.powDmg = Math.max(1, Math.pow(ehp / run.pow0.ehp, B.dmgFollow));
}
/** The active difficulty's multipliers (Normal when unset or unknown). */
export const diffMods = () => TUNE.difficulty[meta.difficulty] || TUNE.difficulty.normal;
