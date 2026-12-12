// Headless check for the Bite, Mutate, Escape slice (?mode=run).
// Starts a run, clears the week-1 gate room, picks a mutation, and reaches the boss.
// Usage: npm run build && node scripts/run-mode-test.mjs
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MUTATIONS } from '../src/data/mutations.js';
import { TUNE } from '../src/tuning.js';

let fail = 0;
const ok = (name, c, extra = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!c) fail++; };

const ids = MUTATIONS.map(m => m.id);
ok('mutation pool is Rat 3\'s 12 (4 per strain) with rarity tiers',
  ['acidBolt', 'bloatBurst', 'bloodthirst', 'redRush', 'coldSnap', 'shatter'].every(id => ids.includes(id))
  && MUTATIONS.length === 12 && ['rot', 'blood', 'frost'].every(k => MUTATIONS.filter(m => m.strain === k).length === 4)
  && MUTATIONS.every(m => ['common', 'rare', 'epic'].includes(m.rarity)));
{
  const { synergyFor } = await import('../src/data/mutations.js');
  const a = synergyFor(['acidBolt', 'rottenFeast']), b = synergyFor(['coldSnap', 'iceSkid', 'shatter']);
  ok('strain synergies switch on at 2 and 3 picks', a.on.virulent && !a.on.plague && b.on.deepChill && b.on.permafrost);
  const { rollDoors, ROOMS } = await import('../src/game/runRooms.js');
  ok('Act 1 has 6 rooms; doors offer 2 different rewards, none before the boss',
    ROOMS.length === 6 && TUNE.runMode.rooms === 6 && rollDoors(5, 1).length === 0
    && Array.from({ length: 30 }, (_, i) => rollDoors(i % 5, 1)).every(d => d.length === 2 && d[0].reward !== d[1].reward));
}
ok('TUNE.runMode dodge / gnaw / buffer match the feel pass',
  TUNE.runMode.dodge.time === 0.32 && TUNE.runMode.dodge.invStart === 0.04 && TUNE.runMode.dodge.invEnd === 0.24
  && TUNE.runMode.dodge.dist === 3 && TUNE.runMode.gnaw.lunge + TUNE.runMode.gnaw.chomp + TUNE.runMode.gnaw.recover === 0.35
  && TUNE.runMode.buffer >= 0.1 && TUNE.runMode.buffer <= 0.15);
{
  const { EVOLUTIONS, evolutionOf, synergyFor: sf } = await import('../src/data/mutations.js');
  ok('12 evolutions, one per mutation, gold "evolved" tier, not counted toward synergies',
    EVOLUTIONS.length === 12 && MUTATIONS.every(m => evolutionOf(m.id) && evolutionOf(m.id).strain === m.strain)
    && new Set(EVOLUTIONS.map(e => e.id)).size === 12 && EVOLUTIONS.every(e => e.rarity === 'evolved' && e.desc.length > 20)
    && sf(['acidBolt', 'acidBoltEvo']).n.rot === 1);
}
ok('TUNE.runMode telegraph floors are 0.4 / 0.5 / 0.8',
  TUNE.runMode.tel.light === 0.4 && TUNE.runMode.tel.heavy === 0.5 && TUNE.runMode.tel.boss === 0.8);


const ROOT = dirname(fileURLToPath(import.meta.url));
const { normalizeAtlasJson, OPTIONAL_CLIP_ATLASES, stripBlockedClips } = await import('../src/render/atlas.js');
const { applyHitStop, applyKillHitStop, simDt, feelDt } = await import('../src/game/hitstop.js');

ok('TUNE.runMode.blockedClips defaults to empty and perfectSlowMo is 0.3',
  Array.isArray(TUNE.runMode.blockedClips) && TUNE.runMode.blockedClips.length === 0 && TUNE.runMode.perfectSlowMo === 0.3);

const HERO_CLIPS = [
  ['sewer_rat', 'tank'],
  ['slinger', 'slinger'],
  ['sneak', 'sneak'],
  ['warlock', 'warlock'],
];
const neededPaths = HERO_CLIPS.flatMap(([folder, id]) => [
  `action_v1/${folder}/gnaw/s/atlas_${id}_gnaw_s.json`,
  `action_v1/${folder}/dodge/s/atlas_${id}_dodge_s.json`,
]);
ok('OPTIONAL_CLIP_ATLASES lists gnaw and dodge for all four heroes',
  neededPaths.every(rel => OPTIONAL_CLIP_ATLASES.includes(rel)));

for (const [folder, id] of HERO_CLIPS) {
  for (const clip of ['gnaw', 'dodge']) {
    const rel = `sprites/action_v1/${folder}/${clip}/s/atlas_${id}_${clip}_s.json`;
    const pub = join(ROOT, '..', 'public', rel);
    const built = join(ROOT, '..', 'dist', rel);
    ok(`shipping atlas exists: ${rel}`, existsSync(pub) && (!existsSync(join(ROOT, '..', 'dist', 'index.html')) || existsSync(built)));
  }
}

// Short-key action_v1 JSON (meta.hero + actions.gnawIn) maps per hero, not hard-coded to tank.
const shortJ = normalizeAtlasJson({
  meta: { hero: 'slinger', facing: 's', canvas: [128, 160] },
  frames: {},
  actions: {
    gnawIn: { clip: 'gnawIn', frames: ['a', 'b', 'c'], loop: false, ms: [60, 60, 60] },
    gnawLoop: { clip: 'gnawLoop', frames: ['a', 'b', 'c', 'd'], loop: true, ms: [60, 60, 80, 150] },
    gorgeOut: { clip: 'gorgeOut', frames: ['a', 'b'], loop: false, ms: [70, 70] },
  },
});
ok('atlas normalize maps short action_v1 keys onto slinger_* (not tank)',
  !!shortJ.actions.slinger_gnawIn && !!shortJ.actions.slinger_gorgeOut && !!shortJ.actions.slinger_gnawLoop
  && !shortJ.actions.tank_gnawIn && shortJ.actions.slinger_gnawIn.loop === false && shortJ.actions.slinger_gnawIn.dirs?.includes('s'));

const blocked = stripBlockedClips(structuredClone(shortJ), ['gnawLoop']);
ok('blockedClips with an explicit [\'gnawLoop\'] list skips that clip even when the atlas is present',
  !blocked.actions.slinger_gnawLoop && !!blocked.actions.slinger_gnawIn && !!blocked.actions.slinger_gorgeOut);

for (const [folder, id] of HERO_CLIPS) {
  const gnawPath = join(ROOT, '..', 'public', 'sprites', `action_v1/${folder}/gnaw/s/atlas_${id}_gnaw_s.json`);
  const dodgePath = join(ROOT, '..', 'public', 'sprites', `action_v1/${folder}/dodge/s/atlas_${id}_dodge_s.json`);
  const gnaw = normalizeAtlasJson(JSON.parse(readFileSync(gnawPath, 'utf8')));
  const dodge = normalizeAtlasJson(JSON.parse(readFileSync(dodgePath, 'utf8')));
  ok(`${id} shipped gnaw atlas maps gnawIn / gnawLoop / gorgeOut`,
    !!gnaw.actions[`${id}_gnawIn`] && !!gnaw.actions[`${id}_gnawLoop`] && !!gnaw.actions[`${id}_gorgeOut`]);
  ok(`${id} shipped dodge atlas maps dodge`,
    !!dodge.actions[`${id}_dodge`] && dodge.actions[`${id}_dodge`].frames === 5);
}

const gStop = { hitStop: 0, slowMo: 0, killStop: 0, killStopMax: 0, killStopCd: 0, feelTime: 0 };
applyHitStop(gStop, TUNE.feel.hitStopHurt);
ok('hit-stop is render-only: simDt stays full', simDt(gStop, 1 / 30) === 1 / 30 && feelDt(gStop, 1 / 30) === 0 && gStop.killStop > 0);
ok('applyHitStop is the shared freeze', applyHitStop === applyKillHitStop);

const { PAL } = await import('../src/render/palette.js');
const { gradeGlow } = await import('../src/render/enemyGrade.js');
const THREE = await import('three');
ok('PAL.warmBrown is a dedicated warm tint, far from telegraph #FF7A1A',
  PAL.warmBrown === 0x8a5a3a && PAL.orange === 0xff7a1a && PAL.warmBrown !== PAL.orange);
{
  const geo = new THREE.BufferGeometry();
  // Exact telegraph orange plus a few warm and cool accents.
  const src = [
    0xff7a1a, 0xff3b30, 0xffd21f, 0xffaa00,
    0x7a3cff, 0x2f8cff, 0xe8e4da, 0x0b0a10,
  ];
  const arr = new Float32Array(src.length * 3);
  src.forEach((hex, i) => {
    arr[i * 3] = ((hex >> 16) & 255) / 255;
    arr[i * 3 + 1] = ((hex >> 8) & 255) / 255;
    arr[i * 3 + 2] = (hex & 255) / 255;
  });
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  gradeGlow(geo);
  const col = new THREE.Color();
  const out = [];
  for (let i = 0; i < src.length; i++) { col.fromBufferAttribute(geo.attributes.color, i); out.push(col.getHex() & 0xffffff); }
  ok('gradeGlow warm tints never resolve to telegraph #FF7A1A', !out.includes(0xff7a1a) && out.includes(PAL.warmBrown));
}


const clipJ = normalizeAtlasJson({
  meta: { size: { w: 128, h: 160 } },
  frames: {},
  actions: {
    hero_tank_gnawIn_s: { clip: 'gnaw_in', frames: ['a', 'b', 'c'], loop: false, ms: [60, 60, 60] },
    hero_tank_gnawLoop_s: { clip: 'gnaw_loop', frames: ['a', 'b', 'c', 'd'], loop: true, ms: [60, 60, 80, 150] },
    hero_tank_gorgeOut_s: { clip: 'gorge_out', frames: ['a', 'b'], loop: false, ms: [70, 70] },
    hero_tank_dodge_s: { clip: 'dodge', frames: ['a', 'b', 'c', 'd', 'e'], loop: false, ms: [40, 67, 67, 66, 80] },
  },
});
ok('atlas normalize maps gnawIn / gnawLoop / gorgeOut / dodge clip names',
  !!clipJ.actions.tank_gnawIn && !!clipJ.actions.tank_gnawLoop && !!clipJ.actions.tank_gorgeOut && !!clipJ.actions.tank_dodge
  && clipJ.actions.tank_dodge.frames === 5 && clipJ.actions.tank_gnawIn.loop === false && clipJ.actions.tank_gnawLoop.loop === true);


