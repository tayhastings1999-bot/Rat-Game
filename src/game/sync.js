// Pushes simulation state into the scene every frame: instanced mobs,
// pickups, projectiles, particles, gibs, health bars, and the rat + camera.
import { syncColony } from './colony.js';
import * as THREE from 'three';
import { rand, clamp, angD, keep, TAU, PI2, $ } from '../core/util.js';
import { G, P, W, run, st, settings } from '../core/state.js';
import { camera, sun, lantern, lampL, post, renderer, useOrtho, setOrthoWidth, orthoCam, perspCam } from '../render/renderer.js';
import { pickStep, orthoRadiusPx } from '../render/camstep.js';
import { heroSprite, beginHeroes, drawHero, endHeroes } from '../render/heroSprites.js';
import { heroAnimState, camBasis } from '../entities/player.js';
import { IMB, IMG, IMO, MOB_CAP, shadowIM, scrapIM, pprojIM, eprojIM, partIM, gibIM, scentIM, ringIM, dummy, tmpC, _v } from '../render/pools.js';
import { decal, puff, tickFx, PART_CAP } from '../fx/fx.js';
import { goreOn } from '../fx/gore.js';
import { animTick, writePose, rigTime } from '../render/rig.js';
import { tickAmbient } from '../fx/ambient.js';
import { M, G as GRAV, toW, floorY, forPlatsNear } from '../world/grid.js';
import { fadeU } from '../render/fade.js';
import { syncTurboFx } from './turbo.js';
import { coopAnimate, coopFrame } from './coop.js';
import { TUNE } from '../tuning.js';
import { PAL } from '../render/palette.js';
import { CORRUPT } from '../data/items.js';
import { isSewer } from '../data/world.js';
import { blob, ratExtras } from '../entities/rat.js';
import { newAnim, animateRat } from '../entities/ratAnim.js';
import { nearest } from '../combat/combat.js';
import { syncScent } from './scent.js';
import { sigPose } from './signature.js';
import { puOn } from './powerups.js';
import { feelDt, feelNow, lowHpVignette } from './hitstop.js';

G.camPos = new THREE.Vector3(0, 12, 12);
G.camOff = new THREE.Vector3();
const camLook = new THREE.Vector3();
const _fwd = new THREE.Vector3(0, 0, 1), _dir = new THREE.Vector3();
const want = new THREE.Vector3(), tgt = new THREE.Vector3(), shakeV = new THREE.Vector3();
let camFix = 0; // 0..1: how much the camera has lifted/pulled in to see past buildings
const lead = { x: 0, z: 0 };

const BAR_N = 16;
const barPool = [];
for (let i = 0; i < BAR_N; i++) {
  const d = document.createElement('div');
  d.className = 'ebar';
  d.innerHTML = '<i></i>';
  $('bars').appendChild(d);
  barPool.push(d);
}
const corruptCol = {};
for (const k in CORRUPT) corruptCol[k] = new THREE.Color(CORRUPT[k].col);

// Telegraph tints stay on the enemy hues (orange/purple/lime), never player red/blue/yellow/green.
const TK_RGB = { melee: [2.6, 1.15, 0.3], shot: [1.6, 0.8, 2.8], area: [2.6, 1.5, 0.25], heal: TUNE.runMode.healGlow.rgb };
function mobColor(e) {
  const t = G.time;
  if (e.flash > 0) return tmpC.setScalar(3.5);
  if (e.healT > 0) { const g = TUNE.runMode.healGlow.rgb, f = 0.75 + 0.25 * Math.sin(t * 24); return tmpC.setRGB(g[0] * f, g[1] * f, g[2] * f); } // Rot Priest heal
  if (e.thief || e.robber) return tmpC.setRGB(2.2, 1.2, 0.3);
  if (e.scab) return tmpC.setRGB(1.5, 0.6, 1.8);
  if (e.disguise) return P.scent ? tmpC.setRGB(2.3, 1.05, 0.3) : tmpC.setScalar(1);
  if (e.hidden) return tmpC.setRGB(1.4, 0.8, 2.4);
  if (e.rage > 0) return tmpC.setRGB(1.8, 0.9, 0.35);
  if (e.wind > 0 || e.tel > 0) { const c = TK_RGB[e.tk] || TK_RGB.melee, f = 0.8 + 0.25 * Math.sin(t * 40); return tmpC.setRGB(c[0] * f, c[1] * f, c[2] * f); }
  if (e.freezeT > 0) return tmpC.setRGB(0.9, 1.7, 2.3); // frozen (run-mode Frost mutations)
  if (e.shieldHp > 0) return tmpC.setRGB(1.6, 1.55, 1.45); // Shielded elite: bone shield up
  if (e.recov > 0) return tmpC.setRGB(1.35, 1.5, 1.75); // overextended: open for a punish
  if (P.scent) return tmpC.setRGB(2.3, 1.05, 0.3);
  if (e.bT > 0) return tmpC.setRGB(1.6, 0.8, 0.4);
  if (e.pT > 0) return tmpC.setRGB(1.2, 1.5, 0.4);
  if (e.corrupt) return tmpC.copy(corruptCol[e.corrupt]).multiplyScalar(0.9).addScalar(0.55 + 0.25 * Math.sin(t * 6 + e.ph));
  if (e.ward > 0) return tmpC.setRGB(0.7, 1, 1.6);
  if (e.mut) return tmpC.setRGB(0.95, 1.2, 0.8);
  if (e.slow > 0) return tmpC.setRGB(0.8, 0.9, 1.3);
  return tmpC.setScalar(1);
}

