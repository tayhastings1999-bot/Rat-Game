// Pooled visual effects: ground rings, pixel sprite animations, lightning,
// particles, blood, gibs, decals and floating damage numbers.
import * as THREE from 'three';
import { rand, randi, TAU, PI2 } from '../core/util.js';
import { G, P, W, settings } from '../core/state.js';
import { scene, camera } from '../render/renderer.js';
import { atlasTex } from '../render/textures.js';
import { decals, dummy, tmpC, _v, DECAL_CAP } from '../render/pools.js';
import { floorY } from '../world/grid.js';
import { sfx } from '../audio/audio.js';
import { TUNE } from '../tuning.js';
import { spawnCapped, makePool } from './pool.js';
import { goreOn } from './gore.js';
import { feelEvent } from './feelEvents.js';

export const ringGeo = new THREE.RingGeometry(0.86, 1, 32);
export const discGeo = new THREE.CircleGeometry(1, 32);
export const markerRingGeo = new THREE.RingGeometry(0.92, 1, 32);

const fxs = [];
/** Expanding ring, flat disc, or pulsing 'warn' telegraph on the ground. */
export function fx(kind, x, y, z, R, col, life, ang = 0, op = 0.8) {
  let f = fxs.find(f => !f.on && f.kind === kind);
  if (!f) {
    const geo = kind === 'disc' || kind === 'warn' || kind === 'markerFill' ? discGeo : kind === 'markerRing' ? markerRingGeo : ringGeo;
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, depthTest: true }));
    m.rotation.x = -PI2;
    const g = new THREE.Group();
    g.add(m);
    scene.add(g);
    if (kind.startsWith('marker')) g.userData.marker = m.userData.marker = true; // QA colour scan: telegraph markers may use #FF7A1A
    f = { kind, g, m };
    fxs.push(f);
  }
  Object.assign(f, { on: true, life, max: life, R, op });
  f.m.material.color.set(col);
  f.g.position.set(x, y + 0.06, z);
  f.g.visible = true;
  return f;
}

const isMarker = k => k === 'markerRing' || k === 'markerFill' || k === 'markerPathRing' || k === 'markerPathFill';

/**
 * Marker lifetime (shared by every run-mode telegraph, R38). A marker lives t (the wind-up) plus
 * TUNE.runMode.tel.landHold, so it is still on screen on the frame the damage resolves. The fill grows
 * across t only. Markers tick on SIM time (tickMarkers, called from tickHaz), and a marker bound to an
 * attacker ('own') freezes while that attacker is staggered or frozen mid-attack and is dropped if the
 * attacker dies before the hit lands.
 */
function bindMarker(f, t, o) {
  f.grow = Math.max(0.001, t);
  f.own = o.own || null;
  f.life = f.max = t + (o.hold ?? TUNE.runMode.tel.landHold);
  return f;
}

/** 0 = running, 1 = attacker staggered / frozen mid-attack (timers paused), 2 = attacker gone (cancel). */
export function attackerState(own) {
  if (!own) return 0;
  if (own.dead && (own.st === 'wind' || own.st === 'leap' || own.st === 'charge' || own.wind > 0)) return 2;
  const busy = (own.st && own.st !== 'move') || own.gulp > 0 || own.wind > 0; // winding up, leaping, charging, swooping or gulping
  if (!busy) return 0;
  if (own.stun > 0 && (own.ai || own.boss || own.wind > 0)) return 1; // staggered or frozen: its attack timers stand still, so do its markers
  if (own.boss && (own.invuln > 0 || own.brain?.stagger > 0)) return 1;
  return 0;
}

/** Act 1 telegraph: 2 px-ish #FF7A1A outline at full size, #FFF2DC fill growing 0–100%. */
export function floorMarker(x, y, z, R, t, o = {}) {
  const Tel = TUNE.runMode.tel;
  const edge = o.edge ?? Tel.edge;
  const core = o.core ?? Tel.core;
  bindMarker(fx('markerRing', x, y + 0.02, z, R, edge, t, 0, o.edgeOp ?? Tel.edgeOp), t, o);
  bindMarker(fx('markerFill', x, y + 0.01, z, R, core, t, 0, o.fillOp ?? Tel.fillOp), t, o);
}

