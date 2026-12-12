// One simulation step of a running district.
import { colonyTick } from './colony.js';
import { rand, randi, clamp, keep, TAU } from '../core/util.js';
import { G, P, W, run, st } from '../core/state.js';
import { scene, bury } from '../render/renderer.js';
import { puff, spark, boom, dnum, shieldM } from '../fx/fx.js';
import { sfx, setMusic } from '../audio/audio.js';
import { M, G as GRAV, DUCT_TOP, gi, inG, toG, toW, tAt, tileAt, topAt, floorY, solidFor, bfs, nearOpen, OPEN, DRY, forPlatsNear } from '../world/grid.js';
import { syncObj, pitMat, addChest } from '../world/build.js';
import { isSewer, curD, FAMILIES } from '../data/world.js';
import { OBJ } from '../data/props.js';
import { shoot, flasks } from '../combat/arsenal.js';
import { near, hit, kill, aoe, hurtP, scrapDrop } from '../combat/combat.js';
import { puddle, tickHaz } from '../combat/hazards.js';
import { stepPlayer, primary, keys, chewTarget, doChew, tickInteractives } from '../entities/player.js';
import { spawnTick, updateEnemies, spawnEnemy } from '../entities/mobs.js';
import { spawnBoss } from '../entities/bosses.js';
import { exitRoad, exitLadder, openGate, enterSecret, exitSecret } from './flow.js';
import { tickSecret, tickSecretDrain } from './secrets.js';
import { streakTick } from './swarm.js';
import { tickForage } from './forage.js';
import { tickScent } from './scent.js';
import { tickTraps } from './traps.js';
import { tickDucts } from '../world/ducts.js';
import { tickProgress } from './progress.js';
import { tickEvents } from './events.js';
import { tickFeel } from './feel.js';
import { tickObjective, carryingWheel } from './objectives.js';
import { tickPersonality } from './personality.js';
import { banner } from '../ui/hud.js';
import { tickRoles } from '../entities/roles.js';
import { tickSig } from './signature.js';
import { tickTurbo } from './turbo.js';
import { tickRunes } from './runes.js';
import { tickVials, popVialsAt } from './vials.js';
import { tickFood, breakFoodAt } from './food.js';
import { tickReaperSpawn } from './reaper.js';
import { tickThieves } from './thieves.js';
import { tickSetPieces } from '../world/setpieces.js';
import { TUNE } from '../tuning.js';
import { logAttack } from '../qa/atkLog.js';
import { tickPowerups, puOn } from './powerups.js';
import { tickFinds } from './finds.js';
import { coop, coopUpdate, coopSplit, padSolo } from './coop.js';
import { foodShot } from './announcer.js';
import { isRunMode, tickRunMode } from './runMode.js';

let seenT = 0;

