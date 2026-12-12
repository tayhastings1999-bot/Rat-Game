// Run-mode room hazards (Rat 3, ACT1_ROOMS.md): Sluice water lanes that slow you and push you
// along, Cistern islands in wadeable rot-water, and the Overflow spillway. The water is a layer on
// top of plain floor tiles, so pathing, spawns and collision never change (no stalemates); its
// effects run here every frame. The only damaging part, rot boils, telegraphs with the R38 marker
// through warn() (outline = damage radius, held until it bursts). Numbers: TUNE.runMode.haz.
import * as THREE from 'three';
import { G, P, W, run } from '../core/state.js';
import { TUNE } from '../tuning.js';
import { world } from '../render/renderer.js';
import { waterTex } from '../render/textures.js';
import { toW, toG, T } from '../world/grid.js';
import { warn } from '../combat/hazards.js';
import { arenaRoom } from '../world/arenaGen.js';
import { sfx } from '../audio/audio.js';

const H = () => TUNE.runMode.haz;
let cur = null; // { kind, tiles: Map(key -> [cx, cz]), mesh, tex, boilT, boils }
const key = (gx, gz) => gx * 1000 + gz;

/** Tile layout for a hazard kind inside the arena room: [gx, gz, currentX, currentZ][]. */
export function hazardTiles(kind) {
  const r = arenaRoom(), out = [];
  const { x, y, w, h } = r;
  if (kind === 'sluice') {
    // Two lanes, two tiles wide, running opposite ways across the room.
    for (let gx = x; gx < x + w; gx++) {
      for (const gz of [y + 3, y + 4]) out.push([gx, gz, 1, 0]);
      for (const gz of [y + 7, y + 8]) out.push([gx, gz, -1, 0]);
    }
  } else if (kind === 'cistern') {
    // Wadeable water with five dry islands: the centre and four corners.
    const cx = x + (w >> 1), cy = y + (h >> 1);
    for (let gz = y + 1; gz < y + h - 1; gz++) for (let gx = x + 1; gx < x + w - 1; gx++) {
      const centre = Math.abs(gx - cx + 0.5) <= 1.5 && Math.abs(gz - cy + 0.5) <= 1.5;
      const corner = (gx <= x + 2 || gx >= x + w - 3) && (gz <= y + 2 || gz >= y + h - 3);
      if (!centre && !corner) out.push([gx, gz, 0, 0]);
    }
  } else if (kind === 'overflow') {
    // A spillway two tiles wide pouring north to south through the middle.
    const cx = x + (w >> 1);
    for (let gz = y; gz < y + h; gz++) for (const gx of [cx - 1, cx]) out.push([gx, gz, 0, 1]);
  }
  return out;
}

function clearHazards() {
  if (cur && cur.mesh) { world.remove(cur.mesh); cur.mesh.geometry.dispose(); cur.mesh.material.dispose(); if (cur.tex) cur.tex.dispose(); }
  cur = null;
}