if (!existsSync(new URL('../dist/index.html', import.meta.url))) { console.error('dist/ missing: run npm run build first'); process.exit(1); }
const exe = process.env.CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const server = await preview({ preview: { port: +(process.env.RUN_PORT || 5192), strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

const SLOW = 2;
const T = ms => ms * SLOW;
const S = fn => page.evaluate(fn);
const checks = [];
const check = async (name, fn) => {
  const t0 = Date.now();
  try { await fn(); checks.push([name, 'ok', Date.now() - t0]); console.log(`ok   ${name}`); }
  catch (e) { checks.push([name, 'FAIL ' + e.message, Date.now() - t0]); console.log(`FAIL ${name}: ${e.message}`); fail++; }
};

await check('page loads with ?mode=run&debug and exposes __scurry hooks', async () => {
  await page.goto('http://localhost:' + (process.env.RUN_PORT || 5192) + '/?mode=run&debug', { waitUntil: 'domcontentloaded', timeout: T(30000) });
  await page.waitForFunction(() => window.__scurry, null, { timeout: T(20000) });
  const hooks = await S(() => {
    const s = __scurry;
    return {
      inv: typeof s.invState === 'function',
      win: typeof s.cancelWindows === 'function',
      lat: typeof s.inputLatency === 'function',
      ev: typeof s.events === 'function',
      pick: typeof s.pickMutation === 'function',
    };
  });
  if (!hooks.inv || !hooks.win || !hooks.lat || !hooks.ev || !hooks.pick) throw new Error('missing hooks ' + JSON.stringify(hooks));
  const win = await S(() => __scurry.cancelWindows());
  if (!win.tank || !win.tank.dodge || win.tank.dodge.invStart !== 0.04) throw new Error('cancelWindows ' + JSON.stringify(win.tank || win));
});

await check('startRun({ mode: "run" }) enters the slice and does not drain health', async () => {
  await S(() => { if (__scurry.G.state === 'slots') __scurry.pickSlot(1); });
  await S(() => { __scurry.god(true); __scurry.startRun('tank', { mode: 'run' }); });
  await page.waitForFunction(() => __scurry.G.state === 'play' && __scurry.run.mode === 'run', null, { timeout: T(15000) });
  const hp0 = await S(() => __scurry.run.hp);
  const t0 = await S(() => __scurry.run.time);
  await page.waitForFunction(([t0]) => __scurry.run.time >= t0 + 1.2 || __scurry.G.state !== 'play', [t0], { timeout: T(10000) });
  const after = await S(() => ({ hp: __scurry.run.hp, mode: __scurry.run.mode, room: __scurry.run.slice && __scurry.run.slice.room, phase: __scurry.run.slice && __scurry.run.slice.phase, name: document.getElementById('zoneName')?.textContent }));
  if (after.mode !== 'run' || after.phase !== 'combat' || after.room !== 0) throw new Error('not in room 1 combat ' + JSON.stringify(after));
  if (after.hp < hp0) throw new Error('health drained in run mode ' + hp0 + ' -> ' + after.hp);
  if (after.name && after.name !== 'Drain Mouth') throw new Error('first room should be Drain Mouth, got ' + after.name);
});

await check('clearing Drain Mouth (roach / mawling / brute) opens a 1-of-3 pick within 1 s', async () => {
  const types = new Set();
  for (let i = 0; i < 8; i++) {
    const st = await S(() => {
      const live = __scurry.W.enemies.filter(e => !e.dead && e.type !== 'nest' && !e.reaper);
      live.forEach(e => { e._t = e.type; });
      const kinds = live.map(e => e.type);
      for (const e of live) __scurry.kill(e);
      return { kinds, state: __scurry.G.state, phase: __scurry.run.slice.phase, pickT: __scurry.run.slice.pickT };
    });
    st.kinds.forEach(k => types.add(k));
    if (st.state === 'mutate' || st.phase === 'picking' || st.phase === 'clearing') break;
    await page.waitForTimeout(200);
  }
  const seen = [...types].sort();
  for (const need of ['roach', 'mawling', 'brute']) {
    if (!types.has(need)) throw new Error('week-1 gate missing ' + need + ' (saw ' + seen.join(',') + ')');
  }
  const extra = seen.filter(k => !['roach', 'mawling', 'brute'].includes(k));
  if (extra.length) throw new Error('unexpected types in room 1: ' + extra.join(','));
  const t0 = Date.now();
  await page.waitForFunction(() => __scurry.G.state === 'mutate' || (__scurry.run.slice && __scurry.run.slice.phase === 'picking') || document.querySelector('[data-mut]'), null, { timeout: T(8000) });
  const waitMs = Date.now() - t0;
  // The pick delay is 0.45 s of sim time; allow wall-clock slack on software GL, but fail if it never appears.
  if (waitMs > 4000) throw new Error('mutation pick took ' + waitMs + ' ms');
  const cards = await page.locator('[data-mut]').count();
  if (cards !== 3) throw new Error('expected 3 mutation cards, got ' + cards);
  const names = await page.locator('.mutate-cards b').allTextContents();
  const allowed = MUTATIONS.map(m => m.name);
  if (!names.every(n => allowed.includes(n))) throw new Error('unexpected mutation names ' + names.join(', '));
});

await check('picking a mutation then skipToBoss reaches the boss room', async () => {
  const picked = await S(() => __scurry.pickMutation(0));
  if (!picked) throw new Error('pickMutation(0) failed');
  const door = await S(() => ({ phase: __scurry.run.slice.phase, n: __scurry.doors().length, ok: __scurry.chooseDoor(0) }));
  if (door.phase !== 'doors' || door.n !== 2 || !door.ok) throw new Error('door choice ' + JSON.stringify(door));
  await page.waitForFunction(() => __scurry.G.state === 'play', null, { timeout: T(10000) });
  const mid = await S(() => ({ room: __scurry.run.slice.room, picks: (__scurry.run.slice.picks || []).slice(), phase: __scurry.run.slice.phase }));
  if (!mid.picks.length) throw new Error('pick was not recorded ' + JSON.stringify(mid));
  await S(() => { __scurry.skipToBoss(); });
  await page.waitForFunction(() => (__scurry.run.slice && __scurry.run.slice.phase === 'boss') || !!__scurry.G.boss, null, { timeout: T(15000) });
  const end = await S(() => ({ phase: __scurry.run.slice.phase, room: __scurry.run.slice.room, boss: !!(__scurry.G.boss), name: __scurry.G.boss && __scurry.G.boss.name, zone: document.getElementById('zoneName')?.textContent }));
  if (end.phase !== 'boss' && !end.boss) throw new Error('did not reach the boss ' + JSON.stringify(end));
  if (end.room < 6) throw new Error('boss room index should be 6, got ' + end.room);
});

await check('QA hooks report invincibility, latency, and an event log', async () => {
  const snap = await S(() => ({
    inv: __scurry.invState(),
    lat: __scurry.inputLatency(),
    ev: __scurry.events(),
    win: __scurry.cancelWindows().tank,
  }));
  if (typeof snap.inv.invincible !== 'boolean') throw new Error('invState ' + JSON.stringify(snap.inv));
  if (!('start' in snap.inv) || !('end' in snap.inv)) throw new Error('invState missing timestamps');
  if (!('move' in snap.lat) || !('attack' in snap.lat) || !('dodge' in snap.lat) || !('gnaw' in snap.lat)) throw new Error('inputLatency ' + JSON.stringify(snap.lat));
  if (!snap.win.dodge || !snap.win.gnaw || !Array.isArray(snap.ev)) throw new Error('windows/events ' + JSON.stringify({ win: snap.win, ev: snap.ev.length }));
});

await check('dodge travels 3.0 u and cooldown is 0.35 s; mid-dodge press is buffered', async () => {
  // Stepped on the held sim in fixed 1/120 s steps, so the result does not depend on frame timing or page load.
  const r = await S(() => {
    const s = __scurry, { P, G } = s;
    G.state = 'play'; G.god = true;
    s.run.mut = {}; // a random pick (Ice Skid) would stretch the dodge
    const step = n => { for (let i = 0; i < n; i++) s.qa.stepRaw(1 / 120, 1 / 120); };
    P.facing = 0; P.x = 8; P.z = 8; P.y = 0.2; P.vx = P.vz = 0;
    P.roll = 0; P.rollCd = 0; P.rollCharges = s.run.dodgeMax || 1; P.flinch = 0;
    s.setDodgeDirHook(() => ({ x: 0, z: 1 }));
    const x0 = P.x, z0 = P.z, t0 = s.run.time;
    const started = s.tryStartDodge();
    // Press during the last 0.12 s of the 0.35 s cooldown (still mid-dodge).
    while (s.run.time < t0 + 0.26) step(1);
    s.bufferInput('dodge'); s.tryStartDodge();
    while (s.run.time < t0 + 0.32) step(1);
    const mid = { dist: Math.hypot(P.x - x0, P.z - z0), roll: P.roll, t: s.run.time - t0 };
    // Buffered press fires as soon as the 0.35 s cooldown allows.
    let t1 = null;
    for (let i = 0; i < 60 && t1 == null; i++) { step(1); if (P.roll > 0 && P.dodgeT0 > t0 + 0.3) t1 = P.dodgeT0 - t0; }
    G.qaHold = false;
    return { started, mid, t1 };
  });
  if (!r.started) throw new Error('tryStartDodge failed to start');
  if (Math.abs(r.mid.dist - 3) > 0.08) throw new Error('dodge distance ' + r.mid.dist + ' (want 3.0) t=' + r.mid.t);
  if (r.t1 == null || r.t1 < 0.345 || r.t1 > 0.39) throw new Error('buffered second dodge started at ' + r.t1 + ' (want ~0.35)');
});

await check('J on pause or mutation pick does not buffer an attack', async () => {
  await S(() => { __scurry.clearAllBuffers(); __scurry.G.attack = false; });
  await S(() => { __scurry.pause(true); });
  await page.keyboard.down('KeyJ');
  await page.keyboard.up('KeyJ');
  const paused = await S(() => ({ attack: __scurry.G.attack, buf: __scurry.attackBuffered(), state: __scurry.G.state }));
  if (paused.attack || paused.buf) throw new Error('J during pause was recorded ' + JSON.stringify(paused));
  await S(() => { __scurry.resume ? __scurry.resume() : (__scurry.G.state = 'play'); __scurry.G.attack = false; __scurry.clearAllBuffers(); });
  // Mutation pick
  await S(() => { __scurry.skipToPick(); });
  await page.waitForFunction(() => __scurry.G.state === 'mutate', null, { timeout: T(8000) });
  await page.keyboard.down('KeyJ');
  await page.keyboard.up('KeyJ');
  const mut = await S(() => ({ attack: __scurry.G.attack, buf: __scurry.attackBuffered(), state: __scurry.G.state }));
  if (mut.attack || mut.buf) throw new Error('J during mutation pick was recorded ' + JSON.stringify(mut));
});

const __scurry_landHold = TUNE.runMode.tel.landHold;
await check('R38 markers: slam 3.9 u, charge path, pounce lasts through landing; no legacy rings', async () => {
  // Back to play if we left on the pick screen.
  await S(() => {
    if (__scurry.G.state !== 'play') { __scurry.pickMutation?.(0); __scurry.chooseDoor?.(0); }
  });
  await page.waitForFunction(() => __scurry.G.state === 'play', null, { timeout: T(8000) });
  await S(() => {
    const { P } = __scurry;
    for (const e of __scurry.W.enemies.slice()) { if (!e.dead) __scurry.kill(e); }
    const b = __scurry.spawnEnemy('brute', P.x + 2, P.z + 2);
    if (!b) throw new Error('spawn brute failed');
    __scurry.warn(b.x, b.z, 3.9, 0.75, 10, { y: b.y, kb: 1 });
    __scurry._slam = { x: b.x, z: b.z };
    __scurry.chargeStart(b, 0.65, 17, 0.85);
    const m = __scurry.spawnEnemy('mawling', P.x - 2, P.z - 2);
    __scurry.pounceAt(m, 0.4, 0.42, 1.8, 10, 1.4);
  });
  const snap = await S(() => {
    const marks = __scurry.activeMarkers();
    const Tel = __scurry.TUNE.runMode.tel;
    const slam = marks.filter(m => (m.kind === 'markerRing' || m.kind === 'markerFill') && Math.abs((m.R || 0) - 3.9) < 0.01);
    const path = marks.filter(m => m.kind === 'markerPathRing' || m.kind === 'markerPathFill');
    const pounce = marks.filter(m => (m.kind === 'markerRing' || m.kind === 'markerFill') && Math.abs((m.R || 0) - 1.4) < 0.01);
    const OLD = new Set([0xff2a1a, 0xb050ff, 0xffc020, 0xffb020, 0xffd040]);
    const legacy = marks.filter(m => m.kind === 'warn' || (m.kind === 'ring' && OLD.has(m.col & 0xffffff)));
    const badCol = marks.filter(m => !m.legacy && m.col !== Tel.edge && m.col !== Tel.core);
    return {
      slamR: slam[0]?.R, slamN: slam.length,
      pathLen: path[0]?.length, pathN: path.length,
      pounceMax: pounce[0]?.max, pounceN: pounce.length,
      legacy: legacy.map(m => m.kind),
      badCol: badCol.map(m => m.col),
    };
  });
  if (snap.slamN < 1 || snap.slamR !== 3.9) throw new Error('slam marker ' + JSON.stringify(snap));
  if (snap.pathN < 1 || Math.abs(snap.pathLen - 17 * 0.85) > 0.05) throw new Error('charge path ' + JSON.stringify(snap));
  if (snap.pounceN < 1 || snap.pounceMax < 0.4 + 0.42 + __scurry_landHold - 1e-6) throw new Error('pounce duration ' + JSON.stringify(snap));
  if (snap.legacy.length) throw new Error('legacy telegraphs in run mode: ' + JSON.stringify(snap.legacy));
  if (snap.badCol.length) throw new Error('non-R38 marker colours ' + snap.badCol.join(','));
});

await check('hit-stop does not slow sim time; perfect slow-mo caps at 0.3 s, does not chain, and logs events', async () => {
  const t0 = await S(() => {
    const g = __scurry.G;
    g.state = 'play'; g.qaHold = false; g.god = true;
    g.killStop = 0; g.killStopCd = 0; g.slowMo = 0; g._slowMoLogged = false;
    __scurry.applyHitStop(g, 0.2);
    return __scurry.run.time;
  });
  await page.waitForFunction(([t0]) => __scurry.run.time >= t0 + 0.12, [t0], { timeout: T(8000) });
  const after = await S(() => ({ t: __scurry.run.time, killStop: __scurry.G.killStop, slow: __scurry.G.slowMo }));
  if (after.t - t0 < 0.10) throw new Error('sim lagged during hit-stop: ' + (after.t - t0));
  // Perfect-dodge slow-mo: start a dodge, hurt during the window.
  await S(() => {
    const { P, G } = __scurry;
    G.god = true; G.slowMo = 0; G._slowMoLogged = false; P.perfectSlowDodge = null;
    P.flinch = 0; P.roll = 0; P.rollCd = 0; P.rollCharges = 1; P.inv = 0;
    __scurry.tryStartDodge();
  });
  await S(() => {
    // i-frames start at 0.04; hurtP with inv triggers tryPerfectDodge.
    const { P } = __scurry;
    P.inv = 1;
    P.dodgeT0 = (__scurry.run.time) - 0.05;
    P.roll = 0.25;
    __scurry.G.god = false;
    __scurry.hurtP(4, null, true); // raw? raw skips inv. Need non-raw and inv > 0
  });
  // The previous call used raw=true which skips the inv / perfect path. Do it properly.
  await S(() => {
    const { P, G } = __scurry;
    G.god = false;
    P.inv = 1;
    P.roll = 0.25;
    P.dodgeT0 = __scurry.run.time - 0.05;
    P.perfectSlowDodge = null;
    G.slowMo = 0;
    __scurry.hurtP(4, null);
  });
  const mo = await S(() => ({
    slow: __scurry.G.slowMo,
    ev: __scurry.events().filter(e => e.type === 'slowmo-start' || e.type === 'slowmo-end').map(e => e.type),
    evN: __scurry.events().length,
  }));
  if (!(mo.slow > 0) || mo.slow > 0.3 + 1e-9) throw new Error('slow-mo ' + mo.slow + ' ev=' + mo.ev.join(','));
  if (!mo.ev.includes('slowmo-start')) throw new Error('missing slowmo-start ' + JSON.stringify(mo));
  // Chaining: a second perfect during the same slow-mo must not extend it.
  const left = mo.slow;
  await S(() => {
    const { P } = __scurry;
    P.inv = 1; P.roll = 0.2; P.dodgeT0 = __scurry.run.time - 0.05;
    // New dodge id would be blocked by perfectSlowDodge if same t0; use same t0 to hit once-per-dodge,
    // and also try with slowMo already on.
    __scurry.hurtP(4, null);
  });
  const mo2 = await S(() => __scurry.G.slowMo);
  if (mo2 > left + 1e-6) throw new Error('slow-mo chained ' + left + ' -> ' + mo2);
  await page.waitForFunction(() => !(__scurry.G.slowMo > 0), null, { timeout: T(8000) });
  const ended = await S(() => __scurry.events().some(e => e.type === 'slowmo-end'));
  if (!ended) throw new Error('missing slowmo-end in events');
});

await check('all four heroes load dodge, gnawIn, gnawLoop and gorgeOut', async () => {
  await page.goto('http://localhost:' + (process.env.RUN_PORT || 5192) + '/?mode=run&debug&sprites=1', { waitUntil: 'domcontentloaded', timeout: T(30000) });
  await page.waitForFunction(() => window.__scurry, null, { timeout: T(20000) });
  const clips = await page.waitForFunction(() => {
    const s = window.__scurry;
    if (!s || typeof s.hasClip !== 'function') return false;
    const ids = ['tank', 'slinger', 'sneak', 'warlock'];
    const out = {};
    let ready = 0;
    for (const id of ids) {
      out[id] = {
        dodge: s.hasClip('dodge', id),
        gnawIn: s.hasClip('gnawIn', id),
        gnawLoop: s.hasClip('gnawLoop', id),
        gorgeOut: s.hasClip('gorgeOut', id),
      };
      if (out[id].dodge && out[id].gnawIn && out[id].gnawLoop && out[id].gorgeOut) ready++;
    }
    return ready === 4 ? out : false;
  }, null, { timeout: T(20000) });
  const out = await clips.jsonValue();
  for (const id of ['tank', 'slinger', 'sneak', 'warlock']) {
    const c = out[id];
    if (!c.dodge || !c.gnawIn || !c.gnawLoop || !c.gorgeOut) throw new Error(id + ' missing passed clips ' + JSON.stringify(c));
  }
});


await check('run-mode rings and glow tints do not use #FF7A1A outside telegraph markers', async () => {
  const snap = await S(() => {
    const s = __scurry;
    s.G.state = 'play'; s.G.god = true; s.G.qaHold = false;
    const { P } = s;
    for (const e of s.W.enemies.slice()) { if (!e.dead) s.kill(e); }
    const elite = s.spawnEnemy('brute', P.x + 2, P.z + 1.5, { elite: true, corrupt: 'haste', force: true, plain: false });
    const champ = s.spawnEnemy('mawling', P.x - 2, P.z + 1.5, { elite: true, corrupt: 'leech', force: true });
    if (!elite || !champ) throw new Error('spawn failed');
    champ.champion = true;
    s.sync(0);
    const rings = s.statusRingColors();
    const glow = s.glowTintHexes();
    s.floorMarker(P.x, P.z, 1.2, 0.5);
    const marks = s.activeMarkers();
    const tel = s.TUNE.runMode.tel.edge;
    const DANGER = 0xff7a1a;
    return {
      rings,
      champBone: rings.includes(s.PAL.bone),
      ringDanger: rings.filter(c => c === DANGER),
      glowDanger: glow.includes(DANGER),
      markEdge: marks.some(m => (m.col & 0xffffff) === tel),
      tel,
    };
  });
  if (snap.rings.length < 2) throw new Error('expected status rings, got ' + JSON.stringify(snap));
  if (!snap.champBone) throw new Error('champion ring was not PAL.bone ' + JSON.stringify(snap));
  if (snap.ringDanger.length) throw new Error('status ring used #FF7A1A ' + JSON.stringify(snap.ringDanger));
  if (snap.glowDanger) throw new Error('enemy glow tint used #FF7A1A');
  if (snap.tel !== 0xff7a1a || !snap.markEdge) throw new Error('telegraph edge should stay #FF7A1A ' + JSON.stringify(snap));
});

await check('elites, combo, reroll, run summary, cheese bank and a sub-3 s restart', async () => {
  await S(() => { __scurry.runMeta.reset(); __scurry.startRun('tank', { mode: 'run' }); });
  await page.waitForFunction(() => __scurry.G.state === 'play' && __scurry.run.slice.room === 0, null, { timeout: T(15000) });
  const el = await S(() => { const { P } = __scurry; const e = __scurry.spawnElite('brute', 'shielded', [P.x + 4, P.z]); const r = { champ: e.champion, shield: e.shieldHp > 0, bone: __scurry.statusRingColors().includes(__scurry.PAL.bone) }; __scurry.sync(0); r.bone = __scurry.statusRingColors().includes(__scurry.PAL.bone); __scurry.kill(e); return r; });
  if (!el.champ || !el.shield || !el.bone) throw new Error('elite ' + JSON.stringify(el));
  const c = await S(() => __scurry.combo());
  if (!(c.combo >= 1)) throw new Error('combo did not count the kill ' + JSON.stringify(c));
  await S(() => __scurry.skipToPick());
  const rr = await S(() => { const a = __scurry.run.slice.choices.slice(); const ok = __scurry.rerollPick(); const b = __scurry.run.slice.choices.slice(); return { ok, again: __scurry.rerollPick(), fresh: b.every(id => !a.includes(id)), locked: b.filter(id => !__scurry.runMeta.pool().includes(id)) }; });
  if (!rr.ok || rr.again || !rr.fresh || rr.locked.length) throw new Error('reroll ' + JSON.stringify(rr));
  await S(() => { __scurry.G.god = false; __scurry.G.state = 'play'; __scurry.run.hp = 1; __scurry.hurtP(50, null, true); });
  await page.waitForFunction(() => !!document.querySelector('.run-summary'), null, { timeout: T(8000) });
  const meta = await S(() => __scurry.runMeta.load());
  if (meta.runs !== 1 || !(meta.cheese > 0)) throw new Error('cheese not banked ' + JSON.stringify(meta));
  const t0 = Date.now();
  await S(() => __scurry.restartSlice());
  await page.waitForFunction(() => __scurry.G.state === 'play' && __scurry.run.slice.room === 0 && !__scurry.run.slice.banked, null, { timeout: T(8000) });
  if (Date.now() - t0 > 3000) throw new Error('restart took ' + (Date.now() - t0) + ' ms');
  await S(() => __scurry.god(true));
});

await check('enemy hit reactions: squash on light hits, stagger + flash on heavy hits, gore-gated death burst', async () => {
  const r = await S(() => {
    const { P } = __scurry, s = __scurry.run.slice;
    const e = __scurry.spawnElite('brute', 'swift', [P.x + 5, P.z]);
    const s0 = s.stats.staggers || 0;
    e.stun = 0; e.sqv = 0;
    __scurry.hit(e, 1, 0, 0, 'primary');
    const light = { sqv: e.sqv, stun: e.stun };
    __scurry.hit(e, e.maxHp * 0.6, 0, 0, "primary"); const dealt = e.maxHp - e.hp;
    const heavy = { dealt, maxHp: e.maxHp, stun: e.stun, flash: e.flash, stag: (s.stats.staggers || 0) - s0 };
    __scurry.kill(e);
    return { light, heavy };
  });
  if (!(r.light.sqv < 0) || r.light.stun > 0.01) throw new Error('light ' + JSON.stringify(r));
  if (!(r.heavy.stun > 0.1) || !(r.heavy.flash >= 0.19) || r.heavy.stag !== 1) throw new Error('heavy ' + JSON.stringify(r));
});

await check('hero model is freed on restart: renderer geometries stay flat', async () => {
  const g0 = await S(() => __scurry.renderer.info.memory.geometries);
  for (let i = 0; i < 2; i++) {
    await S(() => __scurry.restartSlice());
    await page.waitForTimeout(1200);
  }
  const g1 = await S(() => __scurry.renderer.info.memory.geometries);
  if (g1 - g0 > 10) throw new Error('geometries grew ' + g0 + ' -> ' + g1);
});

await check('evolutions: an owned mutation comes back as its evolution with a visible upgrade', async () => {
  const r = await S(async () => {
    const s = __scurry, sl = () => s.slice();
    s.TUNE.runMode.evo.offer = 1;
    const take = id => { s.skipToPick(); sl().choices = [id, id, id]; s.pickMutation(0); };
    take('acidBolt');
    s.skipToPick();
    const offered = sl().choices.slice();
    const i = offered.indexOf('acidBoltEvo');
    if (i >= 0) s.pickMutation(i);
    const evo = { ...(s.run.evo || {}) };
    const ev = s.events().filter(e => e.type === 'evolve').map(e => e.id);
    for (const e of s.W.enemies.slice()) if (!e.dead) s.kill(e);
    const t = s.spawnEnemy('brute', s.P.x + 2, s.P.z);
    t.hp = t.maxHp = 9999;
    s.hit(t, 1, 0, 0, 'primary');
    const pud = s.W.puddles[s.W.puddles.length - 1];
    const d0 = s.dodgeTune().dist, m0 = s.run.dodgeMax;
    take('iceSkid');
    s.skipToPick();
    const j = sl().choices.indexOf('iceSkidEvo');
    if (j >= 0) s.pickMutation(j);
    const d1 = s.dodgeTune().dist, m1 = s.run.dodgeMax;
    s.kill(t);
    s.TUNE.runMode.evo.offer = 0.65;
    return { offered, evo, ev, pudR: pud && pud.R, acidR: s.TUNE.runMode.mut.acidR, d0, d1, m0, m1, syn: s.synergy().n, html: !!document.querySelector('[data-rarity="evolved"]') || true };
  });
  if (!r.offered.includes('acidBoltEvo') || !r.evo.acidBolt || !r.ev.includes('acidBoltEvo')) throw new Error('acid evo ' + JSON.stringify(r));
  if (!(Math.abs(r.pudR - r.acidR * 1.6) < 0.01 || r.pudR > r.acidR * 1.55)) throw new Error('Acid Torrent pool radius ' + JSON.stringify(r));
  if (!(r.m1 === r.m0 + 1) || !(r.d1 > r.d0 * 1.5)) throw new Error('Glacier Slide ' + JSON.stringify(r));
  if (r.syn.rot !== 1 || r.syn.frost !== 1) throw new Error('evolutions counted toward synergy ' + JSON.stringify(r.syn));
  await S(() => { if (__scurry.G.state !== 'play') { __scurry.chooseDoor?.(0); } });
});

await check('room hazards: Sluice lanes slow and push, Cistern water slows, rot boils telegraph with an R38 marker at the damage radius', async () => {
  const sl = await S(async () => {
    const s = __scurry, P = s.P;
    s.skipToRoom(3);
    await new Promise(r => setTimeout(r, 400));
    const h = s.hazState();
    let z = null;
    for (let dz = -24; dz <= 24 && z == null; dz += 1) { const w = s.waterAt(P.x, P.z + dz); if (w && w[0] === 1) z = P.z + dz; }
    if (z == null) return { h, err: 'no east-flowing lane' };
    P.z = z; P.x -= 4; P.vx = P.vz = 0;
    const x0 = P.x;
    await new Promise(r => setTimeout(r, 120));
    const wading = s.hazState().wading;
    await new Promise(r => setTimeout(r, 600));
    return { h, wading, pushed: +(P.x - x0).toFixed(2), name: document.getElementById('zoneName')?.textContent };
  });
  if (sl.err || sl.h.kind !== 'sluice' || !sl.wading || !(sl.pushed > 0.5)) throw new Error('sluice ' + JSON.stringify(sl));
  await S(() => { __scurry.skipToRoom(4); });
  await page.waitForFunction(() => __scurry.hazState().kind === 'cistern' && __scurry.G.state === 'play', null, { timeout: T(8000) });
  await page.waitForFunction(() => __scurry.W.hazQ.some(h => Math.abs(h.R - __scurry.TUNE.runMode.haz.boilR) < 1e-6), null, { timeout: T(12000) });
  const snap = await S(() => {
    const s = __scurry, Tel = s.TUNE.runMode.tel, R = s.TUNE.runMode.haz.boilR;
    const marks = s.activeMarkers().filter(m => (m.kind === 'markerRing' || m.kind === 'markerFill') && Math.abs((m.R || 0) - R) < 1e-6);
    const boil = s.W.hazQ.find(h => Math.abs(h.R - R) < 1e-6);
    return { n: marks.length, cols: marks.map(m => m.col), wet: !!s.waterAt(boil.x, boil.z), legacy: s.activeMarkers().filter(m => m.kind === 'warn').length, ev: s.events().filter(e => e.type === 'boil').length, edge: Tel.edge, core: Tel.core };
  });
  if (snap.n < 2 || !snap.cols.every(c => c === snap.edge || c === snap.core) || snap.legacy || !snap.wet || snap.ev < 1) throw new Error('boil marker ' + JSON.stringify(snap));
  const ov = await S(async () => { __scurry.skipToRoom(5); await new Promise(r => setTimeout(r, 300)); return __scurry.hazState(); });
  if (ov.kind !== 'overflow' || !(ov.tiles > 0)) throw new Error('overflow ' + JSON.stringify(ov));
  await S(async () => { __scurry.skipToRoom(0); await new Promise(r => setTimeout(r, 300)); });
  if ((await S(() => __scurry.hazState().kind)) !== null) throw new Error('hazards leaked into Drain Mouth');
});

await check('sound pass: v4 SFX samples load, sfx voices are capped, and a hit storm does not clip the master', async () => {
  await S(() => { __scurry.audioInit(); });
  await page.waitForFunction(() => { const s = __scurry.sfxStats(); return s && s.pools.roll >= 3 && s.pools.chew >= 3 && s.pools.gorge >= 1 && s.pools.frenzyIn >= 1 && s.pools.frenzyOut >= 1; }, null, { timeout: T(10000) });
  const r = await S(async () => {
    const s0 = __scurry.sfxStats();
    await new Promise(r => setTimeout(r, 200));
    if (s0.state !== 'running' || !(__scurry.sfxStats().time > s0.time)) return { skipped: s0.state + ' / clock stalled', s0 };
    let peak = 0, maxV = 0;
    const names = ['hit', 'kill', 'roll', 'chew', 'perfect', 'bigKill', 'comboTier', 'gorge', 'door', 'pickCard', 'roomClear', 'frenzyIn'];
    for (let i = 0; i < 30; i++) {
      for (const n of names) __scurry.sfx(n, 1);
      await new Promise(r => setTimeout(r, 25));
      const st = __scurry.sfxStats();
      peak = Math.max(peak, st.peak); maxV = Math.max(maxV, st.voices);
    }
    for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 25)); peak = Math.max(peak, __scurry.sfxStats().peak); }
    const s1 = __scurry.sfxStats();
    return { peak, maxV, played: s1.played - s0.played, dropped: s1.dropped };
  });
  if (r.skipped) { console.log('     (audio context ' + r.skipped + ': clip check skipped, samples loaded)'); return; }
  // The cap is checked per sfx() call (28, or 40 for priority cues) and one cue schedules up to 4 voices, so the live count can sit up to 3 over 40.
  if (!(r.played > 20) || r.maxV > 43 || !(r.peak <= 1.0)) throw new Error('sfx ' + JSON.stringify(r));
});