/**
 * Whole-body pose for an instanced creature: gait bob, crouch on the wind-up,
 * stretch on the strike, landing squash, a lean into turns and a wobble away
 * from the last hit. Limbs, head, tail and wings are posed by the rig shader.
 */
function poseMatrix(e) {
  const sc = e.sc || 1, coil = Math.max(0, -(e.ap || 0)), strike = Math.max(0, e.ap || 0), fl = e.fl || 0;
  const rel = angD(e.hitA ?? e.ang, e.ang), fwd = strike * 0.12 * sc;
  const bob = e.fly ? Math.sin(G.time * 6 + e.ph) * 0.15 : Math.abs(Math.sin(e.gph || 0)) * 0.07 * (e.gam || 0) * sc + Math.sin(G.time * 2.2 + e.ph) * 0.01 * sc;
  dummy.position.set(e.x + Math.sin(e.ang) * fwd, e.y + (e.disguise ? 0 : bob) + (e.lift || 0), e.z + Math.cos(e.ang) * fwd);
  dummy.rotation.set((e.pitch || 0) + coil * 0.14 - strike * 0.06 + Math.cos(rel) * fl * 0.3 + (e.recov > 0 ? 0.08 : 0), e.ang,
    (e.roll || 0) + (e.lean || 0) * (e.fly ? 1 : 0.5) - Math.sin(rel) * fl * 0.3 + (e.fly ? Math.sin(G.time * 10 + e.ph) * 0.12 : 0));
  const sy = clamp(1 - coil * 0.16 - strike * 0.07 + (e.sq || 0) - (e.flash > 0 ? 0.1 : 0), 0.6, 1.4), sz = 1 + strike * 0.16 + coil * 0.04;
  // Clawing up out of the gutter (or dropping in from above) when it spawns.
  const em = e.emT > 0 ? 1 - e.emT / 0.5 : 1, es = 0.55 + 0.45 * em;
  if (em < 1) dummy.position.y += e.fly ? (1 - em) * 3 : -(1 - em) * (1 - em) * (e.h || 1) * 0.9;
  dummy.scale.set(sc / Math.sqrt(sy) * es, sc * sy * es, sc * sz / Math.sqrt(sy) * es);
  dummy.updateMatrix();
}

// Mobs outside the camera view skip animation and GPU upload (late-game lag fix).
const frustum = new THREE.Frustum(), _m4 = new THREE.Matrix4(), _sph = new THREE.Sphere();
const onScreen = e => { _sph.center.set(e.x, e.y + (e.h || 1) * 0.5, e.z); _sph.radius = (e.r || 0.5) * (e.sc || 1) + 1.5; return frustum.intersectsSphere(_sph); };

