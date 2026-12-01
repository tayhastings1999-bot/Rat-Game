// Food and the health drain. Your health ticks down all the time (faster in
// later zones), and food is the only thing that brings it back. Three sizes:
// crumbs, cheese wedges and whole caches (TUNE.food). Your own attacks destroy
// food, so watch where you aim. Some food is moldy: it looks the same, but
// eating it poisons you instead. Sniff (F) and moldy food shows green.
import { colonyFeed } from './colony.js';
import * as THREE from 'three';
import { rand, angD } from '../core/util.js';
import { G, P, W, run, st } from '../core/state.js';
import { world, bury } from '../render/renderer.js';
import { Cy } from '../render/models.js';
import { flameTex } from '../render/textures.js';
import { puff, dnum } from '../fx/fx.js';
import { sfx } from '../audio/audio.js';
import { isSewer } from '../data/world.js';
import { onLowHp } from './shop.js';
import { TUNE } from '../tuning.js';
import { lowHealth } from './announcer.js';
import { die } from '../ui/screens.js';
import { PRIM } from '../combat/arsenal.js';
import { CLASSES } from '../data/classes.js';
import { mouseAim } from '../entities/player.js';
import { puOn } from './powerups.js';

const cheese = new THREE.MeshLambertMaterial({ color: 0xe8b84a, emissive: 0x4a3000, flatShading: true });
const rind = new THREE.MeshLambertMaterial({ color: 0xc87a2a, emissive: 0x2a1000, flatShading: true });
const warnMat = new THREE.SpriteMaterial({ map: flameTex, color: 0xff2a20, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.95 });
const moldMat = new THREE.SpriteMaterial({ map: flameTex, color: 0x6aff4a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 });
const GEO = {
  crumb: Cy(0.16, 0.2, 0.16, 6),
  wedge: new THREE.CylinderGeometry(0.42, 0.42, 0.28, 8, 1, false, 0, Math.PI * 0.6),
  cache: Cy(0.42, 0.42, 0.34, 12),
};
const heal = kind => TUNE.food[kind] || TUNE.food.crumb;

/** Drop food. `kind` is crumb, wedge or cache (default crumb). */
export function dropFood(x, y, z, kind = 'crumb', opts = {}) {
  const F = TUNE.food, g = new THREE.Group();
  const m = new THREE.Mesh(GEO[kind] || GEO.crumb, cheese);
  g.add(m);
  if (kind === 'cache') { const r = new THREE.Mesh(Cy(0.44, 0.44, 0.08, 12), rind); r.position.y = 0.17; g.add(r); }
  const mold = opts.mold ?? Math.random() < (isSewer() ? F.moldSewer : F.mold);
  let ms = null;
  if (mold) { ms = new THREE.Sprite(moldMat); ms.scale.setScalar(kind === 'cache' ? 1.6 : 1.1); ms.position.y = 0.2; ms.visible = false; g.add(ms); }
  const fx0 = x + (opts.exact ? 0 : rand(-0.3, 0.3)), fz0 = z + (opts.exact ? 0 : rand(-0.3, 0.3));
  g.position.set(fx0, y + 0.4, fz0);
  world.add(g);
  const ws = new THREE.Sprite(warnMat);
  ws.scale.setScalar(kind === 'cache' ? 1.8 : 1.3);
  ws.position.y = 0.15;
  ws.visible = false;
  g.add(ws);
  const f = { x: fx0, y, z: fz0, m: g, kind, mold, ms, ws, safe: F.dropGrace };
  W.foods.push(f);
  return f;
}

/** Your attacks smash food: anything within R of (x, z). Returns how many were destroyed. */
export function breakFoodAt(x, z, R, y = null) {
  let n = 0;
  for (let i = W.foods.length - 1; i >= 0; i--) {
    const f = W.foods[i];
    if (f.safe > 0 || Math.hypot(f.x - x, f.z - z) > R + 0.3 || (y != null && Math.abs(f.y - y) > 2.5)) continue;
    bury(f.m);
    W.foods.splice(i, 1);
    puff(f.x, f.y + 0.4, f.z, 0xe8b84a, 8, 2.5);
    dnum(f.x, f.y + 1.2, f.z, 'Food destroyed', 'info');
    run.foodLost = (run.foodLost || 0) + 1;
    n++;
  }
  for (const c of W.caches) {
    if (c.taken || Math.hypot(c.x - x, c.z - z) > R + 0.4 || (y != null && Math.abs(c.y - y) > 2.5)) continue;
    c.taken = true;
    bury(c.g);
    puff(c.x, c.y + 0.5, c.z, 0xe8b84a, 14, 3);
    dnum(c.x, c.y + 1.4, c.z, 'Cache destroyed', 'info');
    run.foodLost = (run.foodLost || 0) + 1;
    n++;
  }
  if (n) sfx('splat');
  return n;
}