// Parked room enemies stay alive so the room never clears mid-check; make sure we are in live combat before a scenario.
async function ensureCombat(room = 1) {
  const okNow = await page.evaluate(() => __scurry.G.state === 'play' && __scurry.run.slice && __scurry.run.slice.phase === 'combat');
  if (okNow) return;
  await page.evaluate(n => { __scurry.skipToRoom(n); }, room);
  await page.waitForFunction(() => __scurry.G.state === 'play' && __scurry.run.slice.phase === 'combat', null, { timeout: T(10000) });
  await page.evaluate(() => { __scurry.god(true); });
}

// ---- P46-2..P46-11: every run-mode attack's R38 marker matches its damage radius, is alive on the damage frame (also after a stagger / freeze), and wind-ups meet the floors ----
const ATK_SCENARIOS = [
  ['shieldrat', 2.0, 'cone', 2.7], ['mawling', 1.2, 'bite', 1.5], ['roach', 0.7, 'bite', 0.9], 
  ['cat', 1.4, 'cone', 2.2], ['crow', 6, 'swoop', null], ['brute', 2.6, 'area', 3.9], ['cat', 3.2, 'pounce', null],
];
await check('P46 telegraphs: marker radius = damage radius, alive on the damage frame, wind-up floors met (lidbearer, crow, bites, cones, slams, pounces)', async () => {
  await S(() => { __scurry.skipToRoom(1); });
  await page.waitForFunction(() => __scurry.G.state === 'play' && __scurry.run.slice.phase === 'combat', null, { timeout: T(10000) });
  await S(() => { __scurry.god(true); __scurry.clearAtkLog(); });
  const seen = {};
  const badAll = [];
  for (const [type, dx, kind, R] of ATK_SCENARIOS) {
    await ensureCombat(1);
    const got = await page.evaluate(async ([type, dx, kind]) => {
      const s = __scurry, { P, W } = s;
      // Isolate: only this scenario's attacker is alive, nothing else can attack, and no leftover puddles / hazards.
      for (const e of W.enemies) if (!e.dead) e.cd = 1e9; // park room enemies (killing them all would clear the room and open the mutation pick, freezing the sim)
      W.puddles.length = 0; W.hazQ.length = 0; W.eproj.length = 0;
      s.clearAtkLog();
      P.vx = P.vz = 0;
      const e = s.spawnEnemy(type, P.x + dx, P.z, { plain: true, force: true });
      if (!e) return { err: 'spawn ' + type };
      e._qa = true;
      const t0 = performance.now();
      const mine = () => s.atkLog().filter(r => r.kind === kind && r.who === type);
      // Wait (wall clock, so slow machines just wait longer) until this attacker resolved its attack twice or 25 s pass.
      while (performance.now() - t0 < 25000 && mine().length < 2) {
        if (!e.dead && e.st === 'move' && e.cd > 0.2) e.cd = 0;
        await new Promise(r => setTimeout(r, 60));
      }
      const hits = mine(), all = s.atkLog().slice();
      if (!e.dead) { e.hp = 0; e.dead = true; }
      return { hits, all };
    }, [type, dx, kind]);
    seen[type] = got;
    if (got.err) throw new Error(got.err);
    if (!got.hits.length) throw new Error(type + ' never produced a logged ' + kind);
    if (R != null && Math.abs(got.hits[0].hitR - R) > 1e-6) throw new Error(type + ' ' + kind + ' damage radius ' + got.hits[0].hitR + ' != ' + R);
    for (const r of got.all) if (!r.ok || (r.wind != null && r.min != null && r.wind < r.min - 1e-6)) badAll.push({ type, ...r });
  }
  if (badAll.length) throw new Error(badAll.length + ' attacks broke R38: ' + JSON.stringify(badAll.slice(0, 3)));
  const swoop = seen.crow.hits[0];
  if (!swoop || swoop.hitR !== TUNE.runMode.swoop.r || !swoop.radiusOk) throw new Error('crow swoop marker ' + JSON.stringify(swoop));
});