export function sync(dt) {
  const vdt = G.qaHold ? dt : feelDt(G, dt);
  rigTime.value = feelNow(G);
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(_m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse.copy(camera.matrixWorld).invert()));
  tickAmbient(vdt);
  const cnt = {};
  for (const k in IMB) cnt[k] = 0;
  let rings = 0;
  for (const e of W.enemies) {
    if (e.mesh) {
      if (e.type === 'nest' || e.rival || e.reaper) continue; // these place their own meshes
      e.mesh.visible = !e.hidden;
      const rg = e.mesh.userData.rig;
      if (rg) { animTick(e, dt, e.mesh.userData.rigKey, P.x, P.z); writePose(e, rg.rA.value, rg.rB.value); }
      const fl = e.fl || 0, rel = angD(e.hitA ?? e.ang, e.ang), coil = Math.max(0, -(e.ap || 0));
      e.mesh.position.set(e.x, e.y + (e.fly ? 0 : Math.abs(Math.sin(e.gph || 0)) * 0.08 * (e.gam || 0)), e.z);
      e.mesh.rotation.set((e.pitch || 0) + coil * 0.08 + Math.cos(rel) * fl * 0.12, e.ang, (e.roll || 0) + (e.lean || 0) * 0.4 - Math.sin(rel) * fl * 0.12);
      const em = e.invuln > 0 ? 0.4 + 0.3 * Math.sin(G.time * 30) : e.flash > 0 ? 0.5 : (e.st === 'wind' || e.tel > 0 || e.wind > 0) ? 0.3 + 0.2 * Math.sin(G.time * 40) : e.pred && e.mode === 'hunt' ? 0.12 : 0;
      if (e.brain && (e.brain.exposed > 0 || e.brain.stagger > 0)) e.mesh.material.emissive.setRGB(0.45 + 0.25 * Math.sin(G.time * 16), 0.35, 0.05);
      else if (e.healT > 0) { const g = TUNE.runMode.healGlow.rgb; e.mesh.material.emissive.setRGB(g[0] * 0.3, g[1] * 0.3, g[2] * 0.3); }
      else if (e.st === 'wind' || e.tel > 0 || e.wind > 0) { const c = TK_RGB[e.tk] || TK_RGB.melee; e.mesh.material.emissive.setRGB(c[0] * em * 0.5, c[1] * em * 0.5, c[2] * em * 0.5); }
      else e.mesh.material.emissive.setScalar(em);
      continue;
    }
    if (e.hidden && !P.scent && !puOn('glow')) continue; // lurkers in their cracks: only your nose (or Glow Eyes) finds them
    if (!onScreen(e)) continue;
    const i = cnt[e.type]++;
    if (i >= MOB_CAP) continue;
    animTick(e, dt, e.type, P.x, P.z);
    writePose(e, IMB[e.type].userData.rA, IMB[e.type].userData.rB, i);
    if (e.disguise) { IMB[e.type].userData.rA.setXYZW(i, 0, 1, 0, 0); IMB[e.type].userData.rB.setXYZW(i, 0, 0, e.fl * 0.6, 0); }
    poseMatrix(e);
    IMB[e.type].setMatrixAt(i, dummy.matrix);
    IMG[e.type].setMatrixAt(i, dummy.matrix);
    IMB[e.type].setColorAt(i, mobColor(e));
    if ((e.corrupt || e.champion || e.ward > 0 || e.hexT > 0) && rings < 120) {
      const gy = e.fly ? floorY(e.x, e.z) : e.y;
      dummy.position.set(e.x, gy + 0.08, e.z);
      dummy.rotation.set(0, G.time * 2, 0);
      dummy.scale.setScalar(e.r * (e.champion ? 2.6 : 1.8) * (1 + 0.08 * Math.sin(G.time * 8 + e.ph)));
      dummy.updateMatrix();
      ringIM.setMatrixAt(rings, dummy.matrix);
      ringIM.setColorAt(rings, e.hexT > 0 ? tmpC.setHex(0xc070ff) : e.champion ? tmpC.setHex(PAL.bone) : e.corrupt ? corruptCol[e.corrupt] : tmpC.setHex(0x7a3cff));
      rings++;
    }
  }
  // Blob shadows under every creature.
  let sh = 0;
  for (const e of W.enemies) {
    if (e.dead || e.hidden || e.type === 'nest' || sh >= 260 || !onScreen(e)) continue;
    const gy = floorY(e.x, e.z), hgt = Math.max(0, e.y - gy);
    dummy.position.set(e.x, (e.y >= gy - 0.2 ? gy : e.y) + 0.04, e.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(e.r * 2.4 * Math.max(0.35, 1 - hgt * 0.08) * (e.boss ? 1.2 : 1));
    dummy.updateMatrix();
    shadowIM.setMatrixAt(sh++, dummy.matrix);
  }
  shadowIM.count = sh;
  shadowIM.instanceMatrix.needsUpdate = true;
  ringIM.count = rings;
  ringIM.instanceMatrix.needsUpdate = true;
  if (ringIM.instanceColor) ringIM.instanceColor.needsUpdate = true;
  // Ragdoll corpses: a short tumble along the killing blow, then they pop.
  // In run mode, a fresh corpse stays on the floor as a gnaw target (cream pulse outline).
  keep(W.corpses, c => {
    c.t += vdt;
    const edible = run.mode === 'run' && !c.eaten && (c.freshT || 0) > 0;
    if (edible) c.freshT -= vdt;
    const stay = run.mode === 'run' && !c.eaten && ((c.freshT || 0) > 0);
    if (!stay && c.t >= (run.mode === 'run' ? 0.7 : c.life)) {
      puff(c.x, c.y + 0.2, c.z, c.col, 4, 2);
      decal(c.x, floorY(c.x, c.z) + 0.012, c.z, rand(0.7, 1.2) * c.sc, c.blood);
      return false;
    }
    const gy = floorY(c.x, c.z);
    c.vy -= GRAV * 1.3 * vdt;
    c.x += c.vx * vdt; c.z += c.vz * vdt; c.y += c.vy * vdt;
    if (c.y <= gy) { c.y = gy; c.vy = Math.abs(c.vy) > 3 ? -c.vy * 0.3 : 0; c.vx *= 0.6; c.vz *= 0.6; c.sx *= 0.5; c.sz *= 0.5; }
    c.rx += c.sx * vdt; c.rz += c.sz * vdt;
    const i = cnt[c.type]++;
    if (i >= MOB_CAP || !IMB[c.type]) return true;
    const u = stay ? Math.min(1, c.t / 0.55) : c.t / c.life;
    const shrink = stay ? 1 : (u > 0.7 ? 1 - (u - 0.7) / 0.3 * 0.6 : 1);
    dummy.position.set(c.x, c.y, c.z);
    dummy.rotation.set(stay && u >= 1 ? 1.2 : c.rx, c.ang, stay && u >= 1 ? 0.2 : c.rz + (c.fly ? c.t * 9 : 0));
    dummy.scale.set(c.sc * shrink, c.sc * shrink * (stay ? 0.85 : (u > 0.7 ? 0.7 : 1)), c.sc * shrink);
    dummy.updateMatrix();
    IMB[c.type].setMatrixAt(i, dummy.matrix);
    IMG[c.type].setMatrixAt(i, dummy.matrix);
    if (stay) {
      // 1 px cream #EADBC0 pulse so edible corpses read as gnaw targets.
      const pulse = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin((G.time || 0) * 8 + (c.x || 0)));
      IMB[c.type].setColorAt(i, tmpC.setHex(0xeadbc0).multiplyScalar(pulse));
    } else {
      IMB[c.type].setColorAt(i, tmpC.setScalar(0.45));
    }
    IMB[c.type].userData.rA.setXYZW(i, c.gph, 0.6, 1, c.ph);
    IMB[c.type].userData.rB.setXYZW(i, 0, 0, Math.sin(c.t * 30) * 0.6, c.t * 30);
    return true;
  });
  syncColony(dt); // the swarm prototype's rats
  let onScreenMobs = 0;
  for (const k in cnt) onScreenMobs += cnt[k];
  for (const k in IMB) {
    const n = Math.min(MOB_CAP, cnt[k]);
    IMB[k].userData.rA.needsUpdate = IMB[k].userData.rB.needsUpdate = true;
    IMB[k].count = IMG[k].count = IMO[k].count = n;
    IMO[k].visible = onScreenMobs <= TUNE.art.outlineMaxMobs;
    IMB[k].instanceMatrix.needsUpdate = IMG[k].instanceMatrix.needsUpdate = true;
    if (IMB[k].instanceColor) IMB[k].instanceColor.needsUpdate = true;
  }
  let n = 0;
  for (const g of W.scraps) {
    if (n >= 600) break;
    dummy.position.set(g.x, g.y + 0.3 + Math.sin(G.time * 3 + g.ph) * 0.06, g.z);
    dummy.rotation.set(PI2 * 0.6, G.time * 2 + g.ph, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    scrapIM.setMatrixAt(n++, dummy.matrix);
  }
  scrapIM.count = n;
  scrapIM.instanceMatrix.needsUpdate = true;
  // Projectiles: player shots are stretched along their flight path; enemy globs tumble.
  const putP = (im, arr, streak) => {
    let n = 0;
    for (const p of arr) {
      if (n >= 320) break;
      dummy.position.set(p.x, p.y, p.z);
      if (streak) {
        const sp = Math.hypot(p.vx, p.vy, p.vz) || 1;
        _dir.set(p.vx / sp, p.vy / sp, p.vz / sp);
        dummy.quaternion.setFromUnitVectors(_fwd, _dir);
        const s = p.size || 1;
        dummy.scale.set(s * 0.8, s * 0.8, s * Math.min(3, 1 + sp * 0.07));
      } else {
        dummy.rotation.set(G.time * 5, G.time * 3, 0);
        dummy.scale.setScalar(p.size || 1);
      }
      dummy.updateMatrix();
      im.setMatrixAt(n, dummy.matrix);
      im.setColorAt(n, tmpC.setHex(p.col));
      n++;
    }
    im.count = n;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
  };
  putP(pprojIM, W.pproj, true);
  putP(eprojIM, W.eproj, false);
  for (const p of W.parts) {
    p.life -= vdt;
    if (!p.ng) p.vy -= 14 * vdt;
    p.x += p.vx * vdt; p.y += p.vy * vdt; p.z += p.vz * vdt;
    const gy = floorY(p.x, p.z);
    if (p.y <= gy && p.vy < 0) { if (p.b && goreOn(settings) && Math.random() < TUNE.gore.splatChance) decal(p.x, gy, p.z, rand(TUNE.gore.splatMin, TUNE.gore.splatMax), p.c); p.life = 0; }
  }
  keep(W.parts, p => p.life > 0);
  n = 0;
  for (const p of W.parts) {
    if (n >= (TUNE.gore.partCap || PART_CAP)) break;
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(p.b ? p.s : Math.min(1, p.life * 2.5) * p.s);
    dummy.updateMatrix();
    partIM.setMatrixAt(n, dummy.matrix);
    partIM.setColorAt(n, tmpC.setHex(p.c));
    n++;
  }
  partIM.count = n;
  partIM.instanceMatrix.needsUpdate = true;
  if (partIM.instanceColor) partIM.instanceColor.needsUpdate = true;
  n = 0;
  for (const g of W.gibs) {
    g.life -= vdt;
    if (!g.rest) {
      g.vy -= GRAV * vdt;
      const ox = g.x, oz = g.z;
      g.x += g.vx * vdt; g.y += g.vy * vdt; g.z += g.vz * vdt; g.rx += g.sp * vdt;
      const gy = floorY(g.x, g.z) + 0.06;
      if (g.y < gy) {
        if (gy - g.y > 1.5) { g.x = ox; g.z = oz; g.vx *= -0.4; g.vz *= -0.4; }
        else {
          g.y = gy;
          if (!g.hit) { g.hit = true; decal(g.x, gy - 0.05, g.z, rand(0.4, 0.9), g.c === 0x5a0808 ? 0x7a0808 : g.c); }
          if (Math.abs(g.vy) < 1.8) g.rest = true;
          else { g.vy *= -0.3; g.vx *= 0.55; g.vz *= 0.55; g.sp *= 0.5; }
        }
      }
    }
    if (n < (TUNE.gore.gibCap || 400)) {
      dummy.position.set(g.x, g.y, g.z);
      dummy.rotation.set(g.rx, g.ry, 0);
      const k = Math.min(1, g.life) * g.s;
      dummy.scale.set(k * g.l, k, k);
      dummy.updateMatrix();
      gibIM.setMatrixAt(n, dummy.matrix);
      gibIM.setColorAt(n, tmpC.setHex(g.c));
      n++;
    }
  }
  keep(W.gibs, g => g.life > 0);
  gibIM.count = n;
  gibIM.instanceMatrix.needsUpdate = true;
  if (gibIM.instanceColor) gibIM.instanceColor.needsUpdate = true;
  tickFx(vdt);
  n = 0;
  if (P.scent && G.state === 'play') for (const sp of W.scentPaths) {
    const L = sp.p.length;
    for (let i = 0; i < L && n < 600; i++) {
      const k = sp.p[i], x = toW(k % M.W), z = toW((k / M.W) | 0), w = Math.max(0, Math.sin(i * 0.8 + G.time * (sp.loop ? 3 : -6)));
      dummy.position.set(x, floorY(x, z) + 0.45 + w * 0.25, z);
      dummy.rotation.set(0, G.time, 0);
      dummy.scale.setScalar(i === L - 1 && !sp.loop ? 2.4 : 0.5 + w * 0.9);
      dummy.updateMatrix();
      scentIM.setMatrixAt(n, dummy.matrix);
      scentIM.setColorAt(n, tmpC.setHex(sp.col));
      n++;
    }
  }
  scentIM.count = n;
  scentIM.instanceMatrix.needsUpdate = true;
  if (scentIM.instanceColor) scentIM.instanceColor.needsUpdate = true;
  syncScent();
  post.uniforms.scent.value += ((P.scent && G.state !== 'menu' ? 1 : 0) - post.uniforms.scent.value) * Math.min(1, 6 * dt);
  // Health bars over big and elite enemies.
  let bi = 0;
  if (G.state === 'play') for (const e of W.enemies) {
    if (!e.bar || e.boss || e.dead || e.hidden || bi >= BAR_N) continue;
    if (Math.hypot(e.x - P.x, e.z - P.z) > 26) continue;
    _v.set(e.x, e.y + e.h * (e.pred ? 1.45 : 1) + 0.25, e.z).project(camera);
    if (_v.z > 1) continue;
    const el = barPool[bi++];
    el.style.display = 'block';
    el.style.transform = `translate(${(_v.x * 0.5 + 0.5) * innerWidth}px,${(-_v.y * 0.5 + 0.5) * innerHeight}px) translate(-50%,-100%)`;
    el.firstChild.style.width = Math.max(0, e.hp / e.maxHp * 100) + '%';
    el.firstChild.style.background = e.corrupt ? '#' + CORRUPT[e.corrupt].col.toString(16).padStart(6, '0') : '#d8342c';
  }
  for (; bi < BAR_N; bi++) barPool[bi].style.display = 'none';
  // Real point lights on the nearest lamps.
  const blackout = run.mods && run.mods.includes('blackout');
  const ls = W.lamps.map(l => [(l.x - P.x) ** 2 + (l.z - P.z) ** 2, l]).sort((a, b) => a[0] - b[0]);
  lampL.forEach((L, i) => {
    const l = ls[i];
    if (!l || blackout) { L.visible = false; return; }
    L.visible = true;
    L.position.set(l[1].x, l[1].y, l[1].z);
    L.intensity = (3.6 + Math.sin(G.time * 9 + i * 3) * 0.4) * (1 - G.darkness * 0.9);
  });
  const lr = $('lockRet'), lk = G.lockOn;
  if (lk && G.state === 'play' && !lk.hidden) {
    _v.set(lk.x, lk.y + lk.h * 0.55, lk.z).project(camera);
    lr.style.display = 'block';
    lr.style.transform = `translate(${(_v.x * 0.5 + 0.5) * innerWidth}px,${(-_v.y * 0.5 + 0.5) * innerHeight}px) translate(-50%,-50%) rotate(${G.time * 90}deg)`;
  } else lr.style.display = 'none';
}

