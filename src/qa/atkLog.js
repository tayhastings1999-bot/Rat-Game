// QA hook: every run-mode attack that resolves damage records whether its R38 marker was on screen at the
// damage radius on that frame (window.__scurry.atkLog). scripts/run-mode-test.mjs asserts on it. Run mode only.
// P46-14: the damage origin must match the marker centre within ORIGIN_TOL, and the radius must match exactly.
// Every flag (attack whose marker was missing, misplaced or the wrong size) is kept in G.atkFlags for the whole run,
// even after the rolling log drops old entries.
import { G, P, run } from '../core/state.js';
import { activeMarkers } from '../fx/fx.js';

const CAP = 4000;
export const ORIGIN_TOL = 0.05;

function push(rec) {
  (G.atkLog || (G.atkLog = [])).push(rec);
  if (G.atkLog.length > CAP) G.atkLog.shift();
  G.atkTotal = (G.atkTotal || 0) + 1;
  if (!rec.ok) (G.atkFlags || (G.atkFlags = [])).push(rec);
  return rec;
}

/** Record an attack resolving at (x, z) with damage radius R. Marker centre must match (x, z), radius must match, marker alive. */
export function logAttack(kind, x, z, R, extra = {}) {
  if (run.mode !== 'run') return;
  const ms = activeMarkers().filter(m => m.kind === 'markerRing' || m.kind === 'markerFill');
  const at = ms.filter(m => Math.hypot(m.x - x, m.z - z) <= ORIGIN_TOL);
  const exact = at.filter(m => Math.abs(m.R - R) < 1e-6);
  const radiusOk = exact.length >= 2, alive = exact.some(m => m.kind === 'markerRing' && m.life > 0);
  // Player-centred check: if the rat is inside the damage circle, it must be inside a live marker of that attack.
  const pd = Math.hypot(P.x - x, P.z - z);
  return push({ kind, x, z, hitR: R, t: G.time, px: P.x, pz: P.z, playerIn: pd < R, markerR: at.length ? at[0].R : null, originErr: ms.length ? Math.min(...ms.map(m => Math.hypot(m.x - x, m.z - z))) : null, radiusOk, alive, ok: radiusOk && alive, ...extra });
}

/** Record a path attack (charge): the path marker must be alive on the hit frame. */
export function logPathAttack(kind, width, extra = {}) {
  if (run.mode !== 'run') return;
  const ps = activeMarkers().filter(m => m.kind === 'markerPathRing');
  const alive = ps.some(m => m.life > 0 && Math.abs(m.width - width) < 1e-6);
  return push({ kind, path: true, alive, ok: alive, hitR: width / 2, t: G.time, ...extra });
}

/** Record a puddle damage tick: the rat took damage at (px, pz); a live puddle disc of that puddle must cover it. */
export function logPuddleTick(p, dmg) {
  if (run.mode !== 'run') return;
  const pd = Math.hypot(P.x - p.x, P.z - p.z);
  const ok = !!p.disc && p.disc.visible && Math.abs(p.disc.scale.x - p.R) < 1e-6;
  return push({ kind: 'puddle', pud: p.kind, x: p.x, z: p.z, hitR: p.R, dmg, playerDist: pd, alive: ok, radiusOk: ok, ok, t: G.time });
}

/**
 * P46-14 "no damage outside a live marker", at 0 tolerance: every non-raw damage hit on the rat in run mode must land while the rat
 * stands inside a live R38 ring marker (or path lane). Exempt: visible projectiles in flight (G.hurtExempt) and raw ticks
 * (puddles are logged by logPuddleTick, falls / poison / gas are not attacks).
 */
export function logHit(d, from) {
  if (run.mode !== 'run' || G.hurtExempt) return;
  const eps = 1e-6;
  const inRing = activeMarkers().some(m => {
    if (m.life <= 0) return false;
    if (m.kind === 'markerRing') return Math.hypot(P.x - m.x, P.z - m.z) <= m.R + eps;
    if (m.kind === 'markerPathRing') {
      const rx = P.x - m.x, rz = P.z - m.z, u = rx * m.dx + rz * m.dz, v = Math.abs(-rx * m.dz + rz * m.dx);
      return u >= -eps && u <= m.length + eps && v <= m.width / 2 + eps;
    }
    return false;
  });
  return push({ kind: 'hit', who: from && from.type ? from.type : null, boss: !!(from && from.boss), dmg: d, px: P.x, pz: P.z, alive: inRing, radiusOk: inRing, ok: inRing, t: G.time });
}
