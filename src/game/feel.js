// Moment-to-moment feel: perfect dodges and the cold open.
import { rand } from '../core/util.js';
import { G, P, run, st } from '../core/state.js';
import { fx, dnum, spark } from '../fx/fx.js';
import { sfx } from '../audio/audio.js';
import { tileAt } from '../world/grid.js';
import { spawnEnemy } from '../entities/mobs.js';
import { streakHit } from './swarm.js';
import { TUNE } from '../tuning.js';
import { feelEvent } from '../fx/feelEvents.js';
import { banner } from '../ui/hud.js';

/** Window at the start of a roll (seconds) in which a hit you slip through counts as perfect. */
export const PERFECT_WINDOW = 0.24;

let runLog = null;
/** runMode registers this so perfect-dodge slow-mo can log start/end without a cycle. */
export function setRunEventLog(fn) { runLog = fn; }

/**
 * Called by hurtP when an attack lands during roll i-frames. If it was in the
 * opening window of the roll: slow-mo, a two-second guaranteed-crit window,
 * the roll's stamina back, and a few hits of streak.
 */
export function tryPerfectDodge() {
  if (!(P.roll > 0)) return;
  const inRun = run.mode === 'run';
  if (inRun) {
    const elapsed = (run.time || 0) - (P.dodgeT0 || 0);
    if (elapsed > PERFECT_WINDOW) return;
    // At most once per dodge cooldown; never chain an already-running slow-mo.
    if (P.perfectSlowDodge === P.dodgeT0) return;
    if ((G.slowMo || 0) > 0) return;
    const cap = TUNE.runMode.perfectSlowMo ?? 0.3;
    P.perfectSlowDodge = P.dodgeT0;
    P.perfectT = 2;
    G.slowMo = cap;
    G._slowMoLogged = true;
    runLog?.('slowmo-start', { dur: cap });
  } else {
    if (0.3 - P.roll > PERFECT_WINDOW || (P.pdCd || 0) > G.time) return;
    P.pdCd = G.time + 0.5;
    P.perfectT = 2;
    G.slowMo = 0.45;
  }
  streakHit(TUNE.turbo.streak.perfectHits);
  run.perfects = (run.perfects || 0) + 1;
  dnum(P.x, P.y + 1.8, P.z, 'PERFECT', 'crit');
  fx('ring', P.x, P.y, P.z, 3.5, 0x9af0ff, 0.45);
  spark(P.x, P.y + 0.6, P.z, 2, 0x9af0ff);
  G.flashGold = Math.max(G.flashGold || 0, 0.35);
  sfx('perfect');
}
export const perfectCrit = () => (P.perfectT || 0) > 0;
export function tickFeel(dt) {
  if (P.perfectT > 0) P.perfectT -= dt;
  if (G._slowMoLogged && !(G.slowMo > 0)) {
    G._slowMoLogged = false;
    runLog?.('slowmo-end');
  }
  // Low-HP heartbeat: emit an audio hook only (no files). Rate rises as health falls.
  if (G.state !== 'play' || !st.maxHp) { G.hbT = 0; return; }
  const frac = run.hp / st.maxHp, F = TUNE.feel;
  if (!(frac < F.lowHp) || frac < 0) { G.hbT = 0; return; }
  G.hbT = (G.hbT || 0) - dt;
  if (G.hbT <= 0) {
    const t = frac / F.lowHp;
    G.hbT = F.heartbeatMin + t * (F.heartbeatMax - F.heartbeatMin);
    feelEvent('heartbeat', { hp: frac });
  }
}

/** Runs open mid-chase: a pack is already on your tail. */
export function coldOpen() {
  const fwd = G.camYaw;
  let n = 0;
  for (let i = 0; i < 24 && n < 8; i++) {
    const a = fwd + Math.PI + rand(-1, 1), r = rand(9, 13), x = P.x + Math.sin(a) * r, z = P.z + Math.cos(a) * r, t = tileAt(x, z);
    if (t !== 1 && t !== 9 && t !== 10) continue;
    if (spawnEnemy('mawling', x, z, { plain: true })) n++;
  }
  if (n) setTimeout(() => { if (G.state === 'play') banner('Run!', 'They smelled you first · fight back or scatter'); }, 2800);
  run.coldOpen = true;
  return n;
}