function updateZones(dt) {
  P.gmul = 1;
  let dark = 0;
  for (const zn of W.zones) {
    zn.t -= dt;
    if (zn.type === 'vent') {
      if (zn.t <= 0) { zn.a = rand(0, TAU); zn.t = rand(5, 9); }
      zn.arrow.rotation.z = zn.up ? G.time * 3 : zn.a + Math.PI;
      if (Math.random() < 0.5) puff(zn.x + rand(-1, 1), floorY(zn.x, zn.z) + 0.3, zn.z + rand(-1, 1), 0xc8e8ff, 1, 1.2);
      const push = b => {
        const d = Math.hypot(b.x - zn.x, b.z - zn.z);
        if (d > zn.r || b.y > floorY(zn.x, zn.z) + 3.5) return;
        if (zn.up) b.vy = Math.min((b.vy || 0) + 46 * dt, 12);
        else { b.x += Math.sin(zn.a) * 7 * dt; b.z += Math.cos(zn.a) * 7 * dt; }
      };
      push(P);
      for (const e of W.enemies) if (!e.heavy) push(e);
    } else if (zn.type === 'grav') {
      if (zn.t <= 0) { zn.low = !zn.low; zn.t = 12; }
      zn.mt -= dt;
      if (zn.mt <= 0 && M.spawnTiles.length) {
        const k = M.spawnTiles[randi(0, M.spawnTiles.length - 1)];
        zn.x = toW(k % M.W); zn.z = toW((k / M.W) | 0);
        zn.g.position.set(zn.x, floorY(zn.x, zn.z) + 0.05, zn.z);
        zn.mt = 30;
      }
      const c = zn.low ? 0x9ad0ff : 0xc050ff;
      zn.ring.material.color.set(c);
      zn.disc.material.color.set(c);
      zn.ring.material.opacity = 0.4 + 0.25 * Math.sin(G.time * 4);
      if (Math.random() < 0.4) { const a = rand(0, TAU), r = rand(0, zn.r); W.parts.push({ x: zn.x + Math.sin(a) * r, y: floorY(zn.x, zn.z) + (zn.low ? 0.2 : 3), z: zn.z + Math.cos(a) * r, vx: 0, vy: zn.low ? 3 : -4, vz: 0, life: 0.7, c, s: 1, ng: true }); }
      if (Math.hypot(P.x - zn.x, P.z - zn.z) < zn.r) P.gmul = zn.low ? 0.35 : 1.9;
    } else if (zn.type === 'decay') {
      const nx = zn.x + zn.vx * dt * 1.3, nz = zn.z + zn.vz * dt * 1.3;
      if (OPEN(tileAt(nx, nz))) { zn.x = nx; zn.z = nz; } else { zn.vx *= -1; zn.vz *= -1; }
      if (Math.random() < 0.01) { zn.vx = rand(-1, 1); zn.vz = rand(-1, 1); }
      zn.g.position.set(zn.x, floorY(zn.x, zn.z) + 0.05, zn.z);
      zn.fog.forEach((f, i) => { f.material.opacity = 0.25 + 0.1 * Math.sin(G.time * 2 + i); });
      zn.tick -= dt;
      if (zn.tick <= 0) {
        zn.tick = 0.5;
        if (Math.hypot(P.x - zn.x, P.z - zn.z) < zn.r) hurtP(4, null, true);
        for (const e of W.enemies) if (!e.dead && !e.heavy && Math.hypot(e.x - zn.x, e.z - zn.z) < zn.r) { e.hp -= 7; e.pT = Math.max(e.pT, 0.6); if (e.hp <= 0) kill(e); }
      }
    } else if (zn.type === 'dark') {
      const d = Math.hypot(P.x - zn.x, P.z - zn.z);
      dark = Math.max(dark, clamp((zn.r - d) / 3, 0, 1));
    }
  }
  if (P.inDuct) dark = Math.max(dark, 0.4); // inside the walls it's close and dark
  if (P.inBldg) dark = Math.max(dark, 0.15);
  G.darkness += (dark - G.darkness) * Math.min(1, 3 * dt);
  if (scene.fog) {
    scene.fog.near = G.fogNear * (1 - G.darkness * 0.92);
    scene.fog.far = G.fogFar * (1 - G.darkness * 0.8);
  }
}

/** Hidden lairs wake an elite guard pack when the rat steps inside (the old lair mini-bosses are gone);
 *  the hoard drops when the last guard falls. Secret walls show while sniffing. */
function updateHidden() {
  for (const s of W.secrets) s.g.visible = (P.scent || puOn('glow')) && M.grid[s.k] === 3;
  const gx = toG(P.x), gz = toG(P.z);
  for (const L of W.lairs) {
    if (L.woke || gx < L.x || gz < L.y || gx >= L.x + L.w || gz >= L.y + L.h) continue;
    L.woke = true;
    const fams = curD().fam || ['vermin'], F = FAMILIES[fams[randi(0, fams.length - 1)]] || FAMILIES.vermin;
    L.guards = [];
    for (let i = 0; i < 4; i++) {
      const e = spawnEnemy(F.types[Math.min(2, 1 + (i % 2))], L.cx + rand(-3, 3), L.cz + rand(-3, 3), { elite: true, force: true });
      if (e) L.guards.push(e);
    }
    banner('Hidden lair', 'Its guards wake · beat them for the hoard');
    sfx('screech');
    G.shake = 0.3;
  }
  for (const L of W.lairs) {
    if (!L.woke || L.paid || !L.guards || L.guards.some(e => !e.dead)) continue;
    L.paid = true;
    const gy = floorY(L.cx, L.cz);
    lairHoard(L.cx, gy, L.cz);
    banner('Lair cleared', 'Its hoard is yours');
  }
}
function lairHoard(x, y, z) {
  addChest(x, y, z, true);
  for (let i = 0; i < 12; i++) scrapDrop(x, y, z);
}

