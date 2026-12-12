// All sound is synthesized with WebAudio: one-shot SFX plus a procedural
// soundtrack — a distorted boom-bap drum loop with stuttering trap hi-hat
// rolls and a discordant synth bass. Intensity rises with combat and bosses.
import { rand, chance, pick } from '../core/util.js';
import { settings, run } from '../core/state.js';
import { initStems, stemsOn, updateStems, stemMode, stems, BAR, muteStems } from './stems.js';
import { initRunMusic, runMusicLive, tickRunMusic, setRunMusic } from './runMusic.js';

let AC = null, sfxComp = null, outTap = null, master = null, sfxBus = null, musicBus = null, verb = null, noiseBuf = null, drumBus = null, bassBus = null, ambGain = null;
const sfxLast = {};

export const audioReady = () => !!AC && AC.state === 'running';

function shaper(k) {
  const n = 1024, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); }
  const ws = AC.createWaveShaper();
  ws.curve = c;
  ws.oversample = '2x';
  return ws;
}

function makeVerb() {
  const len = AC.sampleRate * 1.6, buf = AC.createBuffer(2, len, AC.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
  }
  const cv = AC.createConvolver();
  cv.buffer = buf;
  const out = AC.createGain();
  out.gain.value = 0.5;
  cv.connect(out);
  out.connect(master);
  return cv;
}

export function audioInit() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try { AC = new Ctx(); } catch (_) { return; }
  master = AC.createGain();
  master.gain.value = 0.9;
  const lim = AC.createDynamicsCompressor();
  lim.threshold.value = -6; lim.ratio.value = 8; lim.attack.value = 0.003; lim.release.value = 0.2;
  master.connect(lim);
  // Ceiling: a near-brickwall stage after the limiter so stacked SFX peaks never pass full scale.
  const ceil = AC.createDynamicsCompressor();
  ceil.threshold.value = -3; ceil.knee.value = 0; ceil.ratio.value = 20; ceil.attack.value = 0.001; ceil.release.value = 0.06;
  lim.connect(ceil);
  ceil.connect(AC.destination);
  outTap = ceil;
  // SFX glue: a fast compressor on the SFX bus so a pile of hits can't clip the master.
  sfxComp = AC.createDynamicsCompressor();
  sfxComp.threshold.value = -14; sfxComp.knee.value = 6; sfxComp.ratio.value = 6; sfxComp.attack.value = 0.002; sfxComp.release.value = 0.12;
  sfxComp.connect(master);
  sfxBus = AC.createGain(); sfxBus.connect(sfxComp);
  musicBus = AC.createGain(); musicBus.connect(master);
  applyVolumes();
  verb = makeVerb();

  noiseBuf = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  // Music buses: drums and bass each get their own grit.
  const glue = AC.createDynamicsCompressor();
  glue.threshold.value = -18; glue.ratio.value = 4; glue.attack.value = 0.005; glue.release.value = 0.12;
  glue.connect(musicBus);
  drumBus = AC.createGain(); drumBus.gain.value = 0.9;
  const dDist = shaper(2.6); drumBus.connect(dDist); dDist.connect(glue);
  bassBus = AC.createGain(); bassBus.gain.value = 0.55;
  const bDist = shaper(3.4), bLp = AC.createBiquadFilter();
  bLp.type = 'lowpass'; bLp.frequency.value = 2400;
  bassBus.connect(bDist); bDist.connect(bLp); bLp.connect(glue);

  // Ambient bed: vinyl crackle + low room tone, and sewer drips.
  ambGain = AC.createGain(); ambGain.gain.value = 0.5; ambGain.connect(musicBus);
  const crackle = AC.createBuffer(1, AC.sampleRate * 3, AC.sampleRate), cd = crackle.getChannelData(0);
  for (let i = 0; i < cd.length; i++) cd[i] = Math.random() < 0.0009 ? rand(-0.8, 0.8) : (Math.random() * 2 - 1) * 0.012;
  const cs = AC.createBufferSource(); cs.buffer = crackle; cs.loop = true;
  const chp = AC.createBiquadFilter(); chp.type = 'highpass'; chp.frequency.value = 900;
  cs.connect(chp); chp.connect(ambGain); cs.start();
  const room = AC.createBufferSource(); room.buffer = noiseBuf; room.loop = true;
  const rlp = AC.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 130;
  const rg = AC.createGain(); rg.gain.value = 0.12;
  room.connect(rlp); rlp.connect(rg); rg.connect(ambGain); room.start();
  const drip = () => {
    if (AC.state === 'running' && music.sewer) {
      const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain(), f = rand(650, 1500);
      o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 2.1, t + 0.07);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      o.connect(g); g.connect(sfxBus); g.connect(verb); o.start(t); o.stop(t + 0.32);
    }
    setTimeout(drip, rand(600, 3000));
  };
  drip();
  music.nextT = AC.currentTime + 0.1;
  loadSamples();
  initStems(AC, musicBus); // soundtrack v3 stems (falls back to the procedural score below)
  setInterval(scheduleMusic, 25);
}