export function animate(dt) {
  if (!G.rat) return;
  const vdt = G.qaHold ? dt : feelDt(G, dt);
  beginHeroes();
  heroI = 0;
  poseRat(vdt, blob);
  coopAnimate(vdt, poseRat);
  animateCamera(vdt);
  endHeroes(camera);
}

/** Pose the active rat's model and its blob shadow (co-op runs this once per rat). */
let heroI = 0;
function poseRat(dt, shadow) {
  const rat = G.rat, hi = heroI++;
  // Sprite path (TUNE.sprite.mode mixed/sprite + a loaded "heroes" atlas with this class): billboard
  // sprite instead of the mesh. Without an atlas this is skipped and the mesh path below is untouched.
  if (heroSprite(run.cls) && spriteRat(rat, hi, shadow)) return;
  if (rat.g.userData.spriteHid) { rat.g.userData.spriteHid = false; rat.g.visible = true; }
  const t = feelNow(G), bulk = rat.bulk || 1;
  rat.g.position.set(P.x, P.y, P.z);
  rat.g.rotation.y += angD(P.facing, rat.g.rotation.y) * (1 - Math.exp(-18 * dt));
  const A = rat.anim || (rat.anim = newAnim());
  if (A.php != null && run.hp < A.php - 0.5) A.hurt = 1;
  A.php = run.hp;
  if (G.victoryT > 0) { A.victory = G.victoryT; G.victoryT = 0; }
  const lk = G.lockOn && !G.lockOn.dead ? G.lockOn : nearest(8);
  const hpF = clamp(run.hp / (st.maxHp || 1), 0, 1);
  animateRat(rat, A, {
    x: P.x, y: P.y, z: P.z, onGround: P.onGround, vy: P.vy, sprint: false, climbing: P.climbing, t,
    attacking: P.swing > 0 || P.throwT > 0 || P.atk > 0, hurt01: 1 - hpF,
    lookYaw: lk ? angD(Math.atan2(lk.x - P.x, lk.z - P.z), rat.g.rotation.y) : null,
  }, dt);
  const at = P.atk > 0 ? Math.sin(P.atk / 0.22 * Math.PI) : 0, chew = P.chewing ? Math.abs(Math.sin(t * 22)) : 0;
  if (at) {
    rat.body.position.z += at * 0.18;
    rat.body.rotation.x += at * 0.15;
    rat.head.position.z += at * 0.2;
    rat.legs[0].rotation.x -= at * 1.4;
    rat.legs[1].rotation.x -= at * 1.4;
  }
  rat.head.rotation.x += chew * 0.2;
  rat.jaw.rotation.x += at * 0.7 + chew * 0.6 + (P.carry ? 0.5 : 0);
  let sx = 1, sy = rat.g.userData.sq || 1, sz = 1;
  if (P.squeeze) { sy = 0.55; sx = 0.72; sz = 1.25; }
  rat.g.scale.set(sx / Math.sqrt(sy) * bulk, sy * bulk, sz / Math.sqrt(sy) * bulk);
  ratExtras(rat, A, hpF, dt);
  // Melee swing: wind-up twist, a fast strike with the leading forepaw and a bite, then follow-through.
  if (P.swing > 0) {
    const len = P.swingHeavy ? 0.3 : 0.24, u = 1 - P.swing / len, side = P.swingSide || 1;
    const strike = Math.sin(clamp((u - 0.18) / 0.5, 0, 1) * Math.PI);
    const tw = u < 0.2 ? -side * 0.45 * (u / 0.2) : side * 0.6 * Math.sin(clamp((u - 0.2) / 0.4, 0, 1) * Math.PI / 2) * (1 - clamp((u - 0.65) / 0.35, 0, 1));
    rat.body.rotation.y = tw;
    rat.head.rotation.y = tw * 0.8;
    rat.body.position.z = strike * 0.22;
    rat.head.position.z = 0.66 + strike * 0.26;
    rat.jaw.rotation.x = 0.22 + strike * 0.9;
    const paw = rat.legs[side > 0 ? 1 : 0];
    paw.rotation.x = -1.9 * strike;
    paw.rotation.z = side * 0.9 * strike;
    rat.tail.forEach((s, i) => { s.rotation.y -= tw * 0.25 * (1 - i / rat.tail.length); });
  } else if (P.throwT > 0) {
    // Ranged throw: rear back, whip the forepaw over, a little recoil through the body.
    const u = 1 - P.throwT / 0.26, paw = rat.legs[1];
    paw.rotation.x = u < 0.35 ? -2.4 * (u / 0.35) : -2.4 + 3.0 * ((u - 0.35) / 0.65);
    paw.rotation.z = 0.35 * Math.sin(u * Math.PI);
    rat.body.position.z = -0.12 * Math.sin(u * Math.PI);
    rat.head.rotation.x = -0.25 * Math.sin(u * Math.PI);
    rat.body.rotation.y = 0.2 * Math.sin(u * Math.PI);
  } else {
    rat.legs.forEach(l => { l.rotation.z *= Math.max(0, 1 - dt * 12); });
  }
  sigPose(rat);
  rat.g.visible = P.inv > 0 && P.roll <= 0 && G.state === 'play' ? Math.floor(t * 24) % 2 === 0 : true;
  rat.head.visible = P.roll <= 0;
  if (P.roll > 0) { const u = 1 - P.roll / 0.3; rat.body.rotation.x = -u * TAU; rat.body.position.y = 0.42; rat.g.scale.set(bulk, 0.8 * bulk, 0.9 * bulk); }
  let gy = floorY(P.x, P.z, true);
  if (gy > P.y + 0.05) gy = P.y;
  forPlatsNear(P.x, P.z, 0, p => { if (!p.carried && Math.abs(P.x - p.x) < p.w / 2 && Math.abs(P.z - p.z) < p.d / 2 && p.y <= P.y + 0.05 && p.y > gy) gy = p.y; });
  shadow.position.set(P.x, gy + 0.03, P.z);
  shadow.scale.setScalar(clamp(1 - (P.y - gy) * 0.08, 0.4, 1));
  if (shadow.children[0]) shadow.children[0].scale.setScalar(1 + TUNE.art.ringPulse * Math.sin(t * 6));
}