function updateMods(dt) {
  const hz = run.mods;
  if (hz.includes('tides')) {
    run.tideT += dt;
    const c = run.tideT % 50, lv = c < 30 ? 0 : c < 36 ? (c - 30) / 6 : c < 44 ? 1 : 1 - (c - 44) / 6;
    if (c >= 30 && c - dt < 30) banner(M.kind === 'city' ? 'The storm drains overflow' : 'The tide rises', 'Get high or get slow');
    G.tideY = -1 + lv * 1.45;
    if (G.tideMesh) { G.tideMesh.position.y = G.tideY; G.tideMesh.visible = lv > 0; }
  }
  if (hz.includes('bloodmoon')) {
    run.moonT += dt;
    const c = run.moonT % 150, on = c > 90 && c < 125;
    if (on && !run.moon) { banner('Blood Moon', 'The horde doubles'); sfx('boss'); }
    run.moon = on;
  }
  for (const b of W.baits) {
    if (b.gone) continue;
    b.m.rotation.y += dt * 2;
    if (Math.hypot(P.x - b.x, P.z - b.z) < 0.8 && P.y < 0.6) { b.gone = true; bury(b.m); P.poisonT = 4; dnum(P.x, P.y + 1.6, P.z, 'Poisoned', 'poison'); continue; }
    for (const e of W.enemies) {
      if (e.dead || e.fly || e.heavy) continue;
      if (Math.abs(e.x - b.x) < 0.7 && Math.abs(e.z - b.z) < 0.7) { b.gone = true; bury(b.m); e.pT = 8; e.pD = Math.max(10, e.maxHp * 0.2); puff(b.x, 0.4, b.z, 0x9be06a, 6, 2); break; }
    }
  }
  tickCracks(dt);
}

/**
 * Collapsing floors (TUNE.hazards). A crack you step on shakes and glows red
 * for collapseWarn seconds, then drops into a hole. The hole stays open for
 * collapseOpen seconds (anything walking in falls), then the floor knits
 * back and the crack can drop again after collapseRearm.
 */
function tickCracks(dt) {
  const H = TUNE.hazards, pk = gi(toG(P.x), toG(P.z));
  for (const [k, c] of W.cracks) {
    const x = toW(k % M.W), z = toW((k / M.W) | 0);
    if (c.open > 0) {
      c.open -= dt;
      const busy = (pk === k && P.y > -2) || W.enemies.some(e => !e.dead && !e.fly && gi(toG(e.x), toG(e.z)) === k);
      if (c.open <= 0 && !busy) {
        M.grid[k] = c.orig;
        c.m.material = c.cm;
        c.cm.color.setHex(0xffffff);
        c.rearm = H.collapseRearm;
        G.flowT = 0;
        puff(x, 0.15, z, 0x9a8a7a, 10, 2);
      } else if (c.open <= 0) c.open = 0.5;
    } else if (c.t < 0) {
      c.rearm -= dt;
      if (c.rearm <= 0 && pk === k && P.onGround && P.y > -0.1 && P.y < 0.2) {
        c.t = H.collapseWarn;
        G.shake = Math.max(G.shake, 0.15);
        puff(x, 0.2, z, 0x9a8a7a, 8, 2);
        sfx('rattle');
      }
    } else {
      c.t -= dt;
      const f = 1 - c.t / H.collapseWarn;
      c.m.position.y = 0.02 + Math.sin(G.time * 60) * 0.02 * f;
      c.cm.color.setRGB(1, 1 - 0.75 * f, 1 - 0.8 * f);
      c.glow.visible = true;
      c.glow.material.opacity = (0.25 + 0.5 * f) * (0.65 + 0.35 * Math.sin(G.time * 28));
      if (Math.random() < dt * 14) puff(x + rand(-1.6, 1.6), 0.1, z + rand(-1.6, 1.6), 0x9a8a7a, 1, 1);
      if (c.t <= 0) {
        c.t = -1;
        c.open = H.collapseOpen;
        M.grid[k] = 7;
        run.crackDrops = (run.crackDrops || 0) + 1;
        c.m.material = pitMat;
        c.m.position.y = 0.02;
        c.glow.visible = false;
        G.flowT = 0;
        puff(x, 0.2, z, 0x6a5a4a, 20, 4);
        sfx('boom');
      }
    }
  }
}