/** Advance run-mode markers on sim time (see bindMarker). */
export function tickMarkers(dt) {
  for (const f of fxs) {
    if (!f.on || !isMarker(f.kind)) continue;
    const s = attackerState(f.own);
    if (s === 2) { f.on = false; f.g.visible = false; continue; }
    if (s === 1) continue;
    f.life -= dt;
    if (f.life <= 0) { f.on = false; f.g.visible = false; }
  }
}

const pathGeo = new THREE.PlaneGeometry(1, 1);

function placePath(kind, x, y, z, dx, dz, length, width, col, life, op, grow) {
  let f = fxs.find(f => !f.on && f.kind === kind);
  if (!f) {
    const m = new THREE.Mesh(pathGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, depthTest: true }));
    m.rotation.x = -PI2;
    const g = new THREE.Group();
    g.add(m);
    scene.add(g);
    g.userData.marker = m.userData.marker = true;
    f = { kind, g, m };
    fxs.push(f);
  }
  Object.assign(f, { on: true, life, max: life, R: length, op, path: true, grow, sx: x, sz: z, dx, dz, length, width });
  f.m.material.color.set(col);
  const len0 = grow ? Math.max(0.04, 0.04 * length) : length;
  f.g.position.set(x + dx * len0 / 2, y + 0.06, z + dz * len0 / 2);
  f.g.rotation.set(0, Math.atan2(dx, dz), 0);
  f.g.scale.set(width, 1, len0);
  f.g.visible = true;
  return f;
}

/** R38 path marker: outline at full length, fill growing from the start toward the end. */
export function floorPathMarker(x, y, z, dx, dz, length, width, t, o = {}) {
  const Tel = TUNE.runMode.tel;
  const L = Math.hypot(dx, dz) || 1;
  const dirX = dx / L, dirZ = dz / L;
  const len = Math.max(0.01, length), w = Math.max(0.01, width);
  bindMarker(placePath('markerPathRing', x, y + 0.02, z, dirX, dirZ, len, w, o.edge ?? Tel.edge, t, o.edgeOp ?? Tel.edgeOp, false), t, o);
  bindMarker(placePath('markerPathFill', x, y + 0.01, z, dirX, dirZ, len, w, o.core ?? Tel.core, t, o.fillOp ?? Tel.fillOp, true), t, o);
}

/** Live R38 markers (and, if any, leftover warn/ring telegraphs) for QA hooks. */
export function activeMarkers() {
  const out = [];
  for (const f of fxs) {
    if (!f.on) continue;
    const col = f.m?.material?.color?.getHex?.() ?? 0;
    if (f.kind === 'markerRing' || f.kind === 'markerFill') {
      out.push({ kind: f.kind, x: f.g.position.x, y: f.g.position.y, z: f.g.position.z, R: f.R, life: f.life, max: f.max, grow: f.grow, own: !!f.own, col });
    } else if (f.kind === 'markerPathRing' || f.kind === 'markerPathFill') {
      out.push({ kind: f.kind, x: f.sx, y: f.g.position.y, z: f.sz, R: f.length, length: f.length, width: f.width, dx: f.dx, dz: f.dz, life: f.life, max: f.max, grow: f.grow, own: !!f.own, col });
    } else if (f.kind === 'warn' || f.kind === 'ring') {
      out.push({ kind: f.kind, x: f.g.position.x, y: f.g.position.y, z: f.g.position.z, R: f.R, life: f.life, max: f.max, col, legacy: true });
    }
  }
  return out;
}