function eat(kind, mold, x, y, z) {
  if (mold) {
    P.poisonT = Math.max(P.poisonT, TUNE.food.moldPoison);
    dnum(P.x, P.y + 1.6, P.z, 'Moldy! Poisoned', 'poison');
    puff(x, y + 0.4, z, 0x6aff4a, 10, 2);
    sfx('curse');
    run.moldEaten = (run.moldEaten || 0) + 1;
    return;
  }
  const h = Math.round(heal(kind) * st.foodMul * st.healMul * (run.foodM || 1));
  run.hp = Math.min(st.maxHp, run.hp + h);
  run.eaten = (run.eaten || 0) + 1;
  colonyFeed(h, x, y, z); // the swarm prototype: the colony eats too
  dnum(P.x, P.y + 1.6, P.z, '+' + h, 'heal');
  sfx('heal');
}

/** While you attack: the line (or swipe arc) your attack covers, so food in it can warn you. */
function aimZone() {
  if (G.state !== 'play' || !(G.attack || P.aimT > 0) || !run.cls) return null;
  const PR = PRIM[CLASSES[run.cls].prim];
  let a = P.aimT > 0 ? P.aim : P.facing;
  if (!(P.aimT > 0)) { const m = G.aimAt || mouseAim(); if (m) a = Math.atan2(m.x - P.x, m.z - P.z); }
  return { a, melee: !!PR.melee, R: PR.melee ? 2.8 * (st.area || 1) + 0.6 : (PR.range || 12) * (st.range || 1) };
}
function inZone(f, z) {
  const dx = f.x - P.x, dz = f.z - P.z;
  if (Math.abs(f.y - P.y) > 2.5) return false;
  if (z.melee) return Math.hypot(dx, dz) < z.R && Math.abs(angD(Math.atan2(dx, dz), z.a)) < 1.3;
  const along = dx * Math.sin(z.a) + dz * Math.cos(z.a), across = Math.abs(dx * Math.cos(z.a) - dz * Math.sin(z.a));
  return along > 0 && along < z.R && across < TUNE.food.warnWidth;
}
/** Food your attack would hit flashes red (TUNE.food.warn). */
function warnFood(f, z, holder) {
  const on = !!z && TUNE.food.warn && inZone(f, z);
  if (!f.ws && on) { f.ws = new THREE.Sprite(warnMat); f.ws.scale.setScalar(1.8); f.ws.position.y = 0.3; holder.add(f.ws); }
  if (f.ws) f.ws.visible = on && Math.floor(G.time * 8) % 2 === 0;
  if (on) run.foodWarned = (run.foodWarned || 0) + 1;
}

/** Pickups, mold that shows while sniffing, the line-of-fire warning, and the drain. */
/** Eat any food the active rat is standing on (co-op steps this for every rat). */
export function eatNearby() {
  for (let i = W.foods.length - 1; i >= 0; i--) {
    const f = W.foods[i];
    if (Math.hypot(P.x - f.x, P.z - f.z) < 1 && Math.abs(P.y - f.y) < 1.2) { bury(f.m); W.foods.splice(i, 1); eat(f.kind, f.mold, f.x, f.y, f.z); }
  }
}
export { drain as drainHealth };

export function tickFood(dt) {
  const zone = aimZone();
  for (let i = W.foods.length - 1; i >= 0; i--) {
    const f = W.foods[i];
    f.safe -= dt;
    warnFood(f, zone, f.m);
    f.m.position.set(f.x, f.y + 0.4 + Math.sin(G.time * 3 + f.x) * 0.1, f.z);
    f.m.rotation.y += dt * 2;
    if (f.ms) f.ms.visible = !!P.scent || puOn('glow');
    if (Math.hypot(P.x - f.x, P.z - f.z) < 1 && Math.abs(P.y - f.y) < 1.2) {
      bury(f.m);
      W.foods.splice(i, 1);
      eat(f.kind, f.mold, f.x, f.y, f.z);
    }
  }
  for (const c of W.caches) {
    if (c.taken) continue;
    c.g.rotation.y += dt;
    warnFood(c, zone, c.g);
    if (Math.hypot(P.x - c.x, P.z - c.z) < 1.2 && Math.abs(P.y - c.y) < 1.3) {
      c.taken = true;
      bury(c.g);
      eat('cache', false, c.x, c.y, c.z);
      for (let k = 0; k < 8; k++) W.scraps.push({ x: c.x + rand(-0.6, 0.6), y: c.y, z: c.z + rand(-0.6, 0.6), pull: false, s: 0, ph: rand(0, 6) });
    }
  }
  drain(dt);
}

/** Health drains all the time: drainZone0 in the first zone, then drainBase + drainPerZone × zone, in HP per second. */
export const drainRate = () => ((run.tier || 0) === 0 ? TUNE.food.drainZone0 : TUNE.food.drainBase + TUNE.food.drainPerZone * (run.tier || 0)) * (run.drainM || 1);
function drain(dt) {
  if (run.mode === 'run') return; // Bite, Mutate, Escape: health drain is off
  if (G.god || G.state !== 'play') return;
  run.hp -= drainRate() * dt;
  run.drained = (run.drained || 0) + drainRate() * dt;
  onLowHp(); // packed cheese also saves you from the drain, not only from hits
  lowHealth();
  if (run.hp <= 0) { run.hp = 0; run.starved = true; die(); }
}