/** Called after each run-mode room is built. kind: 'sluice' | 'cistern' | 'overflow' | undefined. */
export function setupHazards(kind) {
  clearHazards();
  if (!kind || !H()[kind]) return;
  const list = hazardTiles(kind), tiles = new Map();
  const pos = [], uv = [], idx = [];
  for (const [gx, gz, cx, cz] of list) {
    tiles.set(key(gx, gz), [cx, cz]);
    const x = toW(gx), z = toW(gz), s = T / 2, b = pos.length / 3;
    pos.push(x - s, 0.05, z - s, x + s, 0.05, z - s, x + s, 0.05, z + s, x - s, 0.05, z + s);
    uv.push(gx, gz, gx + 1, gz, gx + 1, gz + 1, gx, gz + 1);
    idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  const tex = waterTex.clone();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  const C = H()[kind];
  const mat = new THREE.MeshLambertMaterial({ map: tex, color: C.col, transparent: true, opacity: 0.8, emissive: C.glow, depthWrite: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.floor = true; // never cut away (fade.js)
  mesh.renderOrder = 1;
  world.add(mesh);
  cur = { kind, tiles, mesh, tex, boilT: H().boilFirst, boils: 0, flow: C.flow || [0, 0] };
}

/** The water under a point, or null: [currentX, currentZ]. */
export function waterAt(x, z) {
  if (!cur) return null;
  return cur.tiles.get(key(toG(x), toG(z))) || null;
}

function clampRoom(o) {
  const r = arenaRoom(), pad = 0.6;
  const x0 = toW(r.x) - T / 2 + pad, x1 = toW(r.x + r.w - 1) + T / 2 - pad;
  const z0 = toW(r.y) - T / 2 + pad, z1 = toW(r.y + r.h - 1) + T / 2 - pad;
  o.x = Math.max(x0, Math.min(x1, o.x));
  o.z = Math.max(z0, Math.min(z1, o.z));
}

function pickBoilSpot() {
  // A water tile close to the rat: its own tile when it's wading, else the nearest wet one.
  let best = null, bd = 1e9;
  for (const k of cur.tiles.keys()) {
    const gx = Math.floor(k / 1000), gz = k % 1000;
    const x = toW(gx), z = toW(gz), d = Math.hypot(x - P.x, z - P.z) + Math.random() * T * 1.5;
    if (d < bd) { bd = d; best = [x + (Math.random() - 0.5) * T * 0.6, z + (Math.random() - 0.5) * T * 0.6]; }
  }
  return best;
}

/** Per frame in run mode: wading, currents and boils. Returns nothing; logs boil events through onEv. */
export function tickHazards(dt, combat, onEv) {
  P.wadeMul = 1;
  if (!cur) return;
  const C = H()[cur.kind];
  // The water drifts the way it flows.
  cur.tex.offset.x -= cur.flow[0] * dt * 0.25;
  cur.tex.offset.y += cur.flow[1] * dt * 0.25;
  if (G.state !== 'play') return;
  const pw = P.y < 0.6 ? waterAt(P.x, P.z) : null;
  if (pw) {
    P.wadeMul = C.slow;
    if (C.current && P.roll <= 0) { P.x += pw[0] * C.current * dt; P.z += pw[1] * C.current * dt; clampRoom(P); }
    P.wadeT = (P.wadeT || 0) + dt;
  }
  for (const e of W.enemies) {
    if (e.dead || e.fly || e.boss || e.hidden) continue;
    const ew = waterAt(e.x, e.z);
    if (!ew) continue;
    e.slow = Math.max(e.slow || 0, 0.1);
    if (C.current) { e.x += ew[0] * C.current * C.foePush * dt; e.z += ew[1] * C.current * C.foePush * dt; clampRoom(e); }
  }
  if (!C.boilEvery || !combat) return;
  cur.boilT -= dt;
  if (cur.boilT > 0) return;
  cur.boilT = C.boilEvery * (0.8 + Math.random() * 0.4);
  const at = pickBoilSpot();
  if (!at) return;
  cur.boils++;
  // R38 only: warn() draws the marker at exactly the damage radius and holds it until the burst.
  warn(at[0], at[1], H().boilR, Math.max(H().boilWind, 0.8), H().boilDmg * (1 + TUNE.runMode.ramp.dmg * (run.slice ? run.slice.room : 0)), { all: true, col: 0x8ad040, fn: () => sfx('boil') });
  if (onEv) onEv('boil', { x: +at[0].toFixed(1), z: +at[1].toFixed(1) });
}

export function hazState() {
  return cur ? { kind: cur.kind, tiles: cur.tiles.size, boils: cur.boils, wading: !!(P.wadeMul && P.wadeMul < 1), wadeMul: P.wadeMul || 1 } : { kind: null, tiles: 0, boils: 0, wading: false, wadeMul: 1 };
}