export function updatePlayerStatus(dt) {
  if (P.poisonT > 0) { P.poisonT -= dt; P.pTick -= dt; if (P.pTick <= 0) { P.pTick = 0.5; hurtP(3, null, true); } }
  const tp = tileAt(P.x, P.z);
  if (tp === 4 && P.y < -0.15) { P.acidT -= dt; if (P.acidT <= 0) { P.acidT = 0.5; hurtP(5, null, true); puff(P.x, P.y + 0.5, P.z, 0xb8f040, 4, 1.5); } }
  // Into a hole: back up at once where you last stood safely (no sinking through the floor).
  if (P.y < -3 || (tp === 7 && P.y < -0.35 && !P.inDuct)) {
    P.x = P.safe.x; P.z = P.safe.z; P.y = floorY(P.x, P.z, true) + 0.1;
    P.vx = P.vz = P.vy = 0;
    const hp0 = run.hp;
    hurtP(TUNE.hazards.fallDmg, null, true);
    run.falls = (run.falls || 0) + 1;
    run.fallDmg = (run.fallDmg || 0) + Math.max(0, hp0 - run.hp);
    P.inv = 1;
    dnum(P.x, P.y + 1.6, P.z, 'Fell', 'info');
  }
  if (P.bulwark > 0) {
    P.bulwark -= dt;
    shieldM.visible = true;
    shieldM.position.set(P.x, P.y + 0.6, P.z);
    shieldM.rotation.y += dt * 2;
    for (const e of near(P.x, P.y, P.z, 1.6)) if (!e.heavy && (e.tT || 0) <= 0) { e.tT = 0.4; hit(e, 12, Math.atan2(e.x - P.x, e.z - P.z), 10, 'special', true); }
  } else shieldM.visible = false;
  // Bloodlust (melee): stacks from kills, bleeds off a stack at a time when you stop killing.
  if (run.blood > 0) { run.bloodT -= dt; if (run.bloodT <= 0) { run.blood--; run.bloodT = 1; } }
}

/** Carried objects and gnawing. */
function updateCarry(dt) {
  if (P.carry) {
    const o = P.carry, f = P.facing, half = o.kind === 'swab' ? 2.4 : Math.max(OBJ[o.kind].w, OBJ[o.kind].d) / 2;
    o.x = P.x + Math.sin(f) * (0.45 + half);
    o.z = P.z + Math.cos(f) * (0.45 + half);
    o.y = P.y + 0.45 + o.th;
    o.mesh.position.set(o.x, o.y - o.th / 2, o.z);
    o.mesh.rotation.y = f;
  }
  if (isRunMode()) { /* corpse gnaw is stepped in tickRunMode */ }
  else if (P.chewing) {
    const c = keys.KeyE && chewTarget();
    if (!c) { P.chewing = false; P.chewT = 0; }
    else {
      P.chewT += dt * st.chew;
      sfx('chew');
      if (Math.random() < 0.35) puff(P.x + Math.sin(P.facing) * 0.8, P.y + 0.7, P.z + Math.cos(P.facing) * 0.8, c.kind === 'wire' ? 0x9ad0ff : 0xc8b894, 2, 2);
      if (P.chewT >= c.time) { doChew(c); P.chewing = false; P.chewT = 0; }
    }
  }
}

const solidAt = (x, y, z) => {
  const gx = toG(x), gz = toG(z);
  const t = tAt(gx, gz);
  if (t === 11 ? y > DUCT_TOP && y < topAt(gx, gz) : solidFor(t, false) && y < topAt(gx, gz)) return true;
  let hit = false;
  forPlatsNear(x, z, 0, p => { if (!hit && !p.carried && !p.thin && Math.abs(x - p.x) < p.w / 2 && Math.abs(z - p.z) < p.d / 2 && y < p.y && y > p.y - p.th) hit = true; });
  return hit;
};

