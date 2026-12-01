// Hero sprites (RENDERER_MIGRATION_PLAN PR 9, wiring only). When TUNE.sprite.mode is 'mixed' or 'sprite'
// and the "heroes" atlas has frames for a class, that hero is drawn as a billboard sprite from one
// SpriteBatch and its procedural mesh is hidden. Anything missing (mode 'mesh', no atlas file, no frames
// for that class or action) leaves the mesh path exactly as it was.
//
// Optional action clips (gnawIn, gnawLoop, gorgeOut, dodge) load from a walk_v3 / action_v1 atlas when
// one is present under /sprites; otherwise the idle / roll / attack placeholder is used.
import * as THREE from 'three';
import { TUNE } from '../tuning.js';
import { loadAtlas, getAtlas, has, dirOf, frameKey, loadOptionalClips, blockedClipNames } from './atlas.js';
import { SpriteBatch, frameAt } from './sprites.js';

const GROUP = 'heroes', PREFIX = 'hero'; // atlas_heroes.json, frames hero_<id>_<action>_<dir>_<nn>
let batch = null, slot = 0;
const _col = new THREE.Color();

// If the named clip is missing, try these in order, then idle.
const CLIP_FALLBACK = { dodge: 'roll', gnawIn: 'attack', gnawLoop: 'attack', gorgeOut: 'idle', roll: 'idle' };
// Clips that should mirror a single painted facing (S, or E) so a dodge reads in the travel direction.
const MIRROR_OK = new Set(['dodge', 'gnawIn', 'gnawLoop', 'gorgeOut', 'roll', 'attack']);

export const spritesOn = () => TUNE.sprite.mode === 'mixed' || TUNE.sprite.mode === 'sprite';

/** True when the loaded heroes atlas has a named action clip for this class (e.g. 'gnawIn', 'dodge'). */
export const heroHasClip = (cls, action) => !blockedClipNames().has(action) && has(`${cls}_${action}`, GROUP);

/** Boot-time preload. Resolves true when the atlas loaded; a missing file just means mesh fallback. */
export async function preloadHeroes(scene) {
  if (!spritesOn()) return false;
  const at = await loadAtlas(GROUP);
  if (!at) return false;
  await loadOptionalClips(GROUP);
  // Rebuild the batch after optional clips may have replaced page 0's textures.
  if (batch) { scene.remove(batch.mesh); batch.dispose(); batch = null; }
  batch = new SpriteBatch(at, { cap: TUNE.sprite.heroCap, name: 'heroSprites' });
  // heroes_v2 frames are painted at 128×160; heroPpu sets their on-screen size (80 → 1.6 × 2 world units).
  batch.material.uniforms.uPpu.value = TUNE.sprite.heroPpu;
  scene.add(batch.mesh);
  return true;
}

/** True when this class should draw as a sprite right now. */
export const heroSprite = cls => !!batch && spritesOn() && has(`${cls}_idle`, GROUP);

/** Start of a frame: forget last frame's instances. */
export function beginHeroes() { slot = 0; if (batch) batch.clear(); }

function resolveAction(at, cls, wanted) {
  let action = wanted;
  const seen = new Set(), blocked = blockedClipNames();
  const missing = a => blocked.has(a) || !at.actions[`${cls}_${a}`];
  while (action && missing(action) && !seen.has(action)) {
    seen.add(action);
    action = CLIP_FALLBACK[action] || 'idle';
  }
  if (!action || missing(action)) action = 'idle';
  return action;
}

/** Write one hero. s = heroAnimState() from player.js; screenAngle = facing in screen space (0 = right, CCW). */
export function drawHero(cls, s, screenAngle, t, x, y, z, playerCol, flash = 0, sx = 1, sy = 1) {
  const at = getAtlas(GROUP);
  if (!at || !batch) return false;
  const action = resolveAction(at, cls, s.action), act = at.actions[`${cls}_${action}`];
  if (!act) return false;
  let { dir, flip } = dirOf(screenAngle);
  if (act.dirs && !act.dirs.includes(dir)) {
    dir = act.dirs[0];
    // Idle-only package stays unflipped; travel clips (dodge / gnaw) mirror S (or E) for west.
    if (!MIRROR_OK.has(action)) flip = 0;
  }
  const loop = s.loop != null ? s.loop : (act.loop !== false && action !== 'dead');
  const tt = s.animT != null && action === s.action ? s.animT : t;
  const n = frameAt(act, tt, loop);
  const f = at.frames.get(frameKey(PREFIX, cls, action, dir, n)) || at.frames.get(frameKey(PREFIX, cls, action, dir, 0));
  if (!f) return false;
  return batch.set(slot++, x, y, z, f, !!flip, playerCol != null ? _col.set(playerCol) : null, flash, sx, sy);
}

/** End of a frame: upload instances and face the camera. */
export function endHeroes(camera) { if (batch) batch.update(camera); }