/** Draw the active rat as a sprite. False (mesh fallback) when the atlas lacks a usable frame. */
function spriteRat(rat, hi, shadow) {
  const s = heroAnimState(P), b = camBasis();
  // World facing (sin f, cos f) → screen angle: x along camera right, y along camera forward (up-screen).
  const fx = Math.sin(s.facing), fz = Math.cos(s.facing), ang = Math.atan2(fx * b.fx + fz * b.fz, fx * b.rx + fz * b.rz);
  const blink = P.inv > 0 && P.roll <= 0 && G.state === 'play' && Math.floor(G.time * 24) % 2 === 1;
  const ok = !blink ? drawHero(run.cls, s, ang, feelNow(G), P.x, P.y, P.z, TUNE.coop.colors?.[hi] ?? null, 0, P.squeeze ? 1.2 : 1, P.squeeze ? 0.7 : 1) : true;
  if (!ok) return false;
  rat.g.position.set(P.x, P.y, P.z);
  rat.g.visible = false; rat.g.userData.spriteHid = true;
  shadow.position.set(P.x, floorY(P.x, P.z, true) + 0.03, P.z);
  return true;
}

let zoomStep = null;
function animateCamera(dt) {

  // Camera: a fixed angle that follows the rat. Walls in the way get a dithered see-through
  // hole (render/fade.js) instead of moving the camera. Inside a duct or a building the
  // camera tips further over to look down into the cutaway.
  const C = TUNE.camera, play = G.state === 'play';
  const lv = Math.hypot(P.vx, P.vz) * C.lead, lk = lv > C.leadMax ? C.leadMax / lv : 1;
  lead.x += ((play ? P.vx * C.lead * lk : 0) - lead.x) * Math.min(1, dt * 3);
  lead.z += ((play ? P.vz * C.lead * lk : 0) - lead.z) * Math.min(1, dt * 3);
  // TD-3: orthographic in play (and paused/map over play); perspective for menus, nest and cinematics.
  const ortho = C.ortho && (play || G.state === 'paused' || G.state === 'map');
  useOrtho(ortho);
  const fov = C.fov + (P.slam ? 7 : 0) + (P.roll > 0 ? 2 : 0);
  if (!ortho && Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 6); camera.updateProjectionMatrix(); }
  tgt.set(P.x + G.camOff.x + (P.inDuct || P.inBldg ? 0 : lead.x), P.y + 1, P.z + G.camOff.z + (P.inDuct || P.inBldg ? 0 : lead.z));
  // Co-op: frame every standing rat, pulling back as they spread out (TUNE.coop.cam*).
  const cf = play ? coopFrame() : null;
  if (cf) tgt.set(cf.x + G.camOff.x, cf.y + 1, cf.z + G.camOff.z);
  const cut = (P.inDuct || P.inBldg) ? 1 : 0;
  camFix += (cut - camFix) * Math.min(1, (cut > camFix ? 8 : 2.5) * dt);
  const base = G.state === 'menu' ? G.camPitch : C.pitch, pitch = base + (C.cutPitch - base) * camFix;
  // In play the camera is sized by how many world units it shows across (TUNE.camera.width);
  // co-op widens it to the box around every standing rat plus padding. Menus keep G.camDist.
  const across = 2 * Math.tan(C.fov * Math.PI / 360) * perspCam.aspect;
  let wantW;
  if (ortho) {
    // Stepped zoom: the player's step, or for co-op the smallest step that fits every rat (with hysteresis).
    const aspect = (orthoCam.right - orthoCam.left) / (orthoCam.top - orthoCam.bottom);
    const own = G.camWidth || C.width;
    const need = cf ? Math.max(cf.spanX, cf.spanZ * aspect) + 2 * TUNE.coop.camPad : 0;
    zoomStep = cf ? Math.max(own, pickStep(need, C.steps, zoomStep, C.stepHyst)) : own;
    wantW = zoomStep;
    // Ortho has no FOV: the slam/roll punch is a small width change instead.
    const punch = 1 + (P.slam ? 0.12 : 0) + (P.roll > 0 ? 0.03 : 0), cur = orthoCam.right - orthoCam.left;
    setOrthoWidth(cur + (wantW * punch - cur) * Math.min(1, dt * 6));
  } else wantW = cf ? clamp(Math.max(cf.spanX, cf.spanZ * perspCam.aspect) + 2 * TUNE.coop.camPad, Math.max(C.minWidth, G.camWidth || C.width), C.maxWidth) : (G.camWidth || C.width);
  // Ortho keeps the same eye distance (near/far, fog and the fade hole read it); size comes from the frustum.
  const dist = G.state === 'menu' ? G.camDist : wantW / across;
  want.set(tgt.x - Math.sin(G.camYaw) * dist * Math.cos(pitch), tgt.y + dist * Math.sin(pitch), tgt.z - Math.cos(G.camYaw) * dist * Math.cos(pitch));
  G.camPos.lerp(want, 1 - Math.exp(-10 * dt));
  camLook.lerp(tgt, 1 - Math.exp(-14 * dt));
  // Trauma-based shake: G.shake writers still bump a floor; amplitude is trauma², capped.
  const F = TUNE.feel;
  G.trauma = Math.min(F.shakeCap, Math.max(G.trauma || 0, G.shake || 0));
  G.shake = Math.max(0, G.shake - dt * F.shakeDecay);
  G.trauma = Math.max(0, G.trauma - dt * F.shakeDecay);
  camera.position.copy(G.camPos).add(shakeV.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(G.trauma * G.trauma * F.shakeAmp * settings.shake));
  camera.lookAt(camLook);
  syncFade();
  syncTurboFx(dt);
  sun.position.set(P.x + 10, P.y + 26, P.z + 8);
  sun.target.position.set(P.x, P.y, P.z);
  lantern.position.set(P.x, P.y + 2.4, P.z);
  G.flash = Math.max(0, G.flash - dt * 3);
  const U = post.uniforms;
  U.hurt.value = G.flash;
  U.gold.value = G.flashGold || 0;
  U.time.value = G.time;
  U.low.value = G.state === 'play' ? lowHpVignette(run.hp, st.maxHp) : 0;
  U.moon.value += ((run.moon && G.state !== 'menu' ? 1 : 0) - U.moon.value) * Math.min(1, 2 * dt);
  U.dark.value = G.darkness;
  U.toxic.value += ((isSewer() && G.state !== 'menu' ? 1 : 0) - U.toxic.value) * Math.min(1, 2 * dt);
}