const pfxs = [];
/** Four-frame pixel animation from the FX atlas (row 0 slash, 1 spark, 2 explosion). */
export function pfx(row, x, y, z, size, life, o = {}) {
  const gr = !!o.ground;
  let f = pfxs.find(f => !f.on && f.ground === gr);
  if (!f) {
    const tex = atlasTex(row, 0);
    let obj, mat;
    if (gr) {
      mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      m.rotation.x = -PI2;
      obj = new THREE.Group();
      obj.add(m);
    } else {
      mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
      obj = new THREE.Sprite(mat);
    }
    scene.add(obj);
    f = { obj, mat, tex, ground: gr };
    pfxs.push(f);
  }
  Object.assign(f, { on: true, row, life, max: life });
  f.mat.color.set(o.col ?? 0xffffff);
  f.obj.visible = true;
  f.obj.position.set(x, y, z);
  f.obj.scale.set(size, size, size);
  if (gr) f.obj.rotation.y = (o.ang || 0) + Math.PI;
  f.tex.offset.set(0, 1 - (row + 1) * 0.25);
  return f;
}

// ---------- swipe crescents ----------
/** Unit arc (inner 0.5, outer 1) spanning `span` radians around +z, uv.x along the arc, uv.y across it. */
function arcGeo(span, segs = 22) {
  const pos = [], uv = [], r0 = 0.5, r1 = 1;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs, t1 = (i + 1) / segs, a0 = -span / 2 + span * t0, a1 = -span / 2 + span * t1;
    const P0 = [Math.sin(a0) * r0, 0, Math.cos(a0) * r0], P1 = [Math.sin(a0) * r1, 0, Math.cos(a0) * r1];
    const Q0 = [Math.sin(a1) * r0, 0, Math.cos(a1) * r0], Q1 = [Math.sin(a1) * r1, 0, Math.cos(a1) * r1];
    pos.push(...P0, ...P1, ...Q1, ...P0, ...Q1, ...Q0);
    uv.push(t0, 0, t0, 1, t1, 1, t0, 0, t1, 1, t1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
const ARC = { light: arcGeo(2.5), heavy: arcGeo(2.9) };
const swipeVS = `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
// A bright leading edge sweeps along the arc with a fading tail; alpha is posterised for the pixel look.
const swipeFS = `uniform float head,len,op;uniform vec3 col;varying vec2 vUv;
void main(){
  float along=smoothstep(head-len,head,vUv.x)*(1.-step(head,vUv.x));
  float edge=smoothstep(0.,1.,vUv.y);
  float a=along*(0.25+0.75*edge*edge)*op;
  a=floor(a*5.)/5.;
  if(a<=0.)discard;
  gl_FragColor=vec4(col*(0.7+0.9*edge*along),a);
}`;
const swipes = [];
/**
 * Organic melee swipe: a crescent that sweeps across the arc (alternating
 * sides, slightly tilted) instead of a flat stamp. `heavy` is wider and slower.
 */
export function swipeFx(A, R, col, heavy = false, from = P) {
  sfx('slash');
  let f = swipes.find(f => !f.on && f.heavy === heavy);
  if (!f) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { head: { value: 0 }, len: { value: 0.5 }, op: { value: 1 }, col: { value: new THREE.Color() } },
      vertexShader: swipeVS, fragmentShader: swipeFS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const m = new THREE.Mesh(heavy ? ARC.heavy : ARC.light, mat);
    m.frustumCulled = false;
    scene.add(m);
    f = { m, mat, heavy };
    swipes.push(f);
  }
  const side = from === P ? (P.swingSide = -(P.swingSide || 1)) : Math.random() < 0.5 ? -1 : 1;
  const life = heavy ? 0.26 : 0.18;
  Object.assign(f, { on: true, life, max: life });
  f.mat.uniforms.col.value.set(col);
  f.m.position.set(from.x, from.y + (heavy ? 0.5 : 0.6), from.z);
  f.m.rotation.set(0, 0, 0);
  f.m.rotateY(A);
  f.m.rotateZ(side * (0.18 + Math.random() * 0.22));
  f.m.scale.set(R * side, 1, R);
  f.m.visible = true;
  if (from === P) { P.swing = heavy ? 0.3 : 0.24; P.swingHeavy = heavy; }
  return f;
}

export function boom(x, y, z, s, col = 0xffffff) {
  pfx(2, x, y, z, s * 1.3, 0.36, { col });
  if (s >= 2.5) {
    pfx(1, x, y, z, s * 0.9, 0.18);
    fx('ring', x, floorY(x, z), z, s * 0.55, col, 0.3);
    puff(x, y, z, col, Math.min(14, s * 2 | 0), s * 1.2);
    if (s >= 3) sfx('boom');
  }
}
export const spark = (x, y, z, s = 0.9, col = 0xffffff) => pfx(1, x, y, z, s, 0.16, { col });

const bolts = [];
export function bolt(pts) {
  let b = bolts.find(b => !b.on);
  if (!b) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(64 * 3), 3));
    const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xd8e8ff, transparent: true }));
    l.frustumCulled = false;
    scene.add(l);
    b = { l };
    bolts.push(b);
  }
  const a = b.l.geometry.attributes.position.array;
  let n = 0;
  for (let i = 0; i < pts.length - 1 && n < 60; i++) {
    const p = pts[i], q = pts[i + 1];
    for (let s = 0; s < 4; s++) {
      const t = s / 4, j = s ? 0.35 : 0;
      a[n * 3] = p[0] + (q[0] - p[0]) * t + rand(-j, j);
      a[n * 3 + 1] = p[1] + (q[1] - p[1]) * t + rand(-j, j);
      a[n * 3 + 2] = p[2] + (q[2] - p[2]) * t + rand(-j, j);
      n++;
    }
  }
  const l = pts[pts.length - 1];
  a[n * 3] = l[0]; a[n * 3 + 1] = l[1]; a[n * 3 + 2] = l[2];
  n++;
  b.l.geometry.setDrawRange(0, n);
  b.l.geometry.attributes.position.needsUpdate = true;
  b.on = true;
  b.life = 0.16;
  b.l.visible = true;
  for (let i = 1; i < pts.length; i++) spark(pts[i][0], pts[i][1], pts[i][2], 1.1, 0xc8e0ff);
  sfx('zap');
}

export const PART_CAP = 700; // default; live cap is TUNE.gore.partCap
const partCap = () => TUNE.gore.partCap || PART_CAP;
const gibCap = () => TUNE.gore.gibCap || 400;

export function puff(x, y, z, col, n = 6, s = 3) {
  for (let i = 0; i < n; i++) {
    spawnCapped(W.parts, partCap(), p => { Object.assign(p, { x, y, z, vx: rand(-1, 1) * s, vy: rand(0.3, 1.4) * s, vz: rand(-1, 1) * s, life: rand(0.3, 0.6), c: col, b: false, s: 1, ng: false }); });
  }
}
export function blood(x, y, z, col, ang, n, sp) {
  if (!goreOn(settings) || !n) return;
  const GR = TUNE.gore, speed = sp ?? GR.bloodSpeed;
  for (let i = 0; i < n; i++) {
    const a = ang == null ? rand(0, TAU) : ang + rand(-0.8, 0.8), v = rand(1.5, speed);
    spawnCapped(W.parts, partCap(), p => { Object.assign(p, { x, y, z, vx: Math.sin(a) * v, vy: rand(2, 6), vz: Math.cos(a) * v, life: GR.bloodLife, c: col, b: true, s: rand(0.8, 1.5), ng: false }); });
  }
}

// Floor splats: one pooled list, faded or evicted at TUNE.gore.decalCap (across all atlas frames).
const splatPool = makePool(160, () => ({ on: false, x: 0, y: 0, z: 0, s: 1, col: 0, frame: 0, life: 0, max: 0, ang: 0 }));
export function decal(x, y, z, s, col) {
  if (!goreOn(settings)) return;
  const cap = Math.min(DECAL_CAP, TUNE.gore.decalCap || DECAL_CAP);
  const d = splatPool.acquire(cap);
  if (!d) return;
  d.on = true;
  d.x = x; d.y = y + 0.02 + Math.random() * 0.02; d.z = z;
  d.s = s; d.col = col;
  d.frame = randi(0, 3);
  d.ang = rand(0, TAU);
  d.max = d.life = TUNE.gore.decalFade || 0;
}
function tickDecals(dt) {
  const fade = TUNE.gore.decalFade;
  if (fade > 0) splatPool.retain(d => { if (!d.on) return false; d.life -= dt; if (d.life <= 0) { d.on = false; return false; } return true; });
  const counts = [0, 0, 0, 0];
  for (const d of splatPool.live) {
    const i = counts[d.frame];
    if (i >= DECAL_CAP) continue;
    const u = fade > 0 && d.max > 0 ? d.life / d.max : 1;
    const k = u > 0.35 ? 1 : Math.max(0, u / 0.35);
    dummy.position.set(d.x, d.y, d.z);
    dummy.rotation.set(0, d.ang, 0);
    dummy.scale.set(d.s * k, 1, d.s * k);
    dummy.updateMatrix();
    const D = decals[d.frame];
    D.m.setMatrixAt(i, dummy.matrix);
    D.m.setColorAt(i, tmpC.setHex(d.col));
    counts[d.frame] = i + 1;
  }
  for (let f = 0; f < 4; f++) {
    decals[f].n = counts[f];
    decals[f].m.count = counts[f];
    decals[f].m.instanceMatrix.needsUpdate = true;
    if (decals[f].m.instanceColor) decals[f].m.instanceColor.needsUpdate = true;
  }
}
export function clearDecals() {
  splatPool.clear();
  for (const D of decals) { D.n = 0; D.i = 0; D.m.count = 0; }
}

/** Flesh chunks that bounce, tumble and leave blood where they land. */
export function gore(e, mul) {
  if (!goreOn(settings)) return;
  const GR = TUNE.gore;
  const m = mul == null ? GR.gibMul : mul;
  const big = e.boss || e.pred || e.type === 'nest', n = Math.round((big ? GR.gibBig : e.h > 1 ? GR.gibMid : GR.gibSmall) * m), s0 = (e.sc || 1) * (big ? 2 : 1);
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), v = rand(2, big ? GR.gibSpeedBig : GR.gibSpeed) * (m > 1 ? 1.4 : 1);
    spawnCapped(W.gibs, gibCap(), g => { Object.assign(g, { x: e.x, y: e.y + e.h * 0.5, z: e.z, vx: Math.sin(a) * v, vy: rand(4, 10), vz: Math.cos(a) * v, rx: rand(0, 6), ry: rand(0, 6), sp: rand(-14, 14), life: rand(GR.gibLifeMin, GR.gibLifeMax), c: i % 3 === 0 ? e.blood : i % 3 === 1 ? e.col : 0x5a0808, s: rand(0.7, 1.6) * s0, l: rand(1, 2.4), hit: false, rest: false }); });
  }
}

/** A sharp ring + spark when something dies. Works in mesh and ?sprites=1 (world-space). */
export function killPop(x, y, z, col = 0xffe8d0, big = false) {
  const F = TUNE.feel, s = big ? F.killPopBoss : F.killPop;
  const gy = floorY(x, z);
  fx('ring', x, gy, z, s, col, F.killPopLife, 0, 0.95);
  spark(x, y + 0.4, z, s * 0.35, 0xfff4e8);
  feelEvent('killPop', { x, y, z, big });
}

// ---------- weapon visuals that live with FX ----------
/** Bulwark (Sewer Rat special) shield bubble. */
export const shieldM = new THREE.Mesh(new THREE.IcosahedronGeometry(1.3, 1), new THREE.MeshBasicMaterial({ color: 0xffb070, transparent: true, opacity: 0.22, depthWrite: false, wireframe: true }));
shieldM.visible = false;
scene.add(shieldM);

// ---------- damage numbers ----------
const nums = [];
for (let i = 0; i < 48; i++) {
  const d = document.createElement('div');
  d.className = 'num';
  document.body.appendChild(d);
  nums.push(d);
}
let numI = 0;
let numBudget = 0;
/** Floating number. Plain damage numbers are rate-limited so huge fights don't flood the page. */
export function dnum(x, y, z, v, cls = '') {
  if ((cls === '' || cls === 'poison' || cls === 'burn') && numBudget <= 0) return;
  numBudget--;
  _v.set(x, y, z).project(camera);
  if (_v.z > 1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) return;
  const el = nums[numI++ % nums.length];
  el.textContent = v;
  el.className = 'num ' + cls;
  const sx = (_v.x * 0.5 + 0.5) * innerWidth + rand(-10, 10), sy = (-_v.y * 0.5 + 0.5) * innerHeight;
  el.animate([
    { transform: `translate(${sx}px,${sy}px) translate(-50%,-50%) scale(${cls === 'crit' ? 1.5 : 1.15})`, opacity: 1 },
    { transform: `translate(${sx}px,${sy - 46}px) translate(-50%,-50%) scale(1)`, opacity: 0 },
  ], { duration: cls === 'info' ? 1300 : 650, easing: 'cubic-bezier(.2,.7,.3,1)' });
}

/** Advance pooled FX lifetimes (called from the render sync). */
export function tickFx(dt) {
  tickDecals(dt);
  numBudget = 4;
  for (const f of swipes) {
    if (!f.on) continue;
    f.life -= dt;
    if (f.life <= 0) { f.on = false; f.m.visible = false; continue; }
    const u = 1 - f.life / f.max, e = 1 - Math.pow(1 - u, 3);
    f.mat.uniforms.head.value = e * 1.35;
    f.mat.uniforms.len.value = 0.55;
    f.mat.uniforms.op.value = u > 0.7 ? 1 - (u - 0.7) / 0.3 : 1;
  }
  for (const f of fxs) {
    if (!f.on) continue;
    const mk = isMarker(f.kind);
    if (!mk) { f.life -= dt; if (f.life <= 0) { f.on = false; f.g.visible = false; continue; } }
    const k = mk ? Math.min(1, Math.max(0, (f.max - f.life) / f.grow)) : 1 - f.life / f.max; // marker fill: 0..1 across the wind-up, then held full
    if (f.kind === 'markerRing') {
      f.g.scale.setScalar(f.R); // full size from the first frame
      f.m.material.opacity = f.op;
    } else if (f.kind === 'markerFill') {
      f.g.scale.setScalar(f.R * Math.max(0.04, k)); // fill grows across the wind-up
      f.m.material.opacity = f.op;
    } else if (f.kind === 'markerPathRing') {
      f.g.position.set(f.sx + f.dx * f.length / 2, f.g.position.y, f.sz + f.dz * f.length / 2);
      f.g.scale.set(f.width, 1, f.length);
      f.m.material.opacity = f.op;
    } else if (f.kind === 'markerPathFill') {
      const len = f.length * Math.max(0.04, k);
      f.g.position.set(f.sx + f.dx * len / 2, f.g.position.y, f.sz + f.dz * len / 2);
      f.g.scale.set(f.width, 1, len);
      f.m.material.opacity = f.op;
    } else {
      f.g.scale.setScalar(f.kind === 'ring' ? f.R * (0.25 + 0.75 * k) : f.R);
      f.m.material.opacity = f.kind === 'warn' ? (0.18 + 0.4 * k) * (0.75 + 0.25 * Math.sin(G.time * 30)) : f.op * (1 - k);
    }
  }
  for (const f of pfxs) {
    if (!f.on) continue;
    f.life -= dt;
    if (f.life <= 0) { f.on = false; f.obj.visible = false; continue; }
    f.tex.offset.x = Math.min(3, Math.floor((1 - f.life / f.max) * 4)) * 0.25;
  }
  for (const b of bolts) {
    if (!b.on) continue;
    b.life -= dt;
    b.l.material.opacity = Math.max(0, b.life / 0.16);
    if (b.life <= 0) { b.on = false; b.l.visible = false; }
  }
}
export function clearFx() {
  for (const f of swipes) { f.on = false; f.m.visible = false; }
  for (const f of fxs) { f.on = false; f.g.visible = false; }
  for (const f of pfxs) { f.on = false; f.obj.visible = false; }
}