/** Debug/tests: loudness of the music bus right now ({ rms, peak } on a 0..1 scale). */
let an = null;
export function musicLevel() {
  if (!AC) return null;
  if (!an) { an = AC.createAnalyser(); an.fftSize = 2048; musicBus.connect(an); }
  const d = new Float32Array(an.fftSize);
  an.getFloatTimeDomainData(d);
  let s = 0, pk = 0;
  for (const v of d) { s += v * v; pk = Math.max(pk, Math.abs(v)); }
  return { rms: Math.sqrt(s / d.length), peak: pk };
}

export function applyVolumes() {
  if (!AC) return;
  sfxBus.gain.setTargetAtTime(settings.sfx, AC.currentTime, 0.05);
  musicBus.gain.setTargetAtTime(settings.music * 0.8, AC.currentTime, 0.05);
}

// ---------- SFX ----------
// Pitch variation: every non-musical sfx() call detunes its synth voices by a random ±SFX_JITTER (PV).
// Voice cap: at most MAX_VOICES live SFX voices; extra low-priority calls are dropped instead of stacking.
const SFX_JITTER = 0.07, MAX_VOICES = 28;
const PITCHED = new Set(['level', 'key', 'bell', 'combo', 'comboTier', 'heal', 'buy', 'roomClear']);
const PRIORITY = new Set(['hurt', 'perfect', 'bigKill', 'comboTier', 'boss', 'phase', 'mutation', 'door', 'level', 'roomClear', 'frenzyIn']);
let PV = 1, dropped = 0, played = 0;
// Live voices by scheduled end time (no reliance on onended, so a voice can never leak the count).
const ends = [];
const voice = (t, dur) => { ends.push(t + dur); };
function liveVoices() {
  const now = AC.currentTime;
  let w = 0;
  for (let i = 0; i < ends.length; i++) if (ends[i] > now) ends[w++] = ends[i];
  ends.length = w;
  return w;
}

