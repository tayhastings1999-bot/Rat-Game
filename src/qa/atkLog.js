// QA hook: every run-mode attack that resolves damage records whether its R38 marker was on screen at the
// damage radius on that frame (window.__scurry.atkLog). scripts/run-mode-test.mjs asserts on it. Run mode only.
import { G, run } from '../core/state.js';
import { activeMarkers } from '../fx/fx.js';

const CAP = 300;

/** Record an attack resolving at (x, z) with damage radius R. Marker must match R and be alive right now. */
export function logAttack(kind, x, z, R, extra = {}) {
  if (run.mode !== 'run') return;
  const ms = activeMarkers().filter(m => m.kind === 'markerRing' || m.kind === 'markerFill');
  const near = ms.filter(m => Math.hypot(m.x - x, m.z - z) <= (extra.tol ?? 0.9));
  const exact = near.filter(m => Math.abs(m.R - R) < 1e-6);
  const rec = { kind, x, z, hitR: R, t: G.time, markerR: near.length ? near[0].R : null, radiusOk: exact.length >= 2, alive: exact.some(m => m.kind === 'markerRing' && m.life > 0), ...extra };
  (G.atkLog || (G.atkLog = [])).push(rec);
  if (G.atkLog.length > CAP) G.atkLog.shift();
  return rec;
}

/** Record a path attack (charge): the path marker must be alive on the hit frame. */
export function logPathAttack(kind, width, extra = {}) {
  if (run.mode !== 'run') return;
  const ps = activeMarkers().filter(m => m.kind === 'markerPathRing');
  const rec = { kind, path: true, alive: ps.some(m => m.life > 0 && Math.abs(m.width - width) < 1e-6), hitR: width / 2, ...extra };
  (G.atkLog || (G.atkLog = [])).push(rec);
  if (G.atkLog.length > CAP) G.atkLog.shift();
  return rec;
}