export function updateProjectiles(dt) {
  for (const p of W.pproj) {
    p.life -= dt;
    if (p.homing) {
      let b = null, bd = 64;
      for (const e of W.enemies) { if (e.dead || p.hs.has(e) || e.hidden) continue; const d = (e.x - p.x) ** 2 + (e.z - p.z) ** 2; if (d < bd) { bd = d; b = e; } }
      if (b) {
        const dx = b.x - p.x, dy = b.y + b.h * 0.5 - p.y, dz = b.z - p.z, l = Math.hypot(dx, dy, dz) || 1, k = Math.min(1, 6 * dt);
        p.vx += (dx / l * p.spd - p.vx) * k; p.vy += (dy / l * p.spd - p.vy) * k; p.vz += (dz / l * p.spd - p.vz) * k;
      }
    }
    if (p.g) p.vy -= p.g * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    if (Math.random() < 0.3) W.parts.push({ x: p.x, y: p.y, z: p.z, vx: 0, vy: 0, vz: 0, life: 0.2, c: p.col, s: 0.6, ng: true });
    if (p.bounce > 0 && p.y >= floorY(p.x, p.z) - 0.1 && solidAt(p.x, p.y, p.z)) {
      // Ricochet: reflect off whichever axis we crossed into the wall on.
      const xHit = solidAt(p.x, p.y, p.z - p.vz * dt);
      p.x -= p.vx * dt; p.z -= p.vz * dt;
      if (xHit) p.vx = -p.vx; else p.vz = -p.vz;
      p.bounce--; p.hs.clear(); p.life = Math.max(p.life, 0.8);
      spark(p.x, p.y, p.z, 1, p.col); sfx('clank');
    } else if (p.y < floorY(p.x, p.z) - 0.1 || solidAt(p.x, p.y, p.z)) { p.life = 0; spark(p.x, p.y, p.z, 0.7, p.col); continue; }
    // Your shots smash food they touch (and stop there).
    if (W.foods.length && breakFoodAt(p.x, p.z, 0.2, p.y)) { p.life = 0; foodShot(p.who); continue; }
    if (W.vials.length && popVialsAt(p.x, p.z, 0.25, p.y, TUNE.vials.popGrace)) { p.life = 0; continue; }
    for (const e of W.enemies) {
      if (e.dead || p.hs.has(e) || e.hidden) continue;
      const dx = e.x - p.x, dz = e.z - p.z, rr = e.r + 0.22 * p.size;
      if (dx * dx + dz * dz < rr * rr && p.y > e.y - 0.2 && p.y < e.y + e.h + 0.3) {
        p.hs.add(e);
        const a = Math.atan2(p.vx, p.vz);
        hit(e, p.dmg, a, 3, p.src, false, p.fx);
        if (p.split) { for (const s of [-0.7, 0.7]) shoot(p.x, p.y, p.z, Math.sin(a + s), 0, Math.cos(a + s), p.spd * 0.8, p.dmg * 0.5, 0, 'primary', { col: p.col, child: true, life: 0.4 }); p.split = false; }
        if (p.pierce-- <= 0) { p.life = 0; break; }
      }
    }
  }
  keep(W.pproj, p => p.life > 0);
  for (const p of W.eproj) {
    p.life -= dt;
    if (p.g) p.vy -= p.g * dt;
    if (p.lobAt && run.mode === 'run') {
      // Run mode (R38): a lob only hurts where it lands, inside its landing marker (lobHitR at the locked target),
      // on the frame its flight time runs out. Nothing in flight can hit the rat outside that marker.
      p.landT -= dt;
      if (p.landT > 0) { p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; continue; }
      const L = p.lobAt;
      p.x = L.x; p.z = L.z; p.y = L.y; p.life = 0;
      logAttack('lob', L.x, L.z, L.R, { who: p.who ?? null, boss: !!p.boss, wind: p.wind ?? null, min: p.min ?? null });
      if (p.dmg && Math.hypot(P.x - L.x, P.z - L.z) < L.R && Math.abs(P.y - L.y) < 1.6) { hurtP(p.dmg); if (p.slow) P.slowT = 1.5; }
      if (p.pud) puddle(p.pud, L.x, L.z, 1.6, 4, 'e');
      if (p.onLand) p.onLand(L.x, L.z);
      spark(L.x, L.y + 0.2, L.z, 1, p.col);
      continue;
    }
    if (p.home) { const dx = P.x - p.x, dz = P.z - p.z, l = Math.hypot(dx, dz) || 1, k = Math.min(1, 2.5 * dt); p.vx += (dx / l * 7 - p.vx) * k; p.vz += (dz / l * 7 - p.vz) * k; }
    if (p.y < floorY(p.x, p.z) - 0.1) {
      p.life = 0;
      if (p.pud) puddle(p.pud, p.x, p.z, 1.6, 4, 'e');
      if (p.onLand) p.onLand(p.x, p.z);
      spark(p.x, p.y + 0.2, p.z, 1, p.col);
      continue;
    }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    const dx = P.x - p.x, dy = P.y + 0.5 - p.y, dz = P.z - p.z, hr = 0.45 + (p.size > 1 ? (p.size - 1) * 0.3 : 0);
    if (dx * dx + dy * dy + dz * dz < hr) {
      // Mirror Shell: the shot bounces back the way it came, at its owner.
      if (puOn('mirror')) { shoot(p.x, p.y, p.z, -p.vx, 0, -p.vz, Math.max(14, Math.hypot(p.vx, p.vz)), p.dmg * TUNE.powerups.mirrorDmg, 1, 'mirror', { col: 0xe8e8ff }); p.life = 0; spark(p.x, p.y, p.z, 1.2, 0xe8e8ff); run.mirrored = (run.mirrored || 0) + 1; continue; }
      G.hurtExempt = true; hurtP(p.dmg); G.hurtExempt = false; // a visible projectile in flight is its own telegraph
      if (p.slow) P.slowT = 1.5; p.life = 0; spark(p.x, p.y, p.z, 1, p.col); continue;
    }
    if (solidAt(p.x, p.y, p.z)) { p.life = 0; spark(p.x, p.y, p.z, 0.8, p.col); if (p.onLand) p.onLand(p.x - p.vx * 0.05, p.z - p.vz * 0.05); }
  }
  keep(W.eproj, p => p.life > 0);
  for (const b of flasks) {
    if (!b.on) continue;
    b.t += dt;
    const u = Math.min(1, b.t / 0.6);
    b.m.position.set(b.sx + (b.tx - b.sx) * u, b.sy + (b.ty - b.sy) * u + Math.sin(Math.PI * u) * 3.2, b.sz + (b.tz - b.sz) * u);
    b.m.rotation.x += dt * 10;
    if (u >= 1) {
      b.on = false;
      b.m.visible = false;
      aoe(b.tx, b.ty, b.tz, b.R, b.dm, 6, b.src, 1, b.src === 'primary');
      boom(b.tx, b.ty + 0.6, b.tz, b.R * 1.5, 0xa9e06a);
    }
  }
}