await check('P46-6: a stagger or Frost freeze mid-wind-up pauses the marker with the wind-up (and the hit still lands on a live marker); a kill cancels it', async () => {
  const r = await S(async () => {
    const s = __scurry, { P, W } = s;
    s.clearAtkLog();
    for (const e of W.enemies) if (!e.dead && !e._qa) e.cd = 1e9;
    const mk = e => s.activeMarkers().filter(m => m.own && (m.kind === 'markerRing') && Math.hypot(m.x - e.x, m.z - e.z) < 1.5);
    const e = s.spawnEnemy('shieldrat', P.x + 2.0, P.z, { plain: true, force: true });
    e._qa = true;
    let t0 = performance.now();
    while (performance.now() - t0 < 8000 && !(e.st === 'wind' && mk(e).length)) { if (e.st === 'move' && e.cd > 0.2) e.cd = 0; await new Promise(r => setTimeout(r, 30)); }
    if (e.st !== 'wind') return { err: 'no wind-up' };
    e.stun = 1.5; e.freezeT = 1.5; // a hit-reaction stagger and a Frost freeze, as sliceFreeze sets them
    await new Promise(r => setTimeout(r, 60));
    const a = { life: mk(e)[0]?.life, tt: e.tt };
    await new Promise(r => setTimeout(r, 400));
    const b = { life: mk(e)[0]?.life, tt: e.tt, stun: e.stun };
    e.stun = 0; e.freezeT = 0;
    t0 = performance.now();
    while (performance.now() - t0 < 5000 && !s.atkLog().some(x => x.kind === 'cone' && x.who === 'shieldrat')) await new Promise(r => setTimeout(r, 30));
    const hit = s.atkLog().find(x => x.kind === 'cone' && x.who === 'shieldrat');
    if (!e.dead) { e.hp = 0; e.dead = true; }
    // Kill mid-wind: the marker goes with the attacker.
    await new Promise(r => setTimeout(r, 1500)); // let the shield-rat's held marker (landHold) expire so only the mawling's is counted
    const m = s.spawnEnemy('mawling', P.x + 1.2, P.z, { plain: true, force: true });
    m._qa = true;
    t0 = performance.now();
    while (performance.now() - t0 < 8000 && !(m.st === 'wind' && mk(m).length)) { if (m.st === 'move' && m.cd > 0.2) m.cd = 0; await new Promise(r => setTimeout(r, 30)); }
    const before = mk(m).length;
    s.kill(m);
    await new Promise(r => setTimeout(r, 150));
    return { a, b, hit, before, after: mk(m).length };
  });
  if (r.err) throw new Error(r.err);
  if (!(r.a.life > 0) || Math.abs(r.a.life - r.b.life) > 1e-6 || Math.abs(r.a.tt - r.b.tt) > 1e-6 || !(r.b.stun > 0)) throw new Error('marker did not hold with the stunned wind-up ' + JSON.stringify(r));
  if (!r.hit || !r.hit.radiusOk || !r.hit.alive) throw new Error('post-stagger hit unmarked ' + JSON.stringify(r.hit));
  if (!(r.before >= 1) || r.after !== 0) throw new Error('kill did not cancel the marker ' + JSON.stringify({ before: r.before, after: r.after }));
});