// Sampled one-shots from the sound v4 export (SFX only; music v4 stays behind ?music=v4).
// Each name has a shuffled bag with no immediate repeat and a ±rate jitter; with no buffers yet
// (or a failed fetch) sfx() falls back to the procedural voice below.
const SAMPLE_BASE = ((typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/') + 'sfx/v4/';
const SAMPLES = {
  roll: { files: ['sfx4_dodge_01', 'sfx4_dodge_02', 'sfx4_dodge_03'], vol: 0.5, jit: 0.06 },
  chew: { files: ['sfx4_gnaw_01', 'sfx4_gnaw_02', 'sfx4_gnaw_03'], vol: 0.55, jit: 0.08 },
  gorge: { files: ['sfx4_gorge_swallow'], vol: 0.55, jit: 0.04 },
  frenzyIn: { files: ['sfx4_frenzy_enter'], vol: 0.5, jit: 0 },
  frenzyOut: { files: ['sfx4_frenzy_exit'], vol: 0.45, jit: 0 },
};
const POOL = {};
function loadSamples() {
  if (typeof fetch !== 'function') return;
  for (const [n, S] of Object.entries(SAMPLES)) {
    POOL[n] = { bufs: [], bag: [], last: -1 };
    for (const f of S.files) {
      fetch(SAMPLE_BASE + f + '.ogg').then(r => (r.ok ? r.arrayBuffer() : null))
        .then(b => (b ? AC.decodeAudioData(b) : null)).then(buf => { if (buf) POOL[n].bufs.push(buf); }).catch(() => {});
    }
  }
}
function drawSample(n) {
  const p = POOL[n];
  if (!p || !p.bufs.length) return null;
  if (!p.bag.length) {
    p.bag = p.bufs.map((_, i) => i).sort(() => Math.random() - 0.5);
    if (p.bag.length > 1 && p.bag[0] === p.last) p.bag.push(p.bag.shift());
  }
  const i = p.bag.shift();
  p.last = i;
  return p.bufs[i];
}
function playBuf(buf, vol, rate = 1, t = AC.currentTime) {
  const s = AC.createBufferSource(), g = AC.createGain();
  s.buffer = buf;
  s.playbackRate.value = rate;
  g.gain.value = vol;
  s.connect(g); g.connect(sfxBus);
  voice(t, buf.duration / rate);
  s.start(t);
}
/** Debug/tests: SFX voice stats, loaded sample pools, and the master output peak (0..1, after the limiter). */
let outAn = null;
export function sfxStats() {
  if (!AC) return null;
  if (!outAn) { outAn = AC.createAnalyser(); outAn.fftSize = 2048; outTap.connect(outAn); }
  const d = new Float32Array(outAn.fftSize);
  outAn.getFloatTimeDomainData(d);
  let pk = 0;
  for (const v of d) pk = Math.max(pk, Math.abs(v));
  const pools = {};
  for (const k of Object.keys(POOL)) pools[k] = POOL[k].bufs.length;
  return { voices: liveVoices(), dropped, played, peak: pk, pools, state: AC.state, time: AC.currentTime };
}

function tone(f0, f1, dur, type, vol, wet, t = AC.currentTime) {
  const o = AC.createOscillator(), g = AC.createGain();
  o.type = type;
  f0 *= PV; f1 *= PV;
  voice(t, dur);
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(sfxBus);
  if (wet) g.connect(verb);
  o.start(t); o.stop(t + dur + 0.05);
}
function nz(freq, q, dur, vol, type = 'bandpass', wet, t = AC.currentTime, out = sfxBus) {
  const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  s.buffer = noiseBuf;
  voice(t, dur);
  f.type = type; f.frequency.value = freq * PV; f.Q.value = q;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(out);
  if (wet) g.connect(verb);
  s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
}

/** The secret ping (game/finds.js): two sonar blips, higher the closer the nearest secret is (warm 0..1). */
export function ping(warm = 0) {
  if (!audioReady()) return;
  const f = 420 + 900 * warm, t = AC.currentTime;
  tone(f, f * 0.97, 0.45, 'sine', 0.09, true, t);
  tone(f * 1.5, f * 1.46, 0.3, 'sine', 0.05, true, t + 0.16);
}

const GAP = { bigKill: 120, comboTier: 120, door: 200, mutation: 200, phase: 300, boss: 300, roll: 60, gorge: 200, frenzyIn: 500, frenzyOut: 500, roomClear: 500, pickCard: 80, boil: 150, perfect: 120, squeak: 70, bark: 600, bell: 500, clank: 70, rattle: 400, heal: 300, hit: 40, pickup: 45, shoot: 70, slash: 80, kill: 45, chew: 110, boom: 90, zap: 90, splat: 120 };
// Combat feel hooks (heartbeat, killPop, hit, kill, bossDeath) live in fx/feelEvents.js
// (onFeelEvent). Most voices are procedural; a few one-shots come from the v4 SFX export (SAMPLES above).
export function sfx(n, v = 0) {
  if (!audioReady()) return;
  const now = performance.now();
  if (now - (sfxLast[n] || 0) < (GAP[n] || 0)) return;
  if (liveVoices() >= (PRIORITY.has(n) ? MAX_VOICES + 12 : MAX_VOICES)) { dropped++; return; } // priority cues get a little headroom
  sfxLast[n] = now;
  played++;
  const S = SAMPLES[n], buf = S && drawSample(n);
  if (buf) { playBuf(buf, S.vol, 1 + rand(-S.jit, S.jit)); return; }
  PV = PITCHED.has(n) ? 1 : 1 + rand(-SFX_JITTER, SFX_JITTER);
  try { sfxVoice(n, v); } finally { PV = 1; }
}

function sfxVoice(n, v) {
  switch (n) {
    // v = 1 on a heavy hit (hit-stop damage or a crit): an extra low thump under the slap.
    case 'hit': nz(rand(800, 1300), 1.4, 0.07, 0.22); if (v) { tone(150, 55, 0.12, 'sine', 0.16); nz(400, 1, 0.09, 0.16, 'lowpass'); } break;
    case 'gorge': nz(500, 1.2, 0.22, 0.22, 'lowpass'); tone(260, 90, 0.2, 'sine', 0.1); break;
    case 'frenzyIn': tone(80, 320, 0.5, 'sawtooth', 0.12, true); nz(1200, 1, 0.4, 0.2, 'bandpass', true); break;
    case 'frenzyOut': tone(300, 70, 0.5, 'sawtooth', 0.08, true); break;
    case 'roomClear': [392, 523, 659, 784].forEach((f, i) => tone(f, f, 0.32, 'triangle', 0.06, true, AC.currentTime + i * 0.07)); break;
    case 'pickCard': tone(880, 1320, 0.08, 'square', 0.05); tone(1320, 1760, 0.1, 'triangle', 0.04, false, AC.currentTime + 0.05); break;
    case 'boil': nz(300, 2, 0.35, 0.18, 'lowpass'); tone(120, 260, 0.25, 'sine', 0.08); break;
    case 'squeak': tone(rand(2300, 3300), rand(1700, 2500), 0.06, 'square', 0.025); break;
    case 'kill': nz(rand(260, 420), 0.9, 0.18, 0.32); tone(170, 55, 0.16, 'square', 0.05); break;
    case 'slash': nz(2800, 0.6, 0.13, 0.14, 'highpass'); break;
    case 'shoot': tone(560, 260, 0.08, 'square', 0.035); break;
    case 'hurt': tone(210, 80, 0.25, 'sawtooth', 0.12); nz(420, 1, 0.16, 0.22); break;
    case 'level': [523, 659, 784, 1046].forEach((f, i) => tone(f, f * 0.99, 0.4, 'triangle', 0.07, true, AC.currentTime + i * 0.08)); break;
    case 'boss': tone(72, 34, 1.6, 'sawtooth', 0.22, true); nz(160, 0.7, 1.3, 0.3, 'lowpass', true); break;
    case 'phase': tone(90, 30, 1.2, 'sawtooth', 0.25, true); tone(180, 60, 0.9, 'square', 0.08, true); nz(300, 0.6, 0.9, 0.35, 'lowpass', true); break;
    case 'roll': nz(600, 0.7, 0.2, 0.14, 'lowpass'); break;
    case 'chew': nz(rand(1600, 2600), 3, 0.045, 0.12); break;
    case 'pickup': tone(1300 + rand(0, 400), 2000, 0.05, 'sine', 0.035); break;
    case 'screech': tone(2400, 900, 0.35, 'sawtooth', 0.06, true); nz(3500, 4, 0.3, 0.1); break;
    case 'caw': tone(900, 500, 0.18, 'square', 0.06); tone(700, 420, 0.2, 'square', 0.05); break;
    case 'boom': nz(110, 0.6, 0.55, 0.4, 'lowpass', true); tone(85, 32, 0.45, 'sine', 0.22); break;
    case 'zap': nz(4200, 2, 0.12, 0.18, 'bandpass'); tone(1800, 300, 0.12, 'sawtooth', 0.05); break;
    case 'splat': nz(300, 0.8, 0.25, 0.3, 'lowpass'); tone(120, 40, 0.2, 'sine', 0.15); break;
    case 'key': [784, 1175, 1568].forEach((f, i) => tone(f, f, 0.25, 'triangle', 0.08, true, AC.currentTime + i * 0.06)); break;
    case 'mutation': tone(110, 440, 0.6, 'sawtooth', 0.1, true); tone(165, 660, 0.6, 'sawtooth', 0.08, true); nz(2000, 2, 0.5, 0.15, 'bandpass', true); break;
    case 'curse': tone(220, 55, 1.1, 'sawtooth', 0.14, true); tone(233, 58, 1.1, 'sawtooth', 0.12, true); break;
    case 'door': tone(60, 40, 0.8, 'square', 0.15, true); nz(200, 1, 0.7, 0.25, 'lowpass', true); break;
    case 'shriek': for (let i = 0; i < 5; i++) { tone(2200 + i * 300, 900 + i * 120, 0.35, 'sawtooth', 0.05, true, AC.currentTime + i * 0.05); } nz(3000, 3, 0.6, 0.2, 'bandpass', true); break;
    case 'sniff': nz(1600, 2, 0.09, 0.1); nz(2200, 2, 0.09, 0.08, 'bandpass', false, AC.currentTime + 0.12); break;
    case 'perfect': { tone(1760, 2640, 0.18, 'triangle', 0.08, true); nz(6000, 2, 0.2, 0.08, 'highpass', true); const b = drawSample('roll'); if (b) playBuf(b, 0.35, 1.45); break; }
    case 'bark': tone(320, 170, 0.12, 'sawtooth', 0.14); nz(500, 1, 0.12, 0.25); tone(300, 150, 0.12, 'sawtooth', 0.12, false, AC.currentTime + 0.18); nz(480, 1, 0.12, 0.22, 'bandpass', false, AC.currentTime + 0.18); break;
    case 'bell': [1568, 1568].forEach((f, i) => tone(f, f * 0.995, 0.5, 'triangle', 0.08, true, AC.currentTime + i * 0.28)); tone(2350, 2340, 0.4, 'sine', 0.03, true); break;
    case 'clank': tone(1400, 1100, 0.18, 'square', 0.05); tone(2100, 1700, 0.14, 'triangle', 0.05); nz(5000, 3, 0.1, 0.12); break;
    case 'rattle': for (let i = 0; i < 4; i++) nz(rand(500, 900), 2, 0.05, 0.12, 'bandpass', false, AC.currentTime + i * 0.06); break;
    case 'heal': [392, 466, 587].forEach((f, i) => tone(f, f * 0.98, 0.7, 'sine', 0.05, true, AC.currentTime + i * 0.05)); break;
    // Run-mode combo blip: pitch climbs a semitone per kill in the chain (v = combo count).
    case 'combo': { const f = 330 * Math.pow(2, Math.min(24, v) / 12); tone(f, f * 1.5, 0.09, 'square', 0.045); tone(f * 2, f * 3, 0.07, 'triangle', 0.03); break; }
    case 'comboTier': [0, 4, 7, 12].forEach((s, i) => { const f = 440 * Math.pow(2, (s + Math.min(12, v)) / 12); tone(f, f, 0.16, 'square', 0.05, true, AC.currentTime + i * 0.045); }); break;
    case 'comboBreak': tone(520, 130, 0.3, 'sawtooth', 0.06); break;
    case 'bigKill': tone(60, 28, 0.9, 'sawtooth', 0.22, true); nz(180, 0.6, 0.8, 0.4, 'lowpass', true); nz(2400, 1, 0.25, 0.18, 'bandpass', true); break;
    case 'buy': tone(660, 990, 0.12, 'square', 0.06); tone(990, 1320, 0.14, 'square', 0.05, false, AC.currentTime + 0.08); break;
  }
}

// ---------- Music ----------
/**
 * intensity: 0 menu/nest, 1 exploring, 2 fighting a crowd, 3 boss.
 * The sequencer runs in 16th notes with boom-bap swing; tempo climbs with intensity.
 */
export const music = { intensity: 0, want: 0, step: 0, bar: 0, nextT: 0, bpm: 90, riff: 0, sewer: false, bossKind: null, bossPhase: 0, wantBoss: null };
const BPM = [90, 132, 148, 84];
const KICKS = [
  [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0],
  [1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  [1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0],
];
// Bass riffs as semitone offsets from E1 (null = rest). Phrygian with tritone stabs.
const RIFFS = [
  [0, null, null, 0, null, null, 1, null, 0, null, null, null, 6, null, 5, null],
  [0, null, 0, null, null, 3, null, null, 1, null, null, null, 0, null, -2, null],
  [0, null, null, null, 6, null, null, null, 7, null, 6, null, 1, null, 0, null],
  [0, 0, null, 12, null, 1, null, 0, null, 6, null, 5, null, 1, 0, null],
];
const E1 = 41.2;
const fq = semi => E1 * Math.pow(2, semi / 12);

/** boss: { kind, phase } while a boss is awake (phase 0 = not yet revealed). */
export function setMusic(intensity, sewer, boss) {
  music.want = intensity;
  music.menu = boss === 'menu'; // the Nest/menu passes 'menu': the menu loop alone
  if (music.menu) boss = null;
  music.sewer = !!sewer;
  music.wantBoss = boss || null;
  // Phase changes land on the next beat, not the next bar.
  if (boss && music.intensity === 3) music.bossPhase = boss.phase;
}

function kick(t, v) {
  const o = AC.createOscillator(), g = AC.createGain();
  o.frequency.setValueAtTime(165, t);
  o.frequency.exponentialRampToValueAtTime(42, t + 0.11);
  g.gain.setValueAtTime(v, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
  o.connect(g); g.connect(drumBus);
  o.start(t); o.stop(t + 0.4);
  nz(3200, 1, 0.012, v * 0.25, 'highpass', false, t, drumBus);
}
function snare(t, v) {
  nz(1900, 0.7, 0.17, v * 0.7, 'bandpass', music.sewer, t, drumBus);
  nz(5200, 0.5, 0.09, v * 0.3, 'highpass', false, t, drumBus);
  const o = AC.createOscillator(), g = AC.createGain();
  o.type = 'triangle';
  o.frequency.setValueAtTime(190, t);
  o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
  g.gain.setValueAtTime(v * 0.5, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
  o.connect(g); g.connect(drumBus);
  o.start(t); o.stop(t + 0.15);
}
function hat(t, v, open = false, pitch = 1) {
  nz(7200 * pitch, 0.8, open ? 0.14 : 0.028, v * 0.22, 'highpass', false, t, drumBus);
}
function bass(t, f, dur, v) {
  const g = AC.createGain(), lp = AC.createBiquadFilter();
  lp.type = 'lowpass'; lp.Q.value = 7;
  lp.frequency.setValueAtTime(160, t);
  lp.frequency.exponentialRampToValueAtTime(300 + 900 * v, t + 0.03);
  lp.frequency.exponentialRampToValueAtTime(170, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v * 0.5, t + 0.006);
  g.gain.setValueAtTime(v * 0.5, t + dur * 0.8);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  lp.connect(g); g.connect(bassBus);
  for (const [type, mul, det] of [['sawtooth', 1, -11], ['sawtooth', 1, 11], ['square', 0.5, 0]]) {
    const o = AC.createOscillator();
    o.type = type; o.frequency.value = f * mul; o.detune.value = det;
    o.connect(lp); o.start(t); o.stop(t + dur + 0.02);
  }
}
function stab(t, freqs, dur, v) {
  const g = AC.createGain(), lp = AC.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 1500;
  g.gain.setValueAtTime(v, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  lp.connect(g); g.connect(musicBus); g.connect(verb);
  for (const f of freqs) for (const d of [-14, 14]) {
    const o = AC.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d;
    o.connect(lp); o.start(t); o.stop(t + dur + 0.02);
  }
}
function siren(t, dur) {
  const o = AC.createOscillator(), g = AC.createGain(), bp = AC.createBiquadFilter(), lfo = AC.createOscillator(), lg = AC.createGain();
  o.type = 'square';
  o.frequency.setValueAtTime(fq(36), t);
  o.frequency.exponentialRampToValueAtTime(fq(42), t + dur * 0.5);
  o.frequency.exponentialRampToValueAtTime(fq(37), t + dur);
  lfo.frequency.value = 6.5; lg.gain.value = 9;
  lfo.connect(lg); lg.connect(o.frequency);
  bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 2;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.05, t + 0.1);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(bp); bp.connect(g); g.connect(musicBus); g.connect(verb);
  o.start(t); o.stop(t + dur + 0.05); lfo.start(t); lfo.stop(t + dur + 0.05);
}
function pad(t, dur) {
  stab(t, [fq(24), fq(25), fq(31)], dur, 0.035);
}

function playStep(s, t, stepLen) {
  const I = music.intensity, bar = music.bar;
  const kp = KICKS[(bar >> 1) % KICKS.length];
  if (I === 0) {
    if (s === 0) { kick(t, 0.6); if (bar % 2 === 0) pad(t, stepLen * 30); }
    if (s === 10 && bar % 2) kick(t, 0.45);
    if (s === 8) snare(t, 0.25);
    if (s % 4 === 2) hat(t, 0.35);
    if (s === 0 && bar % 4 === 0) bass(t, fq(0), stepLen * 6, 0.5);
    return;
  }
  if (kp[s]) kick(t, s === 0 ? 1 : 0.85);
  if (s === 4 || s === 12) snare(t, 1);
  if (I >= 2 && (s === 7 || s === 15) && chance(0.35)) snare(t, 0.3);
  // Hats: 8ths with accents, stuttering trap rolls that get denser with intensity.
  const rollP = [0, 0.12, 0.28, 0.45][I];
  if (s % 2 === 0 || I >= 2) {
    if (chance(rollP) && s % 4 !== 0) {
      const n = pick([2, 3, 4, 6]), dt = stepLen / n, rise = chance(0.5);
      for (let k = 0; k < n; k++) hat(t + k * dt, 0.5 + 0.5 * (k / n), false, rise ? 0.8 + 0.4 * (k / n) : 1);
    } else hat(t, s % 4 === 0 ? 0.9 : 0.55, s === 14 && chance(0.3));
  }
  // Discordant bass riff, two bars per riff.
  const R = RIFFS[music.riff], note = R[s];
  if (note != null) {
    let len = 1;
    while (s + len < 16 && R[s + len] == null && len < 4) len++;
    bass(t, fq(note), stepLen * len * 0.95, I >= 3 ? 1 : 0.8);
    if (I >= 3 && chance(0.25)) bass(t, fq(note + 1), stepLen * len * 0.6, 0.4); // minor-second grind
  }
  if (I >= 2 && s === 0 && bar % 2 === 0) stab(t, [fq(28), fq(29), fq(34)], stepLen * 3, 0.06);
  if (I >= 2 && s === 8 && bar % 4 === 3) stab(t, [fq(34), fq(35)], stepLen * 2, 0.05);
  if (I >= 3 && s === 0 && bar % 2 === 1) siren(t, stepLen * 14);
}

// ---------- The boss score ----------
/**
 * A separate, sinister track for boss fights: half-time doom drums, a detuned
 * drone, a formant "choir" moving through a phrygian/diminished progression,
 * a tolling FM bell, and taiko hits. Each boss has its own key. It builds
 * with the fight: asleep (drone + heartbeat), phase 1 (choir, bell, doom
 * drums), phase 2 (taiko, driving sub bass), phase 3 (a frantic diminished
 * arpeggio, stuttering hats, the siren, and a faster pulse).
 */
const BOSS_KEY = { tabby: 0, murder: 3, exterm: 1, maw: -2, brood: 5, ratking: 6 };
// Chord progression (semitone offsets for three choir voices), one chord per two bars.
const BOSS_PROG = [[0, 3, 6], [1, 4, 8], [0, 3, 7], [-1, 2, 5]];
const bRoot = () => BOSS_KEY[music.bossKind] ?? 0;

function drone(t, dur, v) {
  const g = AC.createGain(), lp = AC.createBiquadFilter();
  lp.type = 'lowpass'; lp.Q.value = 4;
  lp.frequency.setValueAtTime(90, t);
  lp.frequency.linearRampToValueAtTime(260, t + dur * 0.5);
  lp.frequency.linearRampToValueAtTime(90, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(v, t + dur * 0.25);
  g.gain.linearRampToValueAtTime(0.0001, t + dur);
  lp.connect(g); g.connect(bassBus);
  for (const [semi, det] of [[0, -9], [0, 9], [6, 0], [-12, 0]]) {
    const o = AC.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = fq(bRoot() + semi); o.detune.value = det;
    o.connect(lp); o.start(t); o.stop(t + dur + 0.05);
  }
}
/** Three detuned voices through two vowel formants: a cold, wordless choir. */
function choir(t, chord, dur, v) {
  const g = AC.createGain(), f1 = AC.createBiquadFilter(), f2 = AC.createBiquadFilter(), mix = AC.createGain();
  f1.type = 'bandpass'; f1.frequency.value = 700; f1.Q.value = 6;
  f2.type = 'bandpass'; f2.frequency.value = 1150; f2.Q.value = 8;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(v, t + dur * 0.35);
  g.gain.linearRampToValueAtTime(0.0001, t + dur);
  mix.connect(f1); mix.connect(f2); f1.connect(g); f2.connect(g);
  g.connect(musicBus); g.connect(verb);
  for (const semi of chord) for (const det of [-12, 0, 12]) {
    const o = AC.createOscillator(), vib = AC.createOscillator(), vg = AC.createGain();
    o.type = 'sawtooth'; o.frequency.value = fq(bRoot() + 36 + semi); o.detune.value = det;
    vib.frequency.value = rand(4.5, 5.5); vg.gain.value = 4;
    vib.connect(vg); vg.connect(o.detune);
    o.connect(mix); o.start(t); o.stop(t + dur + 0.05); vib.start(t); vib.stop(t + dur + 0.05);
  }
}
/** A struck FM bell, inharmonic, left to ring into the reverb. */
function bell(t, semi, v) {
  const c = AC.createOscillator(), m = AC.createOscillator(), mg = AC.createGain(), g = AC.createGain(), f = fq(bRoot() + semi);
  c.frequency.value = f; m.frequency.value = f * 3.51;
  mg.gain.setValueAtTime(f * 4, t); mg.gain.exponentialRampToValueAtTime(f * 0.2, t + 2.5);
  m.connect(mg); mg.connect(c.frequency);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.2);
  c.connect(g); g.connect(musicBus); g.connect(verb);
  c.start(t); c.stop(t + 3.3); m.start(t); m.stop(t + 3.3);
}
function taiko(t, v) {
  const o = AC.createOscillator(), g = AC.createGain();
  o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.25);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
  o.connect(g); g.connect(drumBus); g.connect(verb);
  o.start(t); o.stop(t + 0.65);
  nz(400, 0.8, 0.12, v * 0.35, 'lowpass', true, t, drumBus);
}
function arp(t, semi, dur, v) {
  const o = AC.createOscillator(), g = AC.createGain(), bp = AC.createBiquadFilter();
  o.type = 'square'; o.frequency.value = fq(bRoot() + 24 + semi);
  bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 3;
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(bp); bp.connect(g); g.connect(musicBus);
  o.start(t); o.stop(t + dur + 0.02);
}
function swell(t, dur) {
  const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  s.buffer = noiseBuf; f.type = 'bandpass'; f.Q.value = 3;
  f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(3500, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + dur * 0.95); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(musicBus); g.connect(verb);
  s.start(t, Math.random()); s.stop(t + dur + 0.05);
}
const DIM = [0, 3, 6, 9, 12, 9, 6, 3];
function playBossStep(s, t, stepLen) {
  const ph = music.bossPhase, bar = music.bar, barLen = stepLen * 16, chord = BOSS_PROG[(bar >> 1) % BOSS_PROG.length];
  // Always: the drone, and a heartbeat under everything until the fight turns frantic.
  if (s === 0 && bar % 2 === 0) drone(t, barLen * 2.05, ph === 0 ? 0.35 : 0.5);
  if (ph < 3 && (s === 0 || s === 3)) kick(t, s === 0 ? 0.55 : 0.35);
  if (ph === 0) { if (s === 0 && bar % 4 === 0) bell(t, 24, 0.05); return; }
  // Phase 1+: choir, bell tolls, half-time doom (kick on 1, the big snare on 3).
  if (s === 0 && bar % 2 === 0) choir(t, chord, barLen * 2.05, 0.05 + 0.015 * ph);
  if (s === 0 && bar % 2 === 1) bell(t, 24 + chord[0], 0.07);
  if (s === 0 || (s === 10 && bar % 2)) kick(t, 1);
  if (s === 8) { snare(t, 1.1); nz(900, 0.5, 0.6, 0.12, 'lowpass', true, t, drumBus); }
  if (s % 4 === 2) hat(t, 0.4);
  if (s === 12 && bar % 4 === 3) swell(t - stepLen * 4, stepLen * 4);
  // Phase 2+: taiko and a pulsing sub bass on the root.
  if (ph >= 2) {
    if (s === 6 || s === 14 || (s === 11 && chance(0.5))) taiko(t, 0.7);
    if (s % 4 === 0) bass(t, fq(chord[0] + bRoot()), stepLen * 3, 0.8);
  }
  // Phase 3: a frantic diminished arpeggio, stuttering hats, the siren.
  if (ph >= 3) {
    arp(t, DIM[s % DIM.length] + chord[0], stepLen * 0.9, 0.035);
    if (s % 2 && chance(0.4)) { const n = pick([3, 4]); for (let k = 0; k < n; k++) hat(t + k * stepLen / n, 0.5 + 0.4 * k / n, false, 1.2); }
    if (s === 0 && bar % 4 === 1) siren(t, stepLen * 14);
  }
}

function scheduleMusic() {
  if (!AC || AC.state !== 'running') return;
  initStems(AC, musicBus); // lazy: switching procedural -> v3 later loads the stems (no-op once loading)
  initRunMusic(AC, musicBus); // run mode's v4 score, only when switched on (no-op otherwise / once loading)
  if (runMusicLive() && run.mode === 'run') { muteStems(); tickRunMusic(); return; } // v4 replaces the score in run mode
  if (runMusicLive()) { setRunMusic('off', 0, false); tickRunMusic(); } // left run mode: v4 fades out
  stemMode(); // stems loaded but musicMode switched away: silence them
  // Soundtrack v3: the stems carry the music; the procedural score only plays as the fallback.
  if (stemsOn()) {
    updateStems(music.want, music.sewer, music.wantBoss, music.menu);
    // Keep the shared music state current (HUD/debug/tests read it): bars from the stem clock, boss from the wanted state.
    music.intensity = music.want;
    music.bar = Math.max(0, Math.floor((AC.currentTime - stems.t0) / BAR));
    music.bossKind = music.wantBoss ? music.wantBoss.kind : null;
    music.bossPhase = music.wantBoss ? music.wantBoss.phase : 0;
    return;
  }
  if (music.nextT < AC.currentTime - 0.5) music.nextT = AC.currentTime + 0.05;
  while (music.nextT < AC.currentTime + 0.14) {
    const stepLen = 60 / music.bpm / 4;
    const swing = music.step % 2 ? stepLen * (music.intensity === 0 ? 0.18 : 0.1) : 0;
    if (music.intensity === 3) playBossStep(music.step, music.nextT + swing * 0.3, stepLen);
    else playStep(music.step, music.nextT + swing, stepLen);
    music.nextT += stepLen;
    music.step++;
    if (music.step >= 16) {
      music.step = 0;
      music.bar++;
      if (music.bar % 2 === 0) music.riff = chance(0.6) ? music.riff : Math.floor(Math.random() * RIFFS.length);
      if (music.intensity !== music.want) { music.intensity = music.want; music.bpm = BPM[music.intensity]; }
      if (music.intensity === 3 && music.wantBoss) {
        music.bossKind = music.wantBoss.kind;
        music.bossPhase = music.wantBoss.phase;
        music.bpm = BPM[3] + 4 * music.bossPhase; // the pulse quickens as the fight turns
      }
    }
  }
}