/** Point the see-through hole at the rat: its screen position and a radius sized in world units. */
const _fv = new THREE.Vector3(), _sz = new THREE.Vector2();
function syncFade() {
  const C = TUNE.camera, on = C.fade && (G.state === 'play' || G.state === 'paused' || G.state === 'map') && !(P.inDuct || P.inBldg);
  fadeU.fadeAmt.value += ((on ? C.fadeOpacity : 0) - fadeU.fadeAmt.value) * 0.25;
  if (fadeU.fadeAmt.value < 0.01) { fadeU.fadeAmt.value = 0; return; }
  camera.updateMatrixWorld();
  fadeU.fadeRat.value.set(P.x, P.y + 0.6, P.z);
  fadeU.fadeCam.value.copy(camera.position);
  renderer.getSize(_sz);
  _fv.copy(fadeU.fadeRat.value).project(camera);
  const dist = camera.position.distanceTo(fadeU.fadeRat.value);
  const rPx = camera.isOrthographicCamera ? orthoRadiusPx(C.fadeRadius, camera.top, _sz.y)
    : C.fadeRadius / (dist * Math.tan(camera.fov * Math.PI / 360)) * (_sz.y / 2);
  fadeU.fadeScr.value.set((_fv.x * 0.5 + 0.5) * _sz.x, (_fv.y * 0.5 + 0.5) * _sz.y, rPx);
}