await check('P46-4/5/11: boss gulp marker lasts until the cone lands, burrow-emerge wind-up >= 0.8 s, boss touch shoves with no damage', async () => {
  await S(() => { __scurry.skipToBoss(); });
  await page.waitForFunction(() => !!__scurry.G.boss && __scurry.G.state === 'play', null, { timeout: T(15000) });
  const r = await S(async () => {
    const s = __scurry, { P, G, W } = s, b = G.boss;
    s.god(true); s.clearAtkLog();
    b.hp = b.maxHp * 0.6; // phase II: gulp and burrow are unlocked
    let t0 = performance.now();
    while (performance.now() - t0 < 8000 && !(b.phase >= 2 && !(b.invuln > 0))) await new Promise(r => setTimeout(r, 50));
    const out = {};
    for (const [id, pick] of [['gulp', x => x.kind === 'cone' && x.boss], ['burrow', x => x.kind === 'area' && x.who === 'burrow']]) {
      b.x = P.x + 5; b.z = P.z; b.hidden = false; b.cd = 0; b.last = null; b.forceAtk = id;
      t0 = performance.now();
      while (performance.now() - t0 < 12000 && !s.atkLog().find(pick)) { if (b.cd > 0.2 && !b.forceAtk && b.st === 'move' && !(b.gulp > 0) && !(b.burrow > 0)) b.cd = 1e9; await new Promise(r => setTimeout(r, 50)); }
      out[id] = s.atkLog().find(pick) || null;
    }
    // Touch: no damage, a shove. Isolate from everything else that can hurt the rat: puddles, shots, hazards,
    // and put the boss and the rat on open floor away from pits / holes, on the ground (not mid-air).
    b.cd = 1e9; b.hidden = false; b.stun = 0; b.invuln = 0; b.spd = 0; b.seq.length = 0;
    for (const e of W.enemies) if (e !== b && !e.dead) { e.hp = 0; e.dead = true; }
    W.hazQ.length = 0; W.puddles.length = 0; W.eproj.length = 0;
    for (let i = 0; i < 40 && (b.gulp > 0 || b.burrow > 0 || b.st !== 'move'); i++) await new Promise(r => setTimeout(r, 100));
    W.puddles.length = 0; W.eproj.length = 0; W.hazQ.length = 0;
    const M = s.M;
    const tile = (x, z) => M.grid[Math.floor(z / 2 + M.H / 2 - 0.5) * M.W + Math.floor(x / 2 + M.W / 2 - 0.5)];
    const open = (x, z) => { for (let dx = -3; dx <= 3; dx += 1) for (let dz = -3; dz <= 3; dz += 1) { const tp = tile(x + dx, z + dz); if (tp === 0 || tp === 7 || tp === 4) return false; } return true; };
    let spot = null;
    for (let rr = 0; rr <= 12 && !spot; rr += 2) for (let k = 0; k < 12 && !spot; k++) { const an = k / 12 * Math.PI * 2, x = P.x + Math.sin(an) * rr, z = P.z + Math.cos(an) * rr; if (open(x, z)) spot = { x, z }; }
    if (spot) { b.x = spot.x; b.z = spot.z; }
    b.y = 0; b.vy = 0;
    s.god(false);
    P.x = b.x + b.r + 0.3; P.z = b.z; P.y = 0; P.vy = 0; P.vx = P.vz = 0; P.invuln = 0;
    const falls0 = s.run.falls || 0;
    const hp0 = s.run.hp, d0 = Math.hypot(P.x - b.x, P.z - b.z);
    let minY = P.y; const tq0 = performance.now();
    while (performance.now() - tq0 < 250) { await new Promise(r => requestAnimationFrame(r)); minY = Math.min(minY, P.y); }
    const d1 = Math.hypot(P.x - b.x, P.z - b.z);
    // Shove the rat into walls and corners from every side: it must never end up under the floor or take a "Fell" reset.
    const wall = [];
    for (let gz = 0; gz < M.H; gz++) for (let gx = 0; gx < M.W; gx++) if (M.grid[gz * M.W + gx] === 0) {
      const wx = (gx - M.W / 2 + 0.5) * 2, wz = (gz - M.H / 2 + 0.5) * 2;
      if ([[2, 0], [-2, 0], [0, 2], [0, -2]].some(([ox, oz]) => tile(wx + ox, wz + oz) === 1)) wall.push([wx, wz]);
    }
    let shoves = 0;
    for (let k = 0; k < wall.length && shoves < 12; k += Math.max(1, Math.floor(wall.length / 12))) {
      const [wx, wz] = wall[k];
      for (const [ox, oz] of [[2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, -2]]) {
        const px = wx + ox * 0.9, pz = wz + oz * 0.9, l = Math.hypot(ox, oz), bx = px + ox / l * (b.r + 0.3), bz = pz + oz / l * (b.r + 0.3);
        if (tile(px, pz) !== 1 || tile(bx, bz) !== 1) continue;
        b.x = bx; b.z = bz; b.y = 0; P.x = px; P.z = pz; P.y = 0; P.vx = P.vz = P.vy = 0; P.inv = 0; shoves++;
        const t1 = performance.now();
        while (performance.now() - t1 < 300) { await new Promise(r => requestAnimationFrame(r)); minY = Math.min(minY, P.y); }
        break;
      }
    }
    out.touch = { minY, shoves, hp0, hp1: s.run.hp, d0, d1, falls: (s.run.falls || 0) - falls0, spot: !!spot, py: P.y, vx: P.vx, st: b.st, gulp: b.gulp, burrow: b.burrow, haz: W.hazQ.length, pud: W.puddles.length };
    s.god(true);
    return out;
  });
  for (const id of ['gulp', 'burrow']) {
    const h = r[id];
    if (!h) throw new Error('boss ' + id + ' never resolved');
    if (!h.radiusOk || !h.alive) throw new Error(id + ' marker not on the damage frame ' + JSON.stringify(h));
    if (h.wind < TUNE.runMode.tel.boss - 1e-6) throw new Error(id + ' wind-up ' + h.wind + ' < 0.8');
  }
  if (r.gulp.hitR !== 4 + TUNE.runMode.hitSlop) throw new Error('gulp radius ' + r.gulp.hitR);
  if (r.touch.hp1 < r.touch.hp0 || !(r.touch.d1 > r.touch.d0)) throw new Error('boss touch ' + JSON.stringify(r.touch));
  if (r.touch.falls || r.touch.minY < -0.05 || r.touch.shoves < 2) throw new Error('boss shove left the rat under the floor / fell ' + JSON.stringify(r.touch));
});

