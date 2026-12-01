// Headless check for the Bite, Mutate, Escape slice (?mode=run).
// Starts a run, clears the week-1 gate room, picks a mutation, and reaches the boss.
// Usage: npm run build && node scripts/run-mode-test.mjs
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { existsSync } from 'node:fs';
import { MUTATIONS } from '../src/data/mutations.js';
import { TUNE } from '../src/tuning.js';

let fail = 0;
const ok = (name, c, extra = '') => { console.log(`${c ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); if (!c) fail++; };

const ids = MUTATIONS.map(m => m.id);
ok('placeholder mutations are Rat 3\'s week-2 six',
  ['acidBolt', 'bloatBurst', 'bloodthirst', 'redRush', 'coldSnap', 'shatter'].every(id => ids.includes(id))
  && MUTATIONS.length === 6);
ok('TUNE.runMode dodge / gnaw / buffer match the feel pass',
  TUNE.runMode.dodge.time === 0.32 && TUNE.runMode.dodge.invStart === 0.04 && TUNE.runMode.dodge.invEnd === 0.24
  && TUNE.runMode.dodge.dist === 3 && TUNE.runMode.gnaw.lunge + TUNE.runMode.gnaw.chomp + TUNE.runMode.gnaw.recover === 0.35
  && TUNE.runMode.buffer >= 0.1 && TUNE.runMode.buffer <= 0.15);
ok('TUNE.runMode telegraph floors are 0.4 / 0.5 / 0.8',
  TUNE.runMode.tel.light === 0.4 && TUNE.runMode.tel.heavy === 0.5 && TUNE.runMode.tel.boss === 0.8);

const { normalizeAtlasJson } = await import('../src/render/atlas.js');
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
const server = await preview({ preview: { port: 5192, strictPort: true }, logLevel: 'error' });
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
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
  await page.goto('http://localhost:5192/?mode=run&debug', { waitUntil: 'domcontentloaded', timeout: T(30000) });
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
  await page.waitForFunction(() => __scurry.G.state === 'play', null, { timeout: T(10000) });
  const mid = await S(() => ({ room: __scurry.run.slice.room, picks: (__scurry.run.slice.picks || []).slice(), phase: __scurry.run.slice.phase }));
  if (!mid.picks.length) throw new Error('pick was not recorded ' + JSON.stringify(mid));
  await S(() => { __scurry.skipToBoss(); });
  await page.waitForFunction(() => (__scurry.run.slice && __scurry.run.slice.phase === 'boss') || !!__scurry.G.boss, null, { timeout: T(15000) });
  const end = await S(() => ({ phase: __scurry.run.slice.phase, room: __scurry.run.slice.room, boss: !!(__scurry.G.boss), name: __scurry.G.boss && __scurry.G.boss.name, zone: document.getElementById('zoneName')?.textContent }));
  if (end.phase !== 'boss' && !end.boss) throw new Error('did not reach the boss ' + JSON.stringify(end));
  if (end.room < 4) throw new Error('boss room index should be 4, got ' + end.room);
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

await check('no page errors', async () => { if (errors.length) throw new Error(errors.slice(0, 3).join(' | ')); });

await browser.close();
await new Promise(r => server.httpServer.close(r));
const failed = checks.filter(c => c[1] !== 'ok');
console.log(failed.length || fail ? `run-mode test FAILED (${failed.length || fail})` : 'run-mode test passed');
process.exit(failed.length || fail ? 1 : 0);