function updateObjects(dt) {
  for (const o of W.objs) {
    if (o.carried) continue;
    let sup = -10;
    for (const [sx, sz] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const px = o.x + sx * (o.w / 2 - 0.1), pz = o.z + sz * (o.d / 2 - 0.1), gx = toG(px), gz = toG(pz), t = tAt(gx, gz);
      sup = Math.max(sup, solidFor(t, false) ? (o.y - o.th >= topAt(gx, gz) - 0.15 ? topAt(gx, gz) : -10) : floorY(px, pz, false));
    }
    forPlatsNear(o.x, o.z, Math.max(o.w, o.d), p => {
      if (p === o || p.carried || p.thin) return;
      if (Math.abs(p.x - o.x) < (p.w + o.w) / 2 - 0.05 && Math.abs(p.z - o.z) < (p.d + o.d) / 2 - 0.05 && p.y <= o.y - o.th + 0.06) sup = Math.max(sup, p.y);
    });
    const bot = o.y - o.th;
    if (bot > sup + 0.001) {
      o.vy -= GRAV * dt;
      o.y += o.vy * dt;
      if (o.y - o.th <= sup) { o.y = sup + o.th; if (o.vy < -8) puff(o.x, sup, o.z, 0x9a8a7a, 6, 2); o.vy = 0; }
      syncObj(o);
    } else if (bot < sup - 0.001 && sup - bot < 0.7) { o.y = sup + o.th; syncObj(o); }
  }
}