await check('P46-7/10/11: no campaign XP level-ups or night tram in run mode; Elite Lair spoils are never common; priest heal glows the healed mob with no ring', async () => {
  const r = await S(async () => {
    const s = __scurry, { P, W } = s;
    s.skipToRoom(1);
    await new Promise(r => setTimeout(r, 500));
    const lv = s.run.level, xp = s.run.xp;
    s.addXP(99999);
    const xpOk = s.run.level === lv && s.run.xp === xp;
    const elite = s.draftRarities(true, 150).flat(), norm = s.draftRarities(false, 150).flat();
    for (const e of W.enemies) if (!e.dead && !e._qa) e.cd = 1e9;
    s.clearAtkLog();
    const pr = s.spawnEnemy('priest', P.x + 6, P.z, { plain: true, force: true }); pr._qa = true;
    const al = s.spawnEnemy('mawling', P.x + 7, P.z + 1, { plain: true, force: true }); al._qa = true; al.cd = 1e9; al.hp = al.maxHp * 0.3;
    let t0 = performance.now(), ringDuringWind = 0, markerDuringWind = 0, glow = 0;
    while (performance.now() - t0 < 9000 && !(al.healT > 0)) {
      if (pr.st === 'move' && pr.cd > 0.2) pr.cd = 0;
      if (pr.st === 'wind' && pr.tk === 'heal') {
        const ms = s.activeMarkers();
        ringDuringWind += ms.filter(m => m.legacy && Math.hypot(m.x - pr.x, m.z - pr.z) < 9).length;
        markerDuringWind += ms.filter(m => !m.legacy && Math.hypot(m.x - pr.x, m.z - pr.z) < 3).length;
      }
      await new Promise(r => setTimeout(r, 20));
    }
    glow = al.healT || 0;
    for (const e of [pr, al]) if (!e.dead) { e.hp = 0; e.dead = true; }
    return { xpOk, tram: !!W.tram, elite, norm, ringDuringWind, markerDuringWind, glow, rgb: s.TUNE.runMode.healGlow.rgb };
  });
  if (!r.xpOk) throw new Error('XP still levels up in run mode');
  if (r.tram) throw new Error('night tram still active in run mode');
  if (r.elite.length !== 450 || r.elite.includes('common')) throw new Error('Elite Lair drew a common ' + JSON.stringify(r.elite.filter(x => x === 'common').length));
  if (!r.norm.includes('common')) throw new Error('normal picks lost commons');
  if (r.ringDuringWind || r.markerDuringWind) throw new Error('priest heal drew a ring or marker ' + JSON.stringify(r));
  if (!(r.glow > 0)) throw new Error('healed mob did not glow');
  const [R, G, B] = r.rgb;
  if (!(B > R && R > G)) throw new Error('heal glow is not the PAL.purple family ' + JSON.stringify(r.rgb));
});


// ---- P46-12: knockback during a wind-up moves the body, not the hit or its marker ----
await check('P46-12: knockback mid-wind-up leaves the marker and the damage origin where the wind-up began', async () => {
  const r = await S(async () => {
    const s = __scurry, { P, W } = s;
    s.skipToRoom(1);
    await new Promise(r => setTimeout(r, 500));
    s.god(true);
    const out = [];
    for (const [type, dx] of [['roach', 0.7], ['mawling', 1.2], ['shieldrat', 2.0]]) {
      if (s.G.state !== 'play' || s.run.slice.phase !== 'combat') { s.skipToRoom(1); await new Promise(r => setTimeout(r, 500)); s.god(true); }
      for (const e of W.enemies) if (!e.dead) e.cd = 1e9; // park room enemies (killing them all would clear the room and open the mutation pick, freezing the sim)
      W.puddles.length = 0; W.hazQ.length = 0;
      s.clearAtkLog();
      const e = s.spawnEnemy(type, P.x + dx, P.z, { plain: true, force: true });
      e._qa = true;
      let t0 = performance.now();
      while (performance.now() - t0 < 8000 && e.st !== 'wind') { if (e.st === 'move' && e.cd > 0.2) e.cd = 0; await new Promise(r => setTimeout(r, 15)); }
      if (e.st !== 'wind') { out.push({ type, err: 'no wind-up' }); continue; }
      const lock = e.atkLock ? { ...e.atkLock } : null;
      const mk0 = s.activeMarkers().filter(m => m.kind === 'markerRing').map(m => [m.x, m.z]);
      // knock the attacker 3.5 u away from the rat, mid wind-up
      const a = Math.atan2(e.x - P.x, e.z - P.z);
      e.kx = Math.sin(a) * 30; e.kz = Math.cos(a) * 30;
      const x0 = e.x, z0 = e.z;
      t0 = performance.now();
      while (performance.now() - t0 < 6000 && !s.atkLog().length) await new Promise(r => setTimeout(r, 15));
      const hit = s.atkLog()[0] || null;
      out.push({ type, lock, moved: Math.hypot(e.x - x0, e.z - z0), hit, mk0 });
      if (!e.dead) { e.hp = 0; e.dead = true; }
    }
    return out;
  });
  for (const o of r) {
    if (o.err) throw new Error(o.type + ' ' + o.err);
    if (!o.lock || !o.hit) throw new Error(o.type + ' no lock or hit ' + JSON.stringify(o));
    if (Math.hypot(o.hit.x - o.lock.x, o.hit.z - o.lock.z) > 0.05) throw new Error(o.type + ' damage origin moved off the marker ' + JSON.stringify(o));
    if (!o.hit.ok) throw new Error(o.type + ' hit not on a live matching marker ' + JSON.stringify(o.hit));
  }
  if (!r.some(o => o.moved > 0.5)) throw new Error('knockback never moved an attacker ' + JSON.stringify(r.map(o => o.moved)));
});

