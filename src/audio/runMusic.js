// Run-mode adaptive score: music v4 ("Bite, Mutate, Escape", /workspace/scurry-sound/music_v4/MUSIC_V4.md).
// 128 BPM, every loop 8 bars on one shared clock. Layers: calm (between rooms / picks), combat_low + combat_high
// (by intensity), frenzy (additive while Frenzy burns), boss (standalone). Stings play on the next beat.
// Off unless TUNE.runMode.music.v4 is true or the URL has ?music=v4 (v4 is still awaiting Taylor's yes);
// when off or if a file fails to load, the normal score keeps playing.
import { TUNE } from '../tuning.js';

const BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || './';
const URL0 = id => `${BASE}music/v4/${id}.ogg`;
const BEAT = 60 / 128, BAR = BEAT * 4;
export const LOOPS = { calm: 'mus4_calm_loop', low: 'mus4_combat_low_loop', high: 'mus4_combat_high_layer', frenzy: 'mus4_frenzy_layer', boss: 'mus4_boss_act1_loop' };
export const STINGS = { bigKill: 'mus4_sting_big_kill', bossIntro: 'mus4_sting_boss_intro', clear: 'mus4_sting_room_clear', pick: 'mus4_sting_mutation_pick' };

export const rmus = { state: 'off', mode: 'calm', intensity: 0, frenzy: false, want: { calm: 0, low: 0, high: 0, frenzy: 0, boss: 0 }, set: {}, gains: {}, bufs: {}, t0: 0, mix: null, stings: [], failed: null };
let AC = null, bus = null;

const urlWants = () => typeof location !== 'undefined' && /[?&]music=v4(?:&|$)/.test(location.search);
/** True when the v4 score is switched on (it may still be loading). */
export const runMusicWanted = () => !!(TUNE.runMode.music && (TUNE.runMode.music.v4 || urlWants()));
/** True once v4 is loaded and should replace the normal score. */
export const runMusicLive = () => rmus.state === 'ready';

/** Layer gains for a state: the mapping QA can check without audio. */
export function mixFor4(mode, intensity, frenzy) {
  const M = TUNE.runMode.music;
  const w = { calm: 0, low: 0, high: 0, frenzy: 0, boss: 0 };
  if (mode === 'off') return w;
  if (mode === 'boss') { w.boss = 1; w.frenzy = frenzy ? M.frenzyGain : 0; }
  else if (mode === 'combat') { w.low = 1; w.high = Math.max(0, Math.min(1, intensity)) * M.highGain; w.frenzy = frenzy ? M.frenzyGain : 0; }
  else w.calm = 1;
  return w;
}

/** Run mode reports its state every frame; cheap, gains only move when the target changes. */
export function setRunMusic(mode, intensity, frenzy) {
  rmus.mode = mode; rmus.intensity = intensity; rmus.frenzy = !!frenzy;
  rmus.want = mixFor4(mode, intensity, frenzy);
}

/** Load once the AudioContext exists. Never throws. */
export function initRunMusic(ctx, musicBus) {
  if (AC || !ctx || !runMusicWanted()) return;
  AC = ctx; bus = musicBus;
  if (typeof fetch === 'undefined') { rmus.state = 'failed'; return; }
  rmus.state = 'loading';
  const ids = [...Object.values(LOOPS), ...Object.values(STINGS)];
  Promise.all(ids.map(id => fetch(URL0(id)).then(r => { if (!r.ok) throw new Error(id + ' ' + r.status); return r.arrayBuffer(); })
    .then(b => new Promise((ok, no) => AC.decodeAudioData(b, ok, no))).then(buf => { rmus.bufs[id] = buf; })))
    .then(start)
    .catch(e => { rmus.state = 'failed'; rmus.failed = String(e && e.message || e); });
}

function start() {
  rmus.mix = AC.createGain(); rmus.mix.gain.value = TUNE.runMode.music.vol; rmus.mix.connect(bus);
  rmus.t0 = AC.currentTime + 0.1;
  for (const [k, id] of Object.entries(LOOPS)) {
    const g = AC.createGain(); g.gain.value = 0; g.connect(rmus.mix);
    const s = AC.createBufferSource(); s.buffer = rmus.bufs[id]; s.loop = true; s.connect(g); s.start(rmus.t0);
    rmus.gains[k] = g; rmus.set[k] = 0;
  }
  rmus.state = 'ready';
}

const nextAt = (unit) => rmus.t0 + Math.ceil((AC.currentTime - rmus.t0 + 0.02) / unit) * unit;

/** Called from the 25 ms music scheduler while v4 is live: crossfade toward the wanted mix. */
export function tickRunMusic() {
  if (rmus.state !== 'ready') return;
  const F = TUNE.runMode.music;
  for (const k of Object.keys(LOOPS)) {
    const v = rmus.want[k] || 0;
    if (Math.abs(v - rmus.set[k]) < 1e-3) continue;
    // Entrances land on the next beat (combat hits hard), exits fade over the crossfade time.
    const up = v > rmus.set[k];
    const at = nextAt(up ? BEAT : BEAT), len = up ? F.fadeIn : F.fadeOut;
    const g = rmus.gains[k].gain;
    g.cancelScheduledValues(at);
    g.setValueAtTime(rmus.set[k], at);
    g.linearRampToValueAtTime(v, at + len);
    rmus.set[k] = v;
  }
}

/** One-shot over the loops, on the next beat; the loops duck under it. */
export function runSting(kind) {
  if (rmus.state !== 'ready' || !STINGS[kind]) return false;
  const b = rmus.bufs[STINGS[kind]], at = nextAt(BEAT);
  const s = AC.createBufferSource(), g = AC.createGain(); g.gain.value = TUNE.runMode.music.stingGain;
  s.buffer = b; s.connect(g); g.connect(bus); s.start(at);
  const m = rmus.mix.gain, v = TUNE.runMode.music.vol;
  m.cancelScheduledValues(at); m.setValueAtTime(v, at); m.linearRampToValueAtTime(v * 0.4, at + 0.08);
  m.setValueAtTime(v * 0.4, at + Math.max(0.2, Math.min(b.duration, BAR * 2) - 0.3)); m.linearRampToValueAtTime(v, at + Math.min(b.duration, BAR * 2));
  rmus.stings.push(kind);
  if (rmus.stings.length > 20) rmus.stings.shift();
  return true;
}

/** QA snapshot. */
export const runMusicState = () => ({ state: rmus.state, wanted: runMusicWanted(), mode: rmus.mode, intensity: rmus.intensity, frenzy: rmus.frenzy, want: { ...rmus.want }, set: { ...rmus.set }, stings: rmus.stings.slice(), failed: rmus.failed });
