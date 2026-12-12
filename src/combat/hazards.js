// Telegraphed area attacks and lingering ground puddles (fire, poison, sludge).
import * as THREE from 'three';
import { keep } from '../core/util.js';
import { G, P, W, run } from '../core/state.js';
import { scene } from '../render/renderer.js';
import { flameTex } from '../render/textures.js';
import { fx, boom, floorMarker, tickMarkers, attackerState } from '../fx/fx.js';
import { logAttack } from '../qa/atkLog.js';
import { TUNE } from '../tuning.js';
import { floorY } from '../world/grid.js';
import { hit, hurtP } from './combat.js';
import { PAL } from '../render/palette.js';
import { logPuddleTick } from '../qa/atkLog.js';

const PUD_CAP = 90;
const pudDiscGeo = new THREE.CircleGeometry(1, 40);
const pudSpr = [];
for (let i = 0; i < PUD_CAP; i++) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  s.visible = false;
  scene.add(s);
  pudSpr.push(s);
}
/** kind → [colour, damage per tick]. Enemy-owned puddles ('e') hurt the rat; 'p' ones hurt the horde. */
const PUD = { fire: [0xff7a2a, 5], poison: [0x8ad040, 4], sludge: [0x6ab030, 9], pfire: [0xff9a3a, 12], acid: [0x9be06a, 5] };

export function puddle(kind, x, z, R, t, own) {
  if (W.puddles.length >= PUD_CAP) W.puddles.shift();
  const p = { kind, x, z, y: floorY(x, z), R, t, max: t, own, tick: 0 };
  if (run.mode === 'run' && (own === 'e' || own === 'all')) {
    // P46-15: run-mode enemy puddles. First damage tick no earlier than puddleArm s after it appears; the visible disc
    // edge is exactly the damage radius for its whole life. Fire: PAL.warmBrown body + #FFF2DC flicker. Poison: PAL.lime.
    p.tick = TUNE.runMode.puddleArm;
    p.runPud = true;
    const fire = kind === 'fire';
    const m = new THREE.Mesh(pudDiscGeo, new THREE.MeshBasicMaterial({ color: fire ? PAL.warmBrown : kind === 'poison' ? PAL.lime : PUD[kind][0], transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, p.y + 0.04, z);
    m.scale.setScalar(R);
    scene.add(m);
    p.disc = m;
    if (fire) {
      const c = new THREE.Mesh(pudDiscGeo, new THREE.MeshBasicMaterial({ color: TUNE.runMode.tel.core, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
      c.rotation.x = -Math.PI / 2;
      c.position.y = 0.01;
      c.scale.setScalar(0.45);
      m.add(c);
      p.flick = c;
    }
  }
  W.puddles.push(p);
}

/** Telegraph a circle on the ground, then hit whatever is still inside when it fires. */
export function warn(x, z, R, t, dmg, o = {}) {
  const y = o.y ?? floorY(x, z);
  if (run.mode === 'run') {
    // R38 only: outline equals the damage radius. No red/yellow/purple rings.
    floorMarker(x, y, z, R, t, { own: o.own });
  } else {
    fx('warn', x, y, z, R, o.col || 0xffb020, t, 0, 0.5);
    fx('ring', x, y, z, R, o.col || 0xffd040, t, 0, 0.9);
  }
  W.hazQ.push({ x, y, z, R, t, t0: t, dmg, o });
}

export function tickHaz(dt) {
  P.slowT = (P.slowT || 0) - dt;
  tickMarkers(dt); // run-mode telegraphs advance on sim time, with the hazards they mark
  for (const h of W.hazQ) {
    // An attacker that is staggered / frozen mid-wind-up pauses its hit and its marker together; one that dies cancels both (P46-6).
    const as = run.mode === 'run' ? attackerState(h.o.own) : 0;
    if (as === 2) { h.done = true; continue; }
    if (as === 1) continue;
    h.t -= dt;
    if (h.t > 0) continue;
    h.done = true;
    if (run.mode === 'run') {
      const own = h.o.own, Tel = TUNE.runMode.tel;
      logAttack('area', h.x, h.z, h.R, { who: own?.type ?? h.o.tag ?? null, boss: !!own?.boss, wind: h.t0, min: h.o.min ?? (own ? (own.boss ? Tel.boss : own.heavy || own.type === 'brute' ? Tel.heavy : Tel.light) : null) });
    }
    if (h.dmg && Math.hypot(P.x - h.x, P.z - h.z) < h.R && Math.abs(P.y - h.y) < (h.o.tall || 2.6)) {
      hurtP(h.dmg, h.o.kb ? { x: h.x, z: h.z } : null);
      if (h.o.slow) P.slowT = 1.4;
      if (h.o.pull) { P.vy = Math.max(P.vy, 9); }
    }
    if (!h.o.silent) boom(h.x, h.y + 0.4, h.z, Math.min(h.R * 1.2, 6), h.o.col || 0xff6a3a);
    if (h.o.all) for (const e of W.enemies) if (!e.dead && !e.boss && e.type !== 'nest' && Math.hypot(e.x - h.x, e.z - h.z) < h.R + e.r) hit(e, h.dmg * 2, Math.atan2(e.x - h.x, e.z - h.z), 6, 'event', true);
    if (h.o.fn) h.o.fn();
  }
  keep(W.hazQ, h => !h.done);

  let i = 0;
  for (const p of W.puddles) {
    p.t -= dt;
    p.tick -= dt;
    const D = PUD[p.kind];
    if (p.tick <= 0) {
      p.tick = 0.45;
      if (p.own === 'e' || p.own === 'all') {
        if (Math.hypot(P.x - p.x, P.z - p.z) < p.R && Math.abs(P.y - p.y) < 1.2) { const before = run.hp; hurtP(D[1] * (1 + (run.T || 0) * 0.06), null, true); if (p.runPud && run.hp < before) logPuddleTick(p, before - run.hp); }
      }
      if (p.own !== 'e') {
        for (const e of W.enemies) {
          if (!e.dead && !e.fly && Math.hypot(e.x - p.x, e.z - p.z) < p.R + e.r && Math.abs(e.y - p.y) < 1.5) {
            hit(e, D[1], null, 0, p.kind === 'sludge' ? 'sludge' : 'fire', true);
            e.slow = 0.6;
            if (p.kind === 'sludge') { e.pT = Math.max(e.pT, 1.5); e.pD = Math.max(e.pD || 0, 4); }
          }
        }
      }
    }
    if (p.runPud) {
      if (p.flick) p.flick.material.opacity = 0.3 + 0.3 * Math.sin(G.time * 11 + p.x);
      if (p.t <= 0) { scene.remove(p.disc); p.disc.material.dispose(); if (p.flick) p.flick.material.dispose(); }
    } else {
    const sp = pudSpr[i++];
    if (sp) {
      sp.visible = true;
      sp.position.set(p.x, p.y + 0.35, p.z);
      const k = Math.max(0, Math.min(1, p.t, (p.max - p.t) * 4));
      sp.scale.set(p.R * 2.3 * k, p.R * 1.1 * k, 1);
      sp.material.color.setHex(D[0]);
      sp.material.opacity = 0.6 + 0.15 * Math.sin(G.time * 9 + p.x);
    }
    }
  }
  for (; i < pudSpr.length; i++) pudSpr[i].visible = false;
  for (const p of W.puddles) if (p.t <= 0 && p.disc) { scene.remove(p.disc); p.disc.material.dispose(); if (p.flick) p.flick.material.dispose(); p.disc = null; }
  keep(W.puddles, p => p.t > 0);
}