export function updatePickups(dt) {
  const mr = st.magnet * st.magnet;
  const pull = g => {
    const dx = P.x - g.x, dy = P.y + 0.5 - g.y, dz = P.z - g.z, d2 = dx * dx + dy * dy + dz * dz;
    if (!g.pull && d2 < mr) g.pull = true;
    if (g.pull) { g.s = Math.min(30, (g.s || 6) + 40 * dt); const d = Math.sqrt(d2) || 1, s = Math.min(d, g.s * dt); g.x += dx / d * s; g.y += dy / d * s; g.z += dz / d * s; }
    return d2 < 0.36;
  };
  keep(W.scraps, g => { if (pull(g)) { run.scrap += st.salvage; return false; } return true; });
  keep(W.keys, k => {
    k.g.rotation.y += dt * 2;
    k.g.position.y = k.y + 0.8 + Math.sin(G.time * 3) * 0.15;
    if (Math.hypot(P.x - k.x, P.z - k.z) < 1.4 && Math.abs(P.y - k.y) < 1.6) {
      bury(k.g);
      run.keys++;
      run.keysGot = (run.keysGot || 0) + 1;
      sfx('key');
      banner('Boss key', isSewer() ? 'Padlocks and vault gates open for you now' : 'The manhole will open for you · M to find it');
      return false;
    }
    return true;
  });
}

/** One frame of play. In local co-op (game/coop.js) this runs once per frame for the
 *  lead player, with the other rats stepped around it by coopUpdate. */
export function update(dt) {
  if (coop.on) { coopUpdate(dt, updateSolo); return; }
  padSolo();
  updateSolo(dt);
}

/** Per-rat timers (also stepped for every co-op rat). */
export function tickPlayerTimers(dt) {
  P.inv = Math.max(0, P.inv - dt);
  P.aimT -= dt;
  P.atk -= dt;
  P.swing = Math.max(0, (P.swing || 0) - dt);
  P.throwT = Math.max(0, (P.throwT || 0) - dt);
  run.specT = Math.max(0, run.specT - dt);
  run.hp = Math.min(st.maxHp, run.hp + st.regen * st.healMul * dt);
}

/** Remember a safe spot to come back to after a fall. */
export function markSafe() {
  if (P.onGround && Math.abs(P.y - floorY(P.x, P.z, true)) < 0.1 && DRY(tileAt(P.x, P.z)) && !W.cracks.has(gi(toG(P.x), toG(P.z)))) { P.safe.x = P.x; P.safe.z = P.z; }
}