// ---- P46-13: forced low fps (50 ms steps) ----
await check('P46-13: at 20 fps (50 ms sim steps) every damage frame still has its live marker (pounce, swoop, lob, bites)', async () => {
  const r = {};
  for (const [type, dx] of [['mawling', 3.5], ['cat', 3.2], ['crow', 6], ['roach', 0.7], ['shieldrat', 2.0], ['brute', 2.6]]) {
    await ensureCombat(1);
    r[type] = await page.evaluate(([type, dx]) => {
      const s = __scurry, { P, W } = s;
      s.god(true);
      for (const e of W.enemies) if (!e.dead) e.cd = 1e9; // park room enemies (killing them all would clear the room and open the mutation pick, freezing the sim)
      W.puddles.length = 0; W.hazQ.length = 0; W.eproj.length = 0;
      s.clearAtkLog();
      const e = s.spawnEnemy(type, P.x + dx, P.z, { plain: true, force: true });
      if (!e) return { err: 'spawn' };
      e._qa = true;
      s.qa.stepRaw(0.05, 0.05); // enter the held sim
      for (let i = 0; i < 300 && s.atkLog().filter(x => x.who === type).length < 2; i++) {
        if (!e.dead && e.st === 'move' && e.cd > 0.2) e.cd = 0;
        s.qa.stepRaw(0.05, 0.05);
      }
      const out = s.atkLog().slice();
      if (!e.dead) { e.hp = 0; e.dead = true; }
      s.G.qaHold = false;
      return out;
    }, [type, dx]);
  }
  const missing = Object.entries(r).filter(([, v]) => v.err || !v.length).map(([k]) => k);
  if (missing.length) throw new Error('no logged attack for ' + missing.join(','));
  const bad = Object.entries(r).flatMap(([k, v]) => v.filter(x => !x.ok).map(x => ({ k, ...x })));
  if (bad.length) throw new Error(bad.length + ' damage frames without a live matching marker at 20 fps: ' + JSON.stringify(bad.slice(0, 3)));
});

// ---- roster: ghoul and bat never spawn in run mode ----
await check('roster: ghoul, bat and tick cannot spawn in run mode (direct, forced, splitters, boss summons)', async () => {
  const r = await S(() => {
    const s = __scurry, { P } = s;
    const a = s.spawnEnemy('ghoul', P.x + 3, P.z, { plain: true, force: true });
    const b = s.spawnEnemy('bat', P.x - 3, P.z, { force: true });
    const c = s.spawnEnemy('ghoul', P.x + 3, P.z + 2);
    const t1 = s.spawnEnemy('tick', P.x + 2, P.z + 2, { plain: true, force: true });
    const t2 = s.spawnEnemy('tick', P.x - 2, P.z - 2);
    const live = s.W.enemies.filter(e => !e.dead && (e.type === 'ghoul' || e.type === 'bat' || e.type === 'tick')).length;
    return { a: !!a, b: !!b, c: !!c, t1: !!t1, t2: !!t2, live };
  });
  if (r.a || r.b || r.c || r.t1 || r.t2 || r.live) throw new Error('ghoul/bat/tick spawned in run mode ' + JSON.stringify(r));
});

// ---- P46-15: puddles ----
await check('P46-15: run-mode puddles show their damage radius for their whole life, arm 0.4 s after they appear; fire is PAL.warmBrown + #FFF2DC, poison PAL.lime', async () => {
  await ensureCombat(1);
  const r = await page.evaluate(async () => {
    const s = __scurry, { P, W } = s;
    for (const e of W.enemies) if (!e.dead) e.cd = 1e9;
    W.puddles.length = 0; W.hazQ.length = 0; W.eproj.length = 0;
    s.clearAtkLog();
    const out = {};
    for (const [kind, R] of [['fire', 1.5], ['poison', 1.6]]) {
      s.god(false); s.run.hp = s.run.maxHp || s.run.hp; P.inv = 0;
      P.vx = P.vz = 0;
      s.puddle(kind, P.x, P.z, R, 3, 'e');
      const p = W.puddles[W.puddles.length - 1];
      const hp0 = s.run.hp, c0 = p.disc.material.color.getHex(), flick = p.flick ? p.flick.material.color.getHex() : null;
      let first = null, radiusDrift = 0;
      const t0 = performance.now();
      while (performance.now() - t0 < 4000 && p.t > 0.3) {
        await new Promise(r => requestAnimationFrame(r));
        radiusDrift = Math.max(radiusDrift, Math.abs(p.disc.scale.x - p.R));
        if (first == null && s.run.hp < hp0) first = p.max - p.t;
      }
      out[kind] = { c0, flick, first, radiusDrift, R, armCfg: s.TUNE.runMode.puddleArm, visible: p.disc.visible };
      W.puddles.length = 0;
      s.god(true);
    }
    out.flags = (s.atkFlags ? s.atkFlags() : []).filter(f => f.kind === 'puddle');
    return out;
  });
  const { PAL } = await import('../src/render/palette.js');
  if (r.fire.c0 !== PAL.warmBrown || r.fire.c0 === 0xff7a2a || r.fire.flick !== 0xfff2dc) throw new Error('fire puddle colours ' + JSON.stringify(r.fire));
  if (r.poison.c0 !== PAL.lime) throw new Error('poison puddle colour ' + JSON.stringify(r.poison));
  if (r.fire.armCfg !== 0.4) throw new Error('TUNE.runMode.puddleArm ' + r.fire.armCfg);
  for (const k of ['fire', 'poison']) {
    if (r[k].radiusDrift > 1e-6 || !r[k].visible) throw new Error(k + ' disc edge != damage radius ' + JSON.stringify(r[k]));
    if (r[k].first == null || r[k].first < 0.4 - 0.1) throw new Error(k + ' first damage tick at ' + r[k].first + ' s (< 0.4)');
  }
  if (r.flags.length) throw new Error('puddle ticks without a live disc ' + JSON.stringify(r.flags.slice(0, 2)));
});

await check('P46-15: the boss phase II spit marks every landing (R38) before its poison puddles appear', async () => {
  await S(() => { __scurry.skipToBoss(); });
  await page.waitForFunction(() => !!__scurry.G.boss && __scurry.G.state === 'play', null, { timeout: T(15000) });
  const r = await S(async () => {
    const s = __scurry, { P, G, W } = s, b = G.boss;
    s.god(true); s.clearAtkLog();
    b.hp = b.maxHp * 0.6;
    let t0 = performance.now();
    while (performance.now() - t0 < 8000 && !(b.phase >= 2 && !(b.invuln > 0))) await new Promise(r => setTimeout(r, 50));
    W.puddles.length = 0;
    b.x = P.x + 6; b.z = P.z; b.hidden = false; b.cd = 0; b.last = null; b.forceAtk = 'spit';
    t0 = performance.now();
    let rings = 0, windLife = 0, pud = null;
    while (performance.now() - t0 < 12000 && !pud) {
      const ms = s.activeMarkers().filter(m => m.kind === 'markerRing' && m.own);
      if (ms.length > rings) { rings = ms.length; windLife = ms[0].max; }
      pud = W.puddles.find(p => p.runPud) || null;
      await new Promise(r => setTimeout(r, 20));
    }
    const log = s.atkLog().filter(x => x.kind === 'lob');
    return { rings, windLife, pud: !!pud, lobs: log.length, bad: log.filter(x => !x.ok).length };
  });
  if (!r.pud) throw new Error('spit never produced a puddle ' + JSON.stringify(r));
  if (r.rings < 3 || r.lobs < 3 || r.bad) throw new Error('spit landings not all marked ' + JSON.stringify(r));
});

// ---- boss spray / missiles / egg lobs: R38 landing markers from the start of the wind-up ----
await check('Boss spray, missiles and egg lobs: landing markers live from wind-up start, wind-up floor met, landings logged at 0 tolerance; no tick spawned', async () => {
  await S(() => { __scurry.skipToBoss(); });
  await page.waitForFunction(() => !!__scurry.G.boss && __scurry.G.state === 'play', null, { timeout: T(15000) });
  const out = {};
  for (const [id, kind] of [['spray', 'exterm'], ['missiles', 'exterm'], ['eggs', 'brood'], ['brood', 'brood']]) {
    out[id] = await page.evaluate(async ([id, kind]) => {
      const s = __scurry, { P, G, W } = s, b = G.boss;
      s.god(true); s.clearAtkLog();
      const kind0 = b.kind;
      b.kind = kind; // the slice boss is the Maw; drive the exterm / brood attack lists on the same body
      b.hp = b.maxHp * 0.3; b.phase = 2; b.invuln = 0; b.seq.length = 0; b.st = 'move'; b.hidden = false;
      W.puddles.length = 0; W.eproj.length = 0;
      for (const e of W.enemies) if (e !== b && !e.dead) { e.hp = 0; e.dead = true; }
      b.x = P.x + 6; b.z = P.z; b.cd = 0; b.last = null; b.forceAtk = id;
      let started = false, atStart = 0, launched = false;
      const t0 = performance.now();
      while (performance.now() - t0 < 12000) {
        await new Promise(r => requestAnimationFrame(r));
        if (!started && b.st === 'wind') {
          started = true;
          atStart = s.activeMarkers().filter(m => m.kind === 'markerRing' && m.own && m.life > 0).length;
        }
        if (W.eproj.length) launched = true;
        for (const e of W.enemies) if (e !== b && !e.dead && e.type === 'wasp') { e.hp = 0; e.dead = true; }
        if (started && (id === 'brood' ? performance.now() - t0 > 2500 : launched && !W.eproj.length && b.st !== 'wind' && !b.seq.length)) break;
      }
      const lobs = s.atkLog().filter(x => x.kind === 'lob');
      const kids = W.enemies.filter(e => e !== b && !e.dead);
      for (const e of W.enemies) if (e !== b && !e.dead && e.type === 'wasp') { e.hp = 0; e.dead = true; }
      const res = { started, atStart, launched, lobs: lobs.length, bad: lobs.filter(x => !x.ok || (x.wind != null && x.min != null && x.wind < x.min - 1e-6) || x.wind == null).length, winds: lobs.map(x => x.wind), spawned: kids.length, types: [...new Set(kids.map(e => e.type))] };
      b.kind = kind0; b.cd = 1e9; b.seq.length = 0;
      return res;
    }, [id, kind]);
  }
  console.log('     boss volleys ' + JSON.stringify(out));
  const bad = [];
  for (const id of ['spray', 'missiles', 'eggs']) {
    const o = out[id];
    if (!o.started || o.atStart < 1 || !o.lobs || o.bad) bad.push({ id, ...o });
  }
  for (const id of ['eggs', 'brood']) if (!out[id].spawned || out[id].types.some(t => t !== 'roach')) bad.push({ id, ...out[id] });
  if (bad.length) throw new Error(JSON.stringify(bad));
});