function updateSolo(dt) {
  run.time += dt;
  tickPlayerTimers(dt);
  if (isRunMode()) tickRunMode(dt);
  if (!isRunMode()) tickDucts(dt);
  updateZones(dt);
  stepPlayer(dt / 2);
  stepPlayer(dt / 2);
  primary(dt);
  tickHaz(dt);
  markSafe();
  updateMods(dt);
  updateHidden();
  updatePlayerStatus(dt);
  if (G.state !== 'play') return;
  updateCarry(dt);
  G.flowT -= dt;
  if (G.flowT <= 0) {
    G.flowT = 0.25;
    const [gx, gz] = nearOpen(toG(P.x), toG(P.z));
    M.flow = bfs(gx, gz, OPEN);
    const lo = 6, hi = M.kind === 'city' ? 13 : 11;
    M.spawnTiles = [];
    for (let k = 0; k < M.flow.length; k++) if (M.flow[k] >= lo && M.flow[k] <= hi && DRY(M.grid[k]) && !M.inside[k]) M.spawnTiles.push(k);
  }
  // Carrying the cheese wheel draws the horde twice as fast. The slice spawns its own waves, so skip the nest horde.
  const cap = isRunMode() ? TUNE.enemies.cap : spawnTick(dt * (G.boss ? 0.6 : 1) * (carryingWheel() ? 2 : 1));
  if (!isRunMode()) {
    // Smashing every nest wakes the boss.
    // The boss wakes when the nests are gone, or after TUNE.nests.bossAfter seconds in the level regardless: nests are
    // endless (they spawn until destroyed), so a level can't stall on one hidden nest. bossAfter is 600 s, a ~10 min fallback (P21-1).
    const lvlT = run.time - (run.dStart || 0);
    if (!run.bossDone && !G.boss && (run.nests <= 0 || lvlT > TUNE.nests.bossAfter) && M.spawnTiles.length && (!run.secret || run.secret === 'garden')) spawnBoss(); // the Bone Garden is the one secret zone with a boss
    tickSecret(dt, openGate, exitSecret);
    tickSecretDrain(dt, enterSecret);
  }
  G.spawnCap = cap;
  { const back = coopSplit('enemies'); updateEnemies(dt, cap); back(); }
  colonyTick(dt); // the swarm prototype (?swarm): after the enemies move, so pinned ones stay put
  tickForage(dt);
  streakTick(dt);
  if (G.state !== 'play') return;
  { const back = coopSplit('proj'); updateProjectiles(dt); back(); }
  updateObjects(dt);
  tickInteractives(dt);
  tickTraps(dt);
  tickProgress(dt);
  if (!isRunMode()) tickEvents(dt); // campaign events (stampede, fumigate…) never fire in run mode (Rat 7 P45-10)
  tickFeel(dt);
  tickObjective(dt);
  tickPersonality(dt, st.maxHp);
  if (!isRunMode()) tickRoles(dt); // campaign ambushers (hidden lurkers) never spawn in run mode: they blocked room clears
  tickSig(dt);
  if (!isRunMode()) tickTurbo(dt);
  tickVials(dt);
  if (!isRunMode()) tickRunes(dt);
  tickPowerups(dt);
  if (!isRunMode()) tickFinds(dt);
  tickSetPieces(dt);
  updatePickups(dt);
  tickFood(dt);
  if (!isRunMode()) { tickReaperSpawn(dt); tickThieves(dt); }
  const exits = isRunMode() ? [] : (G.exits && G.exits.length ? G.exits : G.exitD ? [G.exitD] : []);
  const ex = exits.find(ex => Math.hypot(P.x - ex.x, P.z - ex.z) < 1.8 && Math.abs(P.y - floorY(ex.x, ex.z)) < 0.8);
  if (ex) {
    if (run.secret) exitSecret();
    else if (ex.kind === 'road') exitRoad();
    else if (ex.kind === 'ladder') exitLadder();
  }
  seenT -= dt;
  if (seenT <= 0) {
    seenT = 0.2;
    const gx = toG(P.x), gz = toG(P.z), r = M.kind === 'city' ? 8 : 6;
    for (let y = gz - r; y <= gz + r; y++) for (let x = gx - r; x <= gx + r; x++) if (inG(x, y) && (x - gx) ** 2 + (y - gz) ** 2 <= r * r + 4) M.seen[gi(x, y)] = 1;
  }
  tickScent(dt);
  if (G.lockOn && (G.lockOn.dead || Math.hypot(G.lockOn.x - P.x, G.lockOn.z - P.z) > 34)) G.lockOn = null;
  { const k = Math.min(1, 1.5 * dt); G.camOff.x -= G.camOff.x * k; G.camOff.z -= G.camOff.z * k; }
  // Music: boss > crowded fight > exploring.
  let close = 0, near9 = 0;
  for (const e of W.enemies) {
    if (e.dead || Math.abs(e.x - P.x) > 12 || Math.abs(e.z - P.z) > 12) continue;
    close++;
    if (Math.hypot(e.x - P.x, e.z - P.z) < 9) near9++;
  }
  // Combat: fade the controls text and minimap so the fight reads clearly.
  const combat = !!G.lockOn || near9 >= 3 || (run.streak || 0) > 4 || !!(G.boss && G.boss.revealed);
  if (combat !== G.combat) { G.combat = combat; document.body.classList.toggle('combat', combat); }
  const bs = G.boss;
  setMusic(bs ? 3 : close > 8 || (run.T || 0) > 8 ? 2 : 1, isSewer(), bs ? { kind: bs.kind, phase: bs.revealed ? bs.phase : 0 } : null);
}