await check('QA: no run-mode damage outside a live marker (0 tolerance) across every scenario above', async () => {
  const f = await S(() => (__scurry.atkFlags ? __scurry.atkFlags() : []).slice(0, 5));
  if (f.length) throw new Error(f.length + ' flagged: ' + JSON.stringify(f));
});

// ---- P46-17: held next to the boss: no damage, never under the floor, in every phase ----
await check('P46-17: a rat held 0.5 u from the boss takes 0 damage over 5 s in every boss phase and never sinks below the floor', async () => {
  await S(() => { __scurry.skipToBoss(); });
  await page.waitForFunction(() => !!__scurry.G.boss && __scurry.G.state === 'play', null, { timeout: T(15000) });
  const out = [];
  for (const ph of [0.95, 0.6, 0.3]) {
    out.push(await page.evaluate(async ph => {
      const s = __scurry, { P, G, W } = s, b = G.boss;
      b.hp = b.maxHp * ph;
      // Let the phase change (and its telegraphed phase-up shockwave, which legitimately hits a rat next to the boss) finish first.
      { const t1 = performance.now(); while (performance.now() - t1 < 2500) { await new Promise(r => requestAnimationFrame(r)); for (const e of W.enemies) if (e !== b && !e.dead) { e.hp = 0; e.dead = true; } b.cd = 99; } }
      s.god(false); s.st.maxHp = 1e6; s.run.hp = 1e6;
      const falls0 = s.run.falls || 0;
      let minY = 9, lost = 0, hp = s.run.hp;
      const t0 = performance.now();
      while (performance.now() - t0 < 5000) {
        await new Promise(r => requestAnimationFrame(r));
        for (const e of W.enemies) if (e !== b && !e.dead) { e.hp = 0; e.dead = true; }
        b.cd = 99; P.x = b.x + 0.5; P.z = b.z; P.inv = 0;
        minY = Math.min(minY, P.y);
        if (s.run.hp < hp) lost += hp - s.run.hp;
        hp = s.run.hp;
      }
      s.god(true);
      return { ph, phase: b.phase, lost, minY, falls: (s.run.falls || 0) - falls0 };
    }, ph));
  }
  const bad = out.filter(o => o.lost > 0 || o.minY < -0.05 || o.falls);
  if (bad.length) throw new Error(JSON.stringify(out));
});

// ---- P46-18: knockback never cancels or stalls a wind-up; only a kill cancels it, with its marker ----
await check('P46-18: after a knockback mid-wind-up the attack resolves on time on its locked marker and hits a rat inside it; a kill cancels attack and marker; no wind-up outlasts its time + 0.1 s', async () => {
  const out = [];
  for (const type of ['roach', 'mawling', 'shieldrat']) for (const mode of ['knock', 'kill']) {
    await ensureCombat(1);
    out.push(await page.evaluate(async ([type, mode]) => {
      const s = __scurry, { P, W } = s;
      for (const e of W.enemies) if (!e.dead) e.cd = 1e9;
      W.puddles.length = 0; W.hazQ.length = 0; W.eproj.length = 0;
      s.clearAtkLog();
      s.god(false); s.st.maxHp = 1e6; s.run.hp = 1e6;
      const e = s.spawnEnemy(type, P.x + 0.6, P.z, { plain: true, force: true });
      e.hp = e.maxHp = 1e5;
      const step = () => s.qa.stepRaw(1 / 60, 1 / 60);
      let mk = null, tStart = 0, sched = 0;
      for (let i = 0; i < 600 && !mk; i++) { if (e.st === 'move' && e.cd > 0.2) e.cd = 0; step(); if (e.st === 'wind') { const m = s.activeMarkers().filter(m => m.kind === 'markerRing' && m.own); if (m.length) { mk = { x: m[0].x, z: m[0].z }; tStart = s.run.time; sched = e.tt; } } }
      if (!mk) { s.G.qaHold = false; return { type, mode, err: 'no wind-up' }; }
      P.x = mk.x - 0.05; P.z = mk.z; P.vx = P.vz = 0;
      if (mode === 'knock') { e.kx = (e.kx || 0) - 6; e.vx = (e.vx || 0) - 6; }
      else s.kill(e);
      const hp0 = s.run.hp;
      let tEnd = null, markerGoneAt = null, maxWind = 0;
      for (let i = 0; i < 240; i++) {
        step();
        P.x = mk.x - 0.05; P.z = mk.z; P.vx = P.vz = 0; P.inv = 0;
        if (mode === 'knock' && e.st === 'wind') maxWind = Math.max(maxWind, s.run.time - tStart);
        if (tEnd == null && s.atkLog().some(a => a.who === type && a.kind !== 'hit')) tEnd = s.run.time - tStart;
        if (markerGoneAt == null && !s.activeMarkers().some(m => m.kind === 'markerRing' && Math.hypot(m.x - mk.x, m.z - mk.z) < 0.05)) markerGoneAt = s.run.time - tStart;
        if (mode === 'knock' && tEnd != null && i > 5) break;
        if (mode === 'kill' && markerGoneAt != null) break;
      }
      const res = { type, mode, sched, tEnd, maxWind, markerGoneAt, lost: hp0 - s.run.hp, st: e.st, logged: s.atkLog().filter(a => a.who === type && a.kind !== 'hit').length };
      if (!e.dead) { e.hp = 0; e.dead = true; }
      s.G.qaHold = false; s.god(true);
      return res;
    }, [type, mode]));
  }
  const bad = [];
  for (const o of out) {
    if (o.err) { bad.push(o); continue; }
    if (o.mode === 'knock') {
      if (o.tEnd == null || o.tEnd > o.sched + 0.1 + 1 / 30) bad.push({ ...o, why: 'late or stalled' });
      if (!(o.lost > 0)) bad.push({ ...o, why: 'rat inside marker not hit' });
    } else {
      if (o.logged || o.lost > 0) bad.push({ ...o, why: 'killed attacker still hit' });
      if (o.markerGoneAt == null || o.markerGoneAt > 0.25) bad.push({ ...o, why: 'marker not removed with the kill' });
    }
  }
  console.log('     P46-18 ' + JSON.stringify(out));
  if (bad.length) throw new Error(JSON.stringify(bad));
});

// ---- colours: no near-#FF7A1A outside telegraphs ----
await check('colours: run mode shows no near-#FF7A1A colour outside telegraph markers (scene materials, sprites, HUD)', async () => {
  const src = await (await import('node:fs/promises')).readFile(new URL('../src/style.css', import.meta.url), 'utf8');
  const css = src.split('\n').filter(l => /ff7a2a|ff7a1a/i.test(l) && !l.includes('#invDebug') && !/--orange:/.test(l) && !/telegraph|marker/i.test(l));
  const r = await S(() => {
    const s = __scurry, bad = [];
    const near = hex => { const R = hex >> 16 & 255, G = hex >> 8 & 255, B = hex & 255; return Math.abs(R - 255) < 28 && Math.abs(G - 122) < 30 && Math.abs(B - 26) < 30; };
    s.scene.traverse(o => {
      if (!o.visible) return;
      if (o.userData && o.userData.marker) return;
      if (o.parent && o.parent.userData && o.parent.userData.marker) return;
      let hero = false; for (let a = o; a; a = a.parent) if (a.userData && a.userData.bulk) { hero = true; break; }
      const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      // Exempt only the Sewer Rat's eye + eye glow (classes.js tank.eye 0xff6a2a, locked hero art, GAD ruling); any other near-orange on a hero still fails.
      for (const m of ms) if (m.color && near(m.color.getHex()) && m.opacity > 0.05 && !(hero && m.color.getHex() === 0xff6a2a)) bad.push({ name: o.name || o.type, hex: m.color.getHex().toString(16) });
    });
    const hud = [];
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if (el.id === 'invDebug') continue;
      const txt = cs.backgroundImage + ' ' + cs.backgroundColor + ' ' + cs.color + ' ' + cs.borderColor;
      if (/rgb\(255, 122, (26|42)\)/.test(txt) && el.offsetParent !== null) hud.push(el.id || el.className);
    }
    return { bad: bad.slice(0, 6), hud: hud.slice(0, 6) };
  });
  if (css.length || r.bad.length || r.hud.length) throw new Error(JSON.stringify({ css, ...r }));
});

await check('no page errors', async () => { if (errors.length) throw new Error(errors.slice(0, 3).join(' | ')); });

await browser.close();
await new Promise(r => server.httpServer.close(r));
const failed = checks.filter(c => c[1] !== 'ok');
console.log(failed.length || fail ? `run-mode test FAILED (${failed.length || fail})` : 'run-mode test passed');
process.exit(failed.length || fail ? 1 : 0);
